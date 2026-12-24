import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTodayState } from '$lib/today/controller/state';
import { createSessionActions } from '$lib/today/controller/actions/session';

const apiMocks = vi.hoisted(() => ({
	createWorkout: vi.fn(),
	cancelWorkout: vi.fn(),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	startWorkoutFromTemplate: vi.fn()
}));

vi.mock('$lib/api', () => ({
	createWorkout: apiMocks.createWorkout,
	cancelWorkout: apiMocks.cancelWorkout,
	endExercise: apiMocks.endExercise,
	endWorkout: apiMocks.endWorkout,
	startWorkoutFromTemplate: apiMocks.startWorkoutFromTemplate
}));

const heldPlanMocks = vi.hoisted(() => ({
	heldPlan: vi.fn()
}));

vi.mock('$lib/offline/plans', () => ({
	heldPlan: heldPlanMocks.heldPlan
}));

const demoMocks = vi.hoisted(() => ({
	createDemoSession: vi.fn(),
	EXERCISE_LIBRARY: []
}));

vi.mock('$lib/mocks/today', () => ({
	createDemoSession: demoMocks.createDemoSession,
	EXERCISE_LIBRARY: demoMocks.EXERCISE_LIBRARY
}));

const offlineSessionMocks = vi.hoisted(() => ({
	loadOfflineSession: vi.fn(),
	saveOfflineSession: vi.fn(),
	deleteOfflineSession: vi.fn(),
	sessionKeyForId: vi.fn((id: number) => `session:${id}`)
}));

vi.mock('$lib/offline/todaySessions', () => ({
	loadOfflineSession: offlineSessionMocks.loadOfflineSession,
	saveOfflineSession: offlineSessionMocks.saveOfflineSession,
	deleteOfflineSession: offlineSessionMocks.deleteOfflineSession,
	sessionKeyForId: offlineSessionMocks.sessionKeyForId
}));

const offlineActionMocks = vi.hoisted(() => ({
	hydrateOfflineState: vi.fn(),
	persistInProgressSession: vi.fn(),
	refreshPendingSyncCount: vi.fn(),
	setOffline: vi.fn(
		(
			access: {
				offlineMode: { set: (value: boolean) => void };
				notice: { set: (value: string | null) => void };
			},
			message?: string
		) => {
			access.offlineMode.set(true);
			access.notice.set(
				message ?? 'Offline mode: changes are saved on this device and will sync later.'
			);
		}
	)
}));

vi.mock('$lib/today/controller/offline', () => ({
	hydrateOfflineState: offlineActionMocks.hydrateOfflineState,
	persistInProgressSession: offlineActionMocks.persistInProgressSession,
	refreshPendingSyncCount: offlineActionMocks.refreshPendingSyncCount,
	setOffline: offlineActionMocks.setOffline
}));

const sharedMocks = vi.hoisted(() => ({
	resetLocalSessionUi: vi.fn()
}));

vi.mock('$lib/today/controller/actions/shared', () => ({
	resetLocalSessionUi: sharedMocks.resetLocalSessionUi
}));

