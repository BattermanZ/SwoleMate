import { browser } from '$app/env';
import {
	authChangePassword,
	authLogin,
	authLogout,
	authMe,
	isApiError,
	setUnauthorizedHandler,
	type PublicUser
} from '$lib/api';
import { kvDelete, kvListKeys } from '$lib/offline/storage';
import { redirectIfAccountChanged, getActiveUserId, bindAccount } from './scope';
import { writable } from 'svelte/store';

type AuthStatus = 'unknown' | 'authenticated' | 'unauthenticated';

export type AuthState = {
	status: AuthStatus;
	user: PublicUser | null;
	offline: boolean;
};

const STORAGE_KEY = 'auth.lastUser';

type ClearOptions = {
	// Only explicit logout clears the countdown and rest choices.
	preserveRest?: boolean;
	// When set, only keys scoped to this user id (`u{id}:` prefix) are cleared, so a
	// switch to another account never wipes the departing user's data — nor a third
	// user's data on a shared device. Without an owner, only unscoped keys go.
	userId?: string | null;
};

// Normalise a raw localStorage key to its plain kv key. kv-backed entries are
// stored as `swolemate:<plainKey>`; other keys (legacy pointers, cache) pass
// through unchanged.
function stripLsPrefix(rawKey: string): string {
	return rawKey.startsWith('swolemate:') ? rawKey.slice('swolemate:'.length) : rawKey;
}

// The service worker's caches stay: they hold the app's own files and no answer
// of the server (`src/service-worker.ts`).
async function clearClientSensitiveData(opts: ClearOptions = {}): Promise<void> {
	if (!browser) return;

	const { preserveRest = false, userId = null } = opts;

	const inUserScope = (plainKey: string): boolean => {
		if (!userId) return !/^u[0-9]+:/.test(plainKey);
		return plainKey.startsWith(`u${userId}:`);
	};

	// Decide whether a (plain) key should be removed under the current options.
	const shouldRemove = (plainKey: string): boolean => {
		// Read-only cached API responses — always safe to drop, but respect scope.
		if (plainKey.startsWith('swolemate-cache:') || plainKey.includes(':swolemate-cache:')) {
			return inUserScope(plainKey);
		}
		// Unsynced workout session records hold logged sets not yet on the server.
		// The rest times hold choices not yet sent, and the countdown is part of
		// the session.
		if (plainKey.includes('offline.today.session.')) return false;
		if (plainKey.includes('offline.today.rest')) {
			if (preserveRest) return false;
			return inUserScope(plainKey);
		}
		// Read-only cached views, the device's copy of the plans, and the list of
		// next exercises older versions kept. All are safe to drop within scope.
		if (
			plainKey.includes('offline.today.history') ||
			plainKey.includes('offline.today.recentSessions') ||
			plainKey.includes('offline.today.plans') ||
			plainKey.includes('today.plannedTemplate')
		) {
			return inUserScope(plainKey);
		}
		// Legacy unscoped pointers — only clear when doing cleanup without an owner.
		if (plainKey.includes('currentWorkoutId') || plainKey.includes('currentWorkoutState')) {
			return !userId;
		}
		return false;
	};

	try {
		for (let i = localStorage.length - 1; i >= 0; i--) {
			const k = localStorage.key(i);
			if (!k) continue;
			if (shouldRemove(stripLsPrefix(k))) localStorage.removeItem(k);
		}
	} catch {
		// ignore
	}

	try {
		const allKeys = await kvListKeys('');
		const sensitiveKeys = allKeys.filter((key) => shouldRemove(key));
		await Promise.all(sensitiveKeys.map((key) => kvDelete(key)));
	} catch {
		// ignore
	}
}

