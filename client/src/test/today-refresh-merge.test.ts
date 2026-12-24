import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
	getWorkouts: vi.fn(),
	getWorkout: vi.fn()
}));

vi.mock('$lib/api', () => apiMocks);

const offlineMocks = vi.hoisted(() => ({
	findInProgressOffline: vi.fn(async () => null as unknown),
	getRecentSessionsStorageKey: vi.fn(() => 'recent'),
	hydrateOfflineState: vi.fn(async () => undefined),
	refreshPendingSyncCount: vi.fn(async () => 0),
	setOffline: vi.fn()
}));

vi.mock('$lib/today/controller/offline', () => offlineMocks);

vi.mock('$lib/offline/storage', () => ({ kvSet: vi.fn(async () => undefined) }));
const sessionStoreMocks = vi.hoisted(() => ({
	deleteOfflineSession: vi.fn(async () => undefined),
	saveOfflineSession: vi.fn(async (record: unknown) => {
		void record;
	})
}));
vi.mock('$lib/offline/todaySessions', () => sessionStoreMocks);

import { refreshFromBackend } from '$lib/today/controller/actions/backend';
import { createTodayState } from '$lib/today/controller/state';

const ACTIVE = {
	id: 10,
	date: '2026-06-19T10:00:00.000Z',
	start_time: '2026-06-19T10:00:00.000Z',
	end_time: '2026-06-19T10:00:00.000Z',
	running: true,
	counts: false,
	duration_minutes: null
};

const serverWorkout = {
	workout: { ...ACTIVE, notes: '', feedback: null },
	exercises: [
		{
			exercise: {
				id: 7,
				workout_id: 10,
				exercise_type: 'Bench',
				start_time: '2026-06-19T10:01:00.000Z',
				end_time: '2026-06-19T10:01:00.000Z',
				notes: null,
				per_side_weight: false,
				split_weight: false,
				settings: []
			},
			// Server only knows about one set; the offline edit added a second.
			sets: [{ id: 100, exercise_id: 7, reps: 5, weight: 100, notes: null }]
		}
	]
};

