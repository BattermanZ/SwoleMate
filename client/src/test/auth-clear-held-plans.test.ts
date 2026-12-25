import { waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

describe('logout clears what the device kept of the plans (audit #6)', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.resetModules();
	});

	it("removes the device's copy of the plans, and the list an older version kept", async () => {
		vi.stubGlobal('indexedDB', undefined);
		vi.doMock('$app/environment', () => ({ browser: true }));
		const { auth } = await import('$lib/auth');
		const { kvGet, kvSet } = await import('$lib/offline/storage');

		const loginFetch = vi.fn(async () =>
			jsonResponse({
				status: 'ok',
				user: { id: 1, username: 'alice', role: 'user', must_change_password: false }
			})
		);
		await auth.login('alice', 'pw', loginFetch as unknown as typeof fetch);

		await kvSet('u1:offline.today.plans', [{ template: { id: 4, name: 'Push day' } }]);
		await kvSet('u1:today.plannedTemplate', { sessionId: 99, exercises: [{ name: 'Bench' }] });

		await auth.logout(vi.fn(async () => jsonResponse({ status: 'ok' })) as unknown as typeof fetch);

		await waitFor(async () => expect(await kvGet('u1:offline.today.plans')).toBeNull());
		expect(await kvGet('u1:today.plannedTemplate')).toBeNull();
		vi.doUnmock('$app/environment');
		vi.unstubAllGlobals();
	});
});
