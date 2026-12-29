import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { OfflineSessionRecord } from '$lib/offline/todaySessions';
import type { UiExercise, UiSession, UiSet } from '$lib/today/types';

// A set keeps the time it was logged, on this device's clock, from the tap to
// the server: logged with a connection, logged without one and sent a day
// later, corrected, or converted to another weight mode.

const apiMocks = vi.hoisted(() => ({
	createSet: vi.fn(),
	endExercise: vi.fn(),
	replaceSets: vi.fn()
}));

vi.mock('$lib/api', () => apiMocks);

const stored = vi.hoisted(() => ({ records: new Map<string, unknown>() }));

vi.mock('$lib/offline/todaySessions', () => ({
	saveOfflineSession: vi.fn(async (record: { key: string }) => {
		stored.records.set(record.key, structuredClone(record));
	}),
	deleteOfflineSession: vi.fn(async (key: string) => {
		stored.records.delete(key);
	}),
	loadOfflineSession: vi.fn(async (key: string) => stored.records.get(key) ?? null),
	listOfflineSessions: vi.fn(async () => [...stored.records.values()]),
	sessionKeyForId: (id: number) => `offline.today.session.${id}`
}));

vi.mock('$lib/offline/storage', () => ({
	kvGet: vi.fn(async () => null),
	kvSet: vi.fn(async () => undefined),
	kvDelete: vi.fn(async () => undefined),
	kvListKeys: vi.fn(async () => [])
}));

import { toSetRequest, toUiSet } from '$lib/today/backend';
import { createExerciseSetActions } from '$lib/today/controller/actions/exercise/sets';
import { createExerciseWeightModeActions } from '$lib/today/controller/actions/exercise/weightModes';
import { syncOne, type SyncApi } from '$lib/today/controller/offline';
import { createTodayState } from '$lib/today/controller/state';

const LOGGED = '2026-03-02T10:12:30.250Z';
const A_DAY_LATER = '2026-03-03T10:40:00.000Z';

function exercise(id: number, sets: UiSet[] = []): UiExercise {
	return {
		id,
		name: 'Squat',
		notes: '',
		startedAt: '2026-03-02T10:00:00.000Z',
		endedAt: '2026-03-02T10:00:00.000Z',
		status: 'active',
		perSideWeight: false,
		splitWeight: false,
		settings: [],
		sets
	};
}

function stateWith(sessionId: number, exercises: UiExercise[]) {
	const state = createTodayState();
	state.currentSession.set({
		id: sessionId,
		startedAt: '2026-03-02T10:00:00.000Z',
		notes: '',
		exercises
	});
	return state;
}

function setsOf(state: ReturnType<typeof createTodayState>): UiSet[] {
	return get(state.currentSession)!.exercises[0]!.sets;
}

function syncApi(overrides: Partial<SyncApi> = {}): SyncApi {
	return {
		cancelExercise: vi.fn(async () => undefined),
		cancelWorkout: vi.fn(async () => undefined),
		createExercise: vi.fn(async () => ({ id: 31 })),
		createWorkout: vi.fn(async () => ({ id: 21 })),
		endExercise: vi.fn(async () => undefined),
		endWorkout: vi.fn(async () => undefined),
		replaceSets: vi.fn(async () => []),
		...overrides
	};
}