describe('refreshFromBackend with unsynced offline edits (audit #3 C)', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		apiMocks.getWorkouts.mockResolvedValue([ACTIVE]);
		apiMocks.getWorkout.mockResolvedValue(serverWorkout);
	});

	it('prefers offline edits over the server copy for the active workout', async () => {
		offlineMocks.findInProgressOffline.mockResolvedValue({
			key: 'offline.today.session.10',
			status: 'in_progress',
			server_workout_id: 10,
			session: {
				id: 10,
				startedAt: ACTIVE.start_time,
				endedAt: ACTIVE.start_time,
				notes: '',
				timezoneOffsetMinutes: 0,
				exercises: [
					{
						id: 7,
						name: 'Bench',
						startedAt: '2026-06-19T10:01:00.000Z',
						endedAt: '2026-06-19T10:01:00.000Z',
						notes: '',
						perSideWeight: false,
						splitWeight: false,
						settings: [],
						tracksReps: true,
						tracksTime: false,
						tracksWeight: true,
						status: 'in_progress',
						sets: [
							{ id: 100, reps: 5, weight: 100 },
							{ id: -1, reps: 5, weight: 105 }
						]
					}
				]
			}
		});

		const state = createTodayState();
		await refreshFromBackend(state);

		const session = get(state.currentSession);
		expect(session?.id).toBe(10);
		// The offline-added second set must survive the refresh.
		expect(session?.exercises[0]?.sets).toHaveLength(2);
	});

	it('shows the next exercises of a session this browser never saw start', async () => {
		offlineMocks.findInProgressOffline.mockResolvedValue(null);
		apiMocks.getWorkout.mockResolvedValue({
			...serverWorkout,
			plan: {
				id: 3,
				name: 'Push day',
				exercises: [
					{ position: 0, exercise_type: 'Bench', settings: [] },
					{
						position: 1,
						exercise_type: 'Plank',
						notes: 'Elbows under shoulders',
						settings: [{ key: '_tracking_fields', value: 'time' }]
					},
					{ position: 2, exercise_type: 'Dips', per_side_weight: false, settings: [] }
				]
			}
		});

		// A fresh state, as in a second browser: nothing but what the server sends.
		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.currentSession)?.plan?.name).toBe('Push day');
		// "Bench" is already in the session, so two are left, in the plan's order.
		expect(get(state.plannedTemplateExercises)).toEqual([
			expect.objectContaining({
				position: 1,
				name: 'Plank',
				notes: 'Elbows under shoulders',
				tracksReps: false,
				tracksTime: true
			}),
			expect.objectContaining({ position: 2, name: 'Dips' })
		]);
	});

	const pushDay = (exercises: string[]) => ({
		id: 3,
		name: 'Push day',
		exercises: exercises.map((exercise_type, position) => ({
			position,
			exercise_type,
			settings: []
		}))
	});

	const loggedOnThisDevice = {
		id: -7,
		name: 'Bench',
		startedAt: '2026-06-19T10:01:00.000Z',
		endedAt: '2026-06-19T10:01:00.000Z',
		notes: '',
		perSideWeight: false,
		splitWeight: false,
		settings: [],
		tracksReps: true,
		tracksTime: false,
		tracksWeight: true,
		status: 'in_progress',
		sets: [{ id: -1, reps: 5, weight: 100 }]
	};

	it('carries on with the session this device started when only the answer was lost', async () => {
		// The start reached the server, which made session 10. Its answer never
		// came, so the device started the same session itself and logged in it.
		const record = {
			key: 'offline.today.session.-100',
			status: 'in_progress',
			session: {
				id: -100,
				// The same moment as the server's, written the way the device writes it.
				startedAt: '2026-06-19T10:00:00.000Z',
				notes: '',
				timezoneOffsetMinutes: 0,
				plan: pushDay(['Bench', 'Dips']),
				exercises: [loggedOnThisDevice]
			}
		};
		offlineMocks.findInProgressOffline.mockResolvedValue(record);
		apiMocks.getWorkout.mockResolvedValue({
			workout: { ...serverWorkout.workout, start_time: '2026-06-19T10:00:00Z' },
			exercises: [],
			plan: pushDay(['Bench', 'Dips'])
		});

		const state = createTodayState();
		await refreshFromBackend(state);

		// What was logged is still on screen, not the server's empty session.
		const session = get(state.currentSession);
		expect(session?.id).toBe(-100);
		expect(session?.exercises[0]?.sets).toHaveLength(1);
		expect(get(state.plannedTemplateExercises).map((e) => e.name)).toEqual(['Dips']);
		// From now on the device knows which session of the server this is, so
		// what it logged goes into that one and no second session is made.
		expect(sessionStoreMocks.saveOfflineSession).toHaveBeenCalledTimes(1);
		expect(sessionStoreMocks.saveOfflineSession.mock.calls[0][0]).toMatchObject({
			key: 'offline.today.session.-100',
			server_workout_id: 10,
			session: { id: -100 }
		});
	});

	it('leaves a session of this device alone when the running one started at another moment', async () => {
		offlineMocks.findInProgressOffline.mockResolvedValue({
			key: 'offline.today.session.-100',
			status: 'in_progress',
			session: {
				id: -100,
				startedAt: '2026-06-19T09:30:00.000Z',
				notes: '',
				timezoneOffsetMinutes: 0,
				plan: pushDay(['Bench', 'Dips']),
				exercises: [loggedOnThisDevice]
			}
		});
		apiMocks.getWorkout.mockResolvedValue({
			...serverWorkout,
			plan: pushDay(['Bench', 'Dips'])
		});

		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.currentSession)?.id).toBe(10);
		expect(sessionStoreMocks.saveOfflineSession).not.toHaveBeenCalled();
	});

	it("keeps the server's copy of the plan when the device's edits are shown", async () => {
		// The device took its own, older copy of the plan when the start's read failed.
		offlineMocks.findInProgressOffline.mockResolvedValue({
			key: 'offline.today.session.10',
			status: 'in_progress',
			server_workout_id: 10,
			session: {
				id: 10,
				startedAt: ACTIVE.start_time,
				notes: '',
				timezoneOffsetMinutes: 0,
				plan: pushDay(['Bench']),
				exercises: [{ ...loggedOnThisDevice, id: 7 }]
			}
		});
		apiMocks.getWorkout.mockResolvedValue({
			...serverWorkout,
			plan: pushDay(['Bench', 'Dips', 'Plank'])
		});

		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.currentSession)?.exercises[0]?.sets).toEqual(loggedOnThisDevice.sets);
		expect(get(state.plannedTemplateExercises).map((e) => e.name)).toEqual(['Dips', 'Plank']);
	});

	it('a session without a plan has no next exercises', async () => {
		offlineMocks.findInProgressOffline.mockResolvedValue(null);

		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.currentSession)?.plan).toBeUndefined();
		expect(get(state.plannedTemplateExercises)).toEqual([]);
	});

	it('uses the server copy when there is no offline record', async () => {
		offlineMocks.findInProgressOffline.mockResolvedValue(null);

		const state = createTodayState();
		await refreshFromBackend(state);

		const session = get(state.currentSession);
		expect(session?.id).toBe(10);
		expect(session?.exercises[0]?.sets).toHaveLength(1);
	});
});