describe('today controller session actions', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		demoMocks.createDemoSession.mockReturnValue({
			startedAt: '2026-01-01T10:00:00.000Z',
			notes: 'demo',
			exercises: []
		});
	});

	it('starts an online empty session', async () => {
		apiMocks.createWorkout.mockResolvedValueOnce({ id: 42 });

		const state = createTodayState();
		const refreshFromBackend = vi.fn(async () => undefined);
		const addExercise = vi.fn(async () => undefined);
		const actions = createSessionActions({ state, addExercise, refreshFromBackend });

		await actions.startSession('empty');

		expect(apiMocks.createWorkout).toHaveBeenCalledTimes(1);
		expect(get(state.currentSession)?.id).toBe(42);
		expect(refreshFromBackend).toHaveBeenCalledTimes(1);
		expect(addExercise).not.toHaveBeenCalled();
	});

	it('falls back to offline local session when start fails from network', async () => {
		apiMocks.createWorkout.mockRejectedValueOnce(new TypeError('Failed to fetch'));

		const state = createTodayState();
		const refreshFromBackend = vi.fn(async () => undefined);
		const addExercise = vi.fn(async () => undefined);
		const actions = createSessionActions({ state, addExercise, refreshFromBackend });

		await actions.startSession('empty');

		const session = get(state.currentSession);
		expect(session).toBeTruthy();
		expect(session!.id).toBeLessThan(0);
		expect(offlineActionMocks.setOffline).toHaveBeenCalledTimes(1);
		expect(offlineActionMocks.persistInProgressSession).toHaveBeenCalledTimes(1);
		expect(refreshFromBackend).toHaveBeenCalledTimes(1);
	});

	it('cancels local session with linked server id by saving pending cancel record', async () => {
		const state = createTodayState();
		state.offlineMode.set(true);
		state.currentSession.set({
			id: -7,
			startedAt: '2026-01-01T10:00:00.000Z',
			notes: 'n',
			exercises: []
		});
		offlineSessionMocks.loadOfflineSession.mockResolvedValueOnce({
			key: 'session:-7',
			status: 'in_progress',
			updated_at: '2026-01-01T10:01:00.000Z',
			session: get(state.currentSession),
			server_workout_id: 900,
			server_exercise_ids_by_local: {},
			deleted_server_exercise_ids: []
		});

		const refreshFromBackend = vi.fn(async () => undefined);
		const addExercise = vi.fn(async () => undefined);
		const actions = createSessionActions({ state, addExercise, refreshFromBackend });

		await actions.cancelSession();

		expect(offlineSessionMocks.saveOfflineSession).toHaveBeenCalledWith(
			expect.objectContaining({
				status: 'pending_sync',
				cancel_workout: true,
				server_workout_id: 900
			})
		);
		expect(get(state.currentSession)).toBeNull();
		expect(get(state.notice)).toBe('Session canceled locally.');
		expect(offlineActionMocks.refreshPendingSyncCount).toHaveBeenCalledTimes(1);
	});

	it('ends a local session by persisting pending_sync with mood and notes', async () => {
		const state = createTodayState();
		state.offlineMode.set(true);
		state.endModalOpen.set(true);
		state.endMood.set('😊');
		state.endNotes.set('  great session  ');
		state.currentSession.set({
			id: -9,
			startedAt: '2026-01-01T10:00:00.000Z',
			notes: 'session note',
			exercises: [
				{
					id: -3,
					name: 'Bench Press',
					notes: '',
					startedAt: '2026-01-01T10:00:00.000Z',
					endedAt: '2026-01-01T10:05:00.000Z',
					status: 'active',
					perSideWeight: false,
					splitWeight: false,
					settings: [],
					sets: []
				}
			]
		});
		offlineSessionMocks.loadOfflineSession.mockResolvedValueOnce(null);

		const refreshFromBackend = vi.fn(async () => undefined);
		const addExercise = vi.fn(async () => undefined);
		const actions = createSessionActions({ state, addExercise, refreshFromBackend });

		await actions.submitEndSession();

		expect(offlineSessionMocks.saveOfflineSession).toHaveBeenCalledWith(
			expect.objectContaining({
				key: 'session:-9',
				status: 'pending_sync',
				end_mood: '😊',
				end_notes: 'great session'
			})
		);
		expect(get(state.currentSession)).toBeNull();
		expect(get(state.endModalOpen)).toBe(false);
		expect(offlineActionMocks.setOffline).toHaveBeenCalledWith(
			expect.anything(),
			'Saved locally. Sync when you’re back online.'
		);
	});

	it('online end-session network failure persists a replayable pending_sync end record (F-HIGH-2)', async () => {
		apiMocks.endExercise.mockResolvedValue(undefined);
		// endWorkout drops mid-flight after exercises were ended.
		apiMocks.endWorkout.mockRejectedValueOnce(new TypeError('Failed to fetch'));

		const state = createTodayState();
		state.endModalOpen.set(true);
		state.endMood.set('😐');
		state.endNotes.set('  solid  ');
		state.currentSession.set({
			id: 55,
			startedAt: '2026-01-01T10:00:00.000Z',
			notes: 'server session',
			exercises: [
				{
					id: 88,
					name: 'Squat',
					notes: '',
					startedAt: '2026-01-01T10:00:00.000Z',
					endedAt: '2026-01-01T10:05:00.000Z',
					status: 'active',
					perSideWeight: false,
					splitWeight: false,
					settings: [],
					sets: []
				}
			]
		});
		offlineSessionMocks.loadOfflineSession.mockResolvedValueOnce(null);

		const actions = createSessionActions({
			state,
			addExercise: vi.fn(async () => undefined),
			refreshFromBackend: vi.fn(async () => undefined)
		});

		await actions.submitEndSession();

		// The offline record must carry the mood/notes AND an endedAt so syncOne's
		// endWorkout branch fires on reconnect — not a bare in_progress record.
		expect(offlineSessionMocks.saveOfflineSession).toHaveBeenCalledWith(
			expect.objectContaining({
				status: 'pending_sync',
				end_mood: '😐',
				end_notes: 'solid',
				server_workout_id: 55,
				session: expect.objectContaining({ endedAt: expect.any(String) })
			})
		);
		expect(offlineActionMocks.persistInProgressSession).not.toHaveBeenCalled();
		expect(get(state.currentSession)).toBeNull();
		expect(get(state.endModalOpen)).toBe(false);
	});

	it('surfaces start-session non-network errors', async () => {
		apiMocks.createWorkout.mockRejectedValueOnce(new Error('server rejected payload'));

		const state = createTodayState();
		const refreshFromBackend = vi.fn(async () => undefined);
		const actions = createSessionActions({
			state,
			addExercise: vi.fn(async () => undefined),
			refreshFromBackend
		});

		await actions.startSession('empty');

		expect(offlineActionMocks.setOffline).not.toHaveBeenCalled();
		expect(get(state.error)).toBe('server rejected payload');
		expect(refreshFromBackend).toHaveBeenCalledTimes(1);
	});

	const pushA = {
		template: {
			id: 12,
			name: 'Push A',
			exercise_count: 2,
			created_at: '2026-01-01T00:00:00.000Z',
			updated_at: '2026-01-01T00:00:00.000Z'
		},
		exercises: [
			{
				id: 31,
				template_id: 12,
				position: 2,
				exercise_type: 'Overhead Press',
				notes: null,
				per_side_weight: false,
				split_weight: false,
				settings: []
			},
			{
				id: 30,
				template_id: 12,
				position: 1,
				exercise_type: 'Bench Press',
				notes: 'pause reps',
				per_side_weight: true,
				split_weight: true,
				settings: [
					{ id: 1, template_exercise_id: 30, key: 'Bench angle', value: '30' },
					{ id: 2, template_exercise_id: 30, key: '_tracking_fields', value: 'reps,weight' }
				]
			}
		]
	};

	it('asks the server to start from a plan, and shows the session the server holds', async () => {
		apiMocks.startWorkoutFromTemplate.mockResolvedValueOnce({ id: 77 });
		heldPlanMocks.heldPlan.mockResolvedValueOnce(null);

		const state = createTodayState();
		const refreshFromBackend = vi.fn(async () => undefined);
		const addExercise = vi.fn(async () => undefined);
		const actions = createSessionActions({ state, addExercise, refreshFromBackend });

		await actions.startSessionFromTemplate(12);

		expect(apiMocks.startWorkoutFromTemplate).toHaveBeenCalledTimes(1);
		const [planId, payload, , key] = apiMocks.startWorkoutFromTemplate.mock.calls[0];
		expect(planId).toBe(12);
		expect(payload).toEqual({
			date: expect.any(String),
			start_time: payload.date,
			timezone_offset_minutes: new Date(payload.date).getTimezoneOffset()
		});
		expect(key).toMatch(/^w:-\d+$/);
		// The session and its plan come from the server, as in any other browser.
		expect(refreshFromBackend).toHaveBeenCalledTimes(1);
		expect(get(state.currentSession)).toMatchObject({ id: 77, exercises: [] });
		// Nothing is created on the side: no session of the device's own, no exercise.
		expect(apiMocks.createWorkout).not.toHaveBeenCalled();
		expect(addExercise).not.toHaveBeenCalled();
		expect(offlineActionMocks.setOffline).not.toHaveBeenCalled();
		expect(get(state.error)).toBeNull();
	});

	it('shows the session at once when the connection drops right after the start', async () => {
		apiMocks.startWorkoutFromTemplate.mockResolvedValueOnce({ id: 77 });
		heldPlanMocks.heldPlan.mockResolvedValueOnce(pushA);

		const state = createTodayState();
		const actions = createSessionActions({
			state,
			addExercise: vi.fn(async () => undefined),
			// The read that follows the start finds no connection and changes nothing.
			refreshFromBackend: vi.fn(async () => undefined)
		});

		await actions.startSessionFromTemplate(12);

		// The session the server started, with the plan this device holds for now.
		expect(get(state.currentSession)?.id).toBe(77);
		expect(get(state.plannedTemplateExercises).map((exercise) => exercise.name)).toEqual([
			'Bench Press',
			'Overhead Press'
		]);
	});

	it('with no connection, starts on the device from the plan it holds', async () => {
		apiMocks.startWorkoutFromTemplate.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		heldPlanMocks.heldPlan.mockResolvedValueOnce(pushA);

		const state = createTodayState();
		const addExercise = vi.fn(async () => undefined);
		const actions = createSessionActions({
			state,
			addExercise,
			refreshFromBackend: vi.fn(async () => undefined)
		});

		await actions.startSessionFromTemplate(12);

		expect(heldPlanMocks.heldPlan).toHaveBeenCalledWith(12);
		const session = get(state.currentSession);
		expect(session!.id).toBeLessThan(0);
		expect(session!.exercises).toEqual([]);
		expect(session!.plan).toEqual({
			id: 12,
			name: 'Push A',
			exercises: [
				{
					position: 0,
					exercise_type: 'Bench Press',
					notes: 'pause reps',
					per_side_weight: true,
					split_weight: true,
					settings: [
						{ key: 'Bench angle', value: '30' },
						{ key: '_tracking_fields', value: 'reps,weight' }
					]
				},
				{
					position: 1,
					exercise_type: 'Overhead Press',
					notes: null,
					per_side_weight: false,
					split_weight: false,
					settings: []
				}
			]
		});
		expect(get(state.plannedTemplateExercises).map((exercise) => exercise.name)).toEqual([
			'Bench Press',
			'Overhead Press'
		]);
		expect(get(state.plannedTemplateExercises)[0]).toEqual({
			position: 0,
			name: 'Bench Press',
			notes: 'pause reps',
			perSideWeight: true,
			splitWeight: true,
			tracksReps: true,
			tracksTime: false,
			tracksWeight: true,
			settings: [{ key: 'Bench angle', value: '30' }]
		});
		// The session goes to the server later under the key the lost start carried,
		// so a start that did reach the server is not made a second time.
		expect(apiMocks.startWorkoutFromTemplate.mock.calls[0][3]).toBe(`w:${session!.id}`);
		expect(offlineActionMocks.setOffline).toHaveBeenCalledTimes(1);
		expect(offlineActionMocks.persistInProgressSession).toHaveBeenCalledTimes(1);
		expect(addExercise).not.toHaveBeenCalled();
		expect(get(state.error)).toBeNull();
	});

	it('with no connection and a plan this device does not hold, starts nothing and says why', async () => {
		apiMocks.startWorkoutFromTemplate.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		heldPlanMocks.heldPlan.mockResolvedValueOnce(null);

		const state = createTodayState();
		const actions = createSessionActions({
			state,
			addExercise: vi.fn(async () => undefined),
			refreshFromBackend: vi.fn(async () => undefined)
		});

		await actions.startSessionFromTemplate(12);

		expect(get(state.currentSession)).toBeNull();
		expect(get(state.error)).toBe(
			'This template is not on this device yet. Connect to start from it.'
		);
		expect(offlineActionMocks.persistInProgressSession).not.toHaveBeenCalled();
	});

	it('shows a refusal of the server and starts nothing on the device', async () => {
		apiMocks.startWorkoutFromTemplate.mockRejectedValueOnce(
			new Error('You already have an active session.')
		);

		const state = createTodayState();
		// As the real one does, the read clears the error it finds.
		const refreshFromBackend = vi.fn(async () => state.error.set(null));
		const actions = createSessionActions({
			state,
			addExercise: vi.fn(async () => undefined),
			refreshFromBackend
		});

		await actions.startSessionFromTemplate(12);

		// Today reads the server again, so the session that is in the way shows,
		// and the refusal is still on screen after that read.
		expect(refreshFromBackend).toHaveBeenCalledTimes(1);
		expect(get(state.error)).toBe('You already have an active session.');
		expect(heldPlanMocks.heldPlan).not.toHaveBeenCalled();
		expect(offlineActionMocks.setOffline).not.toHaveBeenCalled();
	});
});