describe('the time a set was logged', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		stored.records.clear();
		vi.useFakeTimers();
		vi.setSystemTime(new Date(LOGGED));
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('goes both ways between the API and the page', () => {
		const fromApi = toUiSet({ id: 4, exercise_id: 9, reps: 5, weight: 60, logged_at: LOGGED });
		expect(fromApi.loggedAt).toBe(LOGGED);
		expect(toSetRequest(fromApi)).toMatchObject({ reps: 5, weight: 60, logged_at: LOGGED });

		// A set from before sets had a time has none, and none is made up for it.
		const old = toUiSet({ id: 3, exercise_id: 9, reps: 5, weight: 60, logged_at: null });
		expect(old.loggedAt).toBeUndefined();
		expect(toSetRequest(old).logged_at).toBeUndefined();
	});

	it('is sent with a set logged with a connection', async () => {
		apiMocks.createSet.mockResolvedValueOnce({ id: 88, exercise_id: 9, reps: 5, weight: 60 });
		const state = stateWith(5, [exercise(9)]);

		await createExerciseSetActions({ state }).addSet(9, 5, 60);

		expect(apiMocks.createSet).toHaveBeenCalledWith(
			9,
			expect.objectContaining({ reps: 5, weight: 60, logged_at: LOGGED })
		);
		expect(setsOf(state)).toEqual([expect.objectContaining({ id: 88, loggedAt: LOGGED })]);
	});

	it('is the moment of the tap when the request fails and the set is kept on the device', async () => {
		apiMocks.createSet.mockImplementationOnce(async () => {
			// The phone waits for the network for a while before it gives up.
			vi.setSystemTime(new Date('2026-03-02T10:13:30.250Z'));
			throw new TypeError('Failed to fetch');
		});
		const state = stateWith(5, [exercise(9)]);

		await createExerciseSetActions({ state }).addSet(9, 5, 60);

		expect(get(state.offlineMode)).toBe(true);
		expect(setsOf(state)).toEqual([expect.objectContaining({ reps: 5, loggedAt: LOGGED })]);
	});

	it('stays with a set that is corrected', async () => {
		apiMocks.replaceSets.mockImplementationOnce(async (_id: number, sets: unknown[]) =>
			(sets as Array<Record<string, unknown>>).map((set, index) => ({
				id: 70 + index,
				exercise_id: 9,
				...set
			}))
		);
		const state = stateWith(5, [
			exercise(9, [
				{ id: 41, reps: 5, weight: 60, loggedAt: LOGGED },
				{ id: 42, reps: 5, weight: 60 }
			])
		]);
		vi.setSystemTime(new Date(A_DAY_LATER));

		await createExerciseSetActions({ state }).updateSet(9, 41, { reps: 6, weight: 62.5 });

		expect(apiMocks.replaceSets).toHaveBeenCalledWith(9, [
			expect.objectContaining({ reps: 6, weight: 62.5, logged_at: LOGGED }),
			expect.not.objectContaining({ logged_at: expect.anything() })
		]);
		expect(setsOf(state)[0]).toMatchObject({ id: 41, reps: 6, loggedAt: LOGGED });
		expect(setsOf(state)[1]!.loggedAt).toBeUndefined();
	});

	it('stays with the sets when the weight mode changes', async () => {
		apiMocks.endExercise.mockResolvedValueOnce(undefined);
		apiMocks.replaceSets.mockImplementationOnce(async (_id: number, sets: unknown[]) =>
			(sets as Array<Record<string, unknown>>).map((set, index) => ({
				id: 80 + index,
				exercise_id: 9,
				...set
			}))
		);
		const state = stateWith(5, [exercise(9, [{ id: 41, reps: 5, weight: 60, loggedAt: LOGGED }])]);
		vi.setSystemTime(new Date(A_DAY_LATER));

		await createExerciseWeightModeActions({
			state,
			refreshFromBackend: vi.fn(async () => undefined)
		}).toggleExercisePerSideWeight(9, true);

		expect(apiMocks.replaceSets).toHaveBeenCalledWith(9, [
			expect.objectContaining({ reps: 5, logged_at: LOGGED })
		]);
		expect(setsOf(state)[0]).toMatchObject({ id: 41, loggedAt: LOGGED });
	});

	it('is sent a day late with a set logged without a connection, and the set is sent once', async () => {
		// The whole session is logged with no connection.
		const state = stateWith(-100, [exercise(-1)]);
		state.offlineMode.set(true);
		const { persistInProgressSession } = await import('$lib/today/controller/offline');

		await createExerciseSetActions({ state }).addSet(-1, 5, 60);
		await persistInProgressSession(state);
		expect(setsOf(state)).toEqual([expect.objectContaining({ loggedAt: LOGGED })]);

		// The phone finds a connection the next day.
		vi.setSystemTime(new Date(A_DAY_LATER));
		const record = stored.records.get('offline.today.session.-100') as OfflineSessionRecord;
		const api = syncApi();
		vi.mocked(api.endExercise).mockRejectedValueOnce(new Error('reply lost'));
		await expect(syncOne(record, api)).rejects.toThrow('reply lost');

		expect(api.replaceSets).toHaveBeenCalledTimes(1);
		expect(api.replaceSets).toHaveBeenCalledWith(31, [
			expect.objectContaining({ reps: 5, weight: 60, logged_at: LOGGED })
		]);

		// The answer was lost and the phone sends the session again: the same
		// one list for the same exercise, which the server puts in place of what
		// it holds, so the set is stored once.
		const kept = stored.records.get('offline.today.session.-100') as OfflineSessionRecord;
		const again = syncApi();
		await syncOne(kept, again);

		expect(again.createWorkout).not.toHaveBeenCalled();
		expect(again.createExercise).not.toHaveBeenCalled();
		expect(again.replaceSets).toHaveBeenCalledTimes(1);
		expect(again.replaceSets).toHaveBeenCalledWith(31, [
			expect.objectContaining({ reps: 5, weight: 60, logged_at: LOGGED })
		]);
		expect((kept.session as UiSession).exercises[0]!.sets).toHaveLength(1);
	});
});