function readStoredUser(): PublicUser | null {
	if (!browser) return null;
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as PublicUser;
		if (!parsed || typeof parsed !== 'object') return null;
		if (typeof parsed.id !== 'number') return null;
		if (typeof parsed.username !== 'string') return null;
		if (parsed.role !== 'admin' && parsed.role !== 'user') return null;
		const must_change_password =
			typeof (parsed as { must_change_password?: unknown }).must_change_password === 'boolean'
				? (parsed as { must_change_password: boolean }).must_change_password
				: false;
		return { ...parsed, must_change_password };
	} catch {
		return null;
	}
}

function persistUser(user: PublicUser | null) {
	if (!browser) return;
	try {
		if (user) localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
		else localStorage.removeItem(STORAGE_KEY);
	} catch {
		// ignore
	}
}

function isNetworkFailure(e: unknown): boolean {
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
	if (e instanceof TypeError) return true;
	// A request timeout / abort (see the request timeout in api.ts) is a
	// connectivity problem, not an auth failure (F-MED-7).
	if (
		typeof DOMException !== 'undefined' &&
		e instanceof DOMException &&
		(e.name === 'TimeoutError' || e.name === 'AbortError')
	) {
		return true;
	}
	const message = e instanceof Error ? e.message : String(e);
	return /failed to fetch|networkerror|load failed|connection|timeout|timed out|aborted/i.test(
		message
	);
}

function createAuthStore() {
	const initialUser = readStoredUser();
	bindAccount(initialUser?.id ?? null);

	const state = writable<AuthState>({
		status: 'unknown',
		user: initialUser,
		offline: false
	});

	// `clearRest` is only set on explicit logout. A 401 (the default path) preserves
	// unsynced workout sessions so a routine session lapse mid-workout does not
	// silently destroy logged sets (F-CRIT-1).
	function handleUnauthorized(opts: { clearRest?: boolean } = {}) {
		if (redirectIfAccountChanged()) return;
		const activeId = getActiveUserId();
		state.set({ status: 'unauthenticated', user: null, offline: false });
		persistUser(null);
		bindAccount(null);
		void clearClientSensitiveData({
			preserveRest: !opts.clearRest,
			userId: activeId
		});
	}

	if (browser) setUnauthorizedHandler(() => handleUnauthorized());

	function acceptUser(user: PublicUser) {
		if (redirectIfAccountChanged()) return;
		const previousUserId = getActiveUserId();
		// Publish the switch before any asynchronous cache cleanup.
		persistUser(user);
		bindAccount(user.id);
		state.set({ status: 'authenticated', user, offline: false });
		if (previousUserId && previousUserId !== String(user.id)) {
			void clearClientSensitiveData({ preserveRest: true, userId: previousUserId });
		}
	}

	async function refresh(fetcher: typeof fetch = fetch) {
		try {
			const user = await authMe(fetcher);
			acceptUser(user);
		} catch (e) {
			if (isNetworkFailure(e)) {
				state.update((current) => ({
					...current,
					offline: true
				}));
				return;
			}
			if (isApiError(e) && e.status === 401) {
				handleUnauthorized();
			} else {
				state.update((current) => ({ ...current, offline: false }));
			}
		}
	}

	async function login(username: string, password: string, fetcher: typeof fetch = fetch) {
		const user = await authLogin(username, password, fetcher);
		acceptUser(user);
	}

	async function logout(fetcher: typeof fetch = fetch) {
		const owner = getActiveUserId();
		try {
			await authLogout(fetcher);
			if (owner !== getActiveUserId()) {
				if (owner) await clearClientSensitiveData({ userId: owner });
				return;
			}
			// Explicit logout clears rest settings but keeps unsynced workouts.
			handleUnauthorized({ clearRest: true });
		} catch (error) {
			if (redirectIfAccountChanged() || (isApiError(error) && error.status === 401)) return;
			window.alert('Could not confirm sign-out. Please try again.');
		}
	}

	async function changePassword(
		currentPassword: string,
		newPassword: string,
		fetcher: typeof fetch = fetch
	) {
		await authChangePassword(currentPassword, newPassword, fetcher);
		await refresh(fetcher);
	}

	return { state, refresh, login, logout, changePassword };
}

export const auth = createAuthStore();
