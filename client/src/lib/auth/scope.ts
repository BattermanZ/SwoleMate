const ACTIVE_USER_ID_KEY = 'auth.activeUserId';

function isBrowser(): boolean {
	return typeof window !== 'undefined';
}

function browserAccount(): string | null {
	if (!isBrowser()) return null;
	try {
		const value = localStorage.getItem(ACTIVE_USER_ID_KEY);
		return value && value.trim().length > 0 ? value : null;
	} catch {
		return null;
	}
}

export function setActiveUserId(userId: number | null): void {
	if (!isBrowser()) return;
	try {
		if (userId == null) {
			localStorage.removeItem(ACTIVE_USER_ID_KEY);
			return;
		}
		localStorage.setItem(ACTIVE_USER_ID_KEY, String(userId));
	} catch {
		// ignore
	}
}

/** Whether a concrete active-user scope is currently known. */
export function hasActiveUserScope(): boolean {
	return getActiveUserId() !== null;
}

export function scopedKey(base: string): string {
	const userId = getActiveUserId();
	// When the active user id is unknown (cold-start race, or localStorage
	// unreadable) use an explicit `anon:` namespace rather than the bare base key.
	// This keeps such keys from ever colliding with a real user's `u<id>:` reads,
	// and — combined with saveOfflineSession refusing to write without a scope —
	// stops an in-progress offline session from being orphaned or exposed to
	// another account on a shared device (F-LOW-2).
	if (!userId) return `anon:${base}`;
	return `u${userId}:${base}`;
}

// A tab keeps writing local work under its own account until navigation finishes.
let tabAccount: string | null | undefined;
let marker: string | null;
let leaving = false;
let leave: (() => void) | undefined;

export function getActiveUserId(): string | null {
	return tabAccount === undefined ? browserAccount() : tabAccount;
}

export function bindAccount(id: number | null) {
	setActiveUserId(id);
	tabAccount = id == null ? null : String(id);
	marker = browserAccount();
}

export function needsIdentityCheck() {
	return !!leave && !!tabAccount;
}

export function redirectIfAccountChanged(serverId?: number): boolean {
	if (leaving) return true;
	if (serverId !== undefined && String(serverId) !== tabAccount) {
		leaving = true;
		leave?.();
		return true;
	}
	return checkMarker();
}

function checkMarker(): boolean {
	if (tabAccount === undefined || marker === browserAccount()) return false;
	leaving = true;
	leave?.();
	return true;
}

export function watchAccount(verify?: () => Promise<{ id: number }>) {
	function visible() {
		if (checkMarker() || document.hidden || !needsIdentityCheck()) return;
		const owner = tabAccount;
		void verify?.()
			.then((user) => {
				if (owner === tabAccount) redirectIfAccountChanged(user.id);
			})
			.catch(() => {
				// Offline work stays available. A 401 already went through the auth store.
			});
	}
	leave = () => window.location.replace(browserAccount() ? '/' : '/login');
	window.addEventListener('storage', checkMarker);
	window.addEventListener('pageshow', checkMarker);
	document.addEventListener('visibilitychange', visible);
	checkMarker();
	return () => {
		leave = undefined;
		window.removeEventListener('storage', checkMarker);
		window.removeEventListener('pageshow', checkMarker);
		document.removeEventListener('visibilitychange', visible);
	};
}
