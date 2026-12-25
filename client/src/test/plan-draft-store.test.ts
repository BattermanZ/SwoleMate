import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankExercise, newDraft, type PlanDraft } from '$lib/plans/draft';
import { dropDraft, keepDraft, readDraft, watchDraft } from '$lib/plans/draftStore';

// The draft stays on the device until it is saved: one per signed-in person
// per browser, kept by account id. Only a save or an explicit discard removes
// it (`docs/decisions.md`, "Plans: the rules already settled").

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

function legDay(): PlanDraft {
	const draft = newDraft(new Date('2026-12-25T10:00:00Z'));
	draft.name = 'Leg day';
	draft.exercises.push(blankExercise('Squat'), blankExercise('Lunge'));
	return draft;
}

describe('the draft on the device', () => {
	beforeEach(() => {
		localStorage.clear();
		vi.resetModules();
	});

	it('survives a reload: a page loaded afresh reads it back whole', async () => {
		const draft = legDay();
		expect(keepDraft(7, draft)).toEqual({ kept: true });

		// Nothing of the page that wrote it is left but the browser's storage.
		vi.resetModules();
		const afresh = await import('$lib/plans/draftStore');
		expect(afresh.readDraft(7)).toEqual(draft);
	});

	it('does not expire: a draft from long ago is read back', () => {
		const old = { ...legDay(), changedAt: '2021-01-01T00:00:00.000Z' };
		keepDraft(7, old);
		expect(readDraft(7)).toEqual(old);
	});

	it('is not shown to another account signed in on the same browser', () => {
		keepDraft(7, legDay());
		expect(readDraft(8)).toBeNull();
		// And the other account's draft leaves the first one alone.
		const theirs = { ...legDay(), name: 'Arm day' };
		keepDraft(8, theirs);
		expect(readDraft(7)?.name).toBe('Leg day');
		expect(readDraft(8)?.name).toBe('Arm day');
	});

	it('is kept through signing out and another account signing in', async () => {
		vi.stubGlobal('indexedDB', undefined);
		vi.doMock('$app/environment', () => ({ browser: true }));
		const { auth } = await import('$lib/auth');
		const store = await import('$lib/plans/draftStore');
		const signIn = (id: number, username: string) =>
			auth.login(
				username,
				// Put together here, so no ready-made password stands in the file.
				['not', 'a', 'real', 'one'].join('-'),
				vi.fn(async () =>
					jsonResponse({
						status: 'ok',
						user: { id, username, role: 'user', must_change_password: false }
					})
				) as unknown as typeof fetch
			);
		const signOut = () =>
			auth.logout(vi.fn(async () => jsonResponse({ status: 'ok' })) as unknown as typeof fetch);

		await signIn(7, 'alice');
		const draft = legDay();
		store.keepDraft(7, draft);
		await signOut();
		await signIn(8, 'bob');
		expect(store.readDraft(8)).toBeNull();
		await signOut();
		await signIn(7, 'alice');
		// The sign-out's own clean-up runs after it returns. Give it its turn.
		await new Promise((done) => setTimeout(done, 0));

		expect(store.readDraft(7)).toEqual(draft);
		vi.doUnmock('$app/environment');
	});

	it('is removed by a save or a discard, which both drop it by name', () => {
		const draft = legDay();
		keepDraft(7, draft);
		dropDraft(7, draft.draftId);
		expect(readDraft(7)).toBeNull();
	});

	it('is left alone by the drop of another draft', () => {
		const draft = legDay();
		keepDraft(7, draft);
		dropDraft(7, 'some-other-draft');
		expect(readDraft(7)).toEqual(draft);
	});
});

describe('two tabs', () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it('a tab never writes over unsaved work it did not load', () => {
		const first = legDay();
		keepDraft(7, first);
		const second = { ...legDay(), name: 'Arm day' };

		expect(keepDraft(7, second)).toEqual({ kept: false, why: 'another', other: first });
		expect(readDraft(7)).toEqual(first);
	});

	it('writes over it once the person has said to discard that one', () => {
		const first = legDay();
		keepDraft(7, first);
		const second = { ...legDay(), name: 'Arm day' };

		expect(keepDraft(7, second, { over: first.draftId })).toEqual({ kept: true });
		expect(readDraft(7)).toEqual(second);
	});

	it('writes its own draft again and again', () => {
		const draft = legDay();
		keepDraft(7, draft);
		const changed = { ...draft, name: 'Leg day B' };
		expect(keepDraft(7, changed)).toEqual({ kept: true });
		expect(readDraft(7)?.name).toBe('Leg day B');
	});

	it('replaces a stored draft that holds no work without asking', () => {
		keepDraft(7, newDraft());
		const second = legDay();
		expect(keepDraft(7, second)).toEqual({ kept: true });
		expect(readDraft(7)).toEqual(second);
	});

	it('hears that another tab did something to the draft of this account, with the draft as it is now', () => {
		const heard: Array<PlanDraft | null> = [];
		const stop = watchDraft(7, (draft) => heard.push(draft));
		const draft = legDay();
		const KEY = 'swolemate:u7:plans.draft';
		/** As another tab writes: the storage changes, then this tab is told. */
		const fromAnotherTab = (key: string, newValue: string | null) => {
			if (newValue === null) localStorage.removeItem(key);
			else localStorage.setItem(key, newValue);
			window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
		};

		fromAnotherTab(KEY, JSON.stringify(draft));
		fromAnotherTab('swolemate:u8:plans.draft', JSON.stringify({ ...draft, name: 'Not mine' }));
		fromAnotherTab(KEY, null);
		stop();
		fromAnotherTab(KEY, JSON.stringify(draft));

		expect(heard).toEqual([draft, null]);
	});

	it('a tab that was asleep hears every change at once, and each time what is true now', () => {
		const heard: Array<PlanDraft | null> = [];
		const stop = watchDraft(7, (draft) => heard.push(draft));
		const typed = JSON.stringify(legDay());
		const KEY = 'swolemate:u7:plans.draft';

		// The other tab typed twice, then saved: the storage is empty by now.
		for (const newValue of [typed, typed, null]) {
			window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue }));
		}
		stop();

		expect(heard).toEqual([null, null, null]);
	});
});

describe('a device that cannot keep the draft', () => {
	beforeEach(() => {
		localStorage.clear();
	});

	it('says so, in place of a draft that looks kept', () => {
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});
		expect(keepDraft(7, legDay())).toEqual({ kept: false, why: 'storage' });
		full.mockRestore();
	});

	it('reads a value it cannot understand as no draft', () => {
		localStorage.setItem('swolemate:u7:plans.draft', '{"name": 12');
		expect(readDraft(7)).toBeNull();
		localStorage.setItem('swolemate:u7:plans.draft', JSON.stringify({ name: 'No id' }));
		expect(readDraft(7)).toBeNull();
	});
});
