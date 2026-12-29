import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

describe('auth store', () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it('marks unauthenticated on 401', async () => {
		vi.resetModules();
		const { auth } = await import('$lib/auth');

		const mockFetch = vi.fn(async () => jsonResponse({ message: 'Unauthorized' }, 401));
		await auth.refresh(mockFetch as unknown as typeof fetch);

		expect(get(auth.state).status).toBe('unauthenticated');
		expect(get(auth.state).user).toBe(null);
	});

	it('keeps user and marks offline on network errors', async () => {
		vi.resetModules();
		const { auth } = await import('$lib/auth');

		const loginFetch = vi.fn(async () =>
			jsonResponse({
				status: 'ok',
				user: { id: 1, username: 'alice', role: 'user', must_change_password: false }
			})
		);
		await auth.login('alice', 'pw', loginFetch as unknown as typeof fetch);

		const offlineFetch = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		await auth.refresh(offlineFetch as unknown as typeof fetch);

		const state = get(auth.state);
		expect(state.status).toBe('authenticated');
		expect(state.user?.username).toBe('alice');
		expect(state.offline).toBe(true);
	});

	it('initializes user scope from stored auth user before refresh', async () => {
		localStorage.setItem(
			'auth.lastUser',
			JSON.stringify({
				id: 7,
				username: 'bob',
				role: 'user',
				must_change_password: false
			})
		);

		vi.resetModules();
		vi.doMock('$app/env', () => ({ browser: true }));
		await import('$lib/auth');
		const { getActiveUserId, scopedKey } = await import('$lib/auth/scope');

		expect(getActiveUserId()).toBe('7');
		// Scope is initialised from the stored user, so scoped keys are prefixed.
		expect(scopedKey('today.plannedTemplate')).toBe('u7:today.plannedTemplate');
		vi.doUnmock('$app/env');
	});
});

it.each(['2', null])('blocks a stale tab after the browser account becomes %s', async (next) => {
	vi.resetModules();
	localStorage.clear();
	const { auth } = await import('$lib/auth');
	const { authLogout } = await import('$lib/api');
	const { scopedKey } = await import('$lib/auth/scope');
	await auth.login('alice', crypto.randomUUID(), async () =>
		jsonResponse({ user: { id: 1, username: 'alice', role: 'user' } })
	);
	if (next) localStorage.setItem('auth.activeUserId', next);
	else localStorage.removeItem('auth.activeUserId');
	const send = vi.fn(async () => jsonResponse({}));
	await authLogout(send).catch(() => undefined);
	expect.soft(send).not.toHaveBeenCalled();
	expect(scopedKey('work')).toBe('u1:work');
});

it('stops a write when only the cookie changed', async () => {
	vi.resetModules();
	localStorage.clear();
	const { auth } = await import('$lib/auth');
	const { watchAccount } = await import('$lib/auth/scope');
	const { authLogout } = await import('$lib/api');
	await auth.login('alice', crypto.randomUUID(), async () => jsonResponse({ user: { id: 1 } }));
	const stop = watchAccount();
	try {
		const send = vi.fn<typeof fetch>(async () => jsonResponse({ id: 2 }));
		await authLogout(send).catch(() => undefined);
		expect(send.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual(['GET']);
	} finally {
		stop();
	}
});

it.each([401, 500])(
	'protects other accounts when logout verification returns %s',
	async (status) => {
		vi.resetModules();
		localStorage.clear();
		const { auth } = await import('$lib/auth');
		const { watchAccount } = await import('$lib/auth/scope');
		await auth.login('alice', crypto.randomUUID(), async () => jsonResponse({ user: { id: 1 } }));
		const stop = watchAccount();
		const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
		try {
			const other = 'swolemate:u2:offline.today.restTimes';
			localStorage.setItem(other, '{}');
			await auth.logout(async () => jsonResponse({}, status)).catch(() => undefined);
			expect(localStorage.getItem(other)).toBe('{}');
			expect(get(auth.state).user?.id).toBe(status === 401 ? undefined : 1);
		} finally {
			alert.mockRestore();
			stop();
		}
	}
);

it('keeps other rest choices when the session expires during logout', async () => {
	vi.resetModules();
	localStorage.clear();
	const { auth } = await import('$lib/auth');
	await auth.login('alice', crypto.randomUUID(), async () => jsonResponse({ user: { id: 1 } }));
	const key = 'swolemate:u2:offline.today.restTimes';
	localStorage.setItem(key, '{}');
	await auth.logout(async () => {
		await auth.refresh(async () => jsonResponse({}, 401));
		return jsonResponse({});
	});
	expect(localStorage.getItem(key)).toBe('{}');
});
