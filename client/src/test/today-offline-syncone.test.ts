import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { OfflineSessionRecord } from '$lib/offline/todaySessions';
import type { UiSession } from '$lib/today/types';

const saved = vi.hoisted(() => ({ records: [] as OfflineSessionRecord[] }));

const sessionMocks = vi.hoisted(() => ({
	saveOfflineSession: vi.fn(async (record: OfflineSessionRecord) => {
		saved.records.push(structuredClone(record));
	}),
	deleteOfflineSession: vi.fn(async () => undefined),
	loadOfflineSession: vi.fn(async () => null),
	listOfflineSessions: vi.fn(async () => []),
	sessionKeyForId: (id: number) => `offline.today.session.${id}`
}));

vi.mock('$lib/offline/todaySessions', () => sessionMocks);

import { syncOne, type SyncApi } from '$lib/today/controller/offline';

function makeExercise(id: number, name: string) {
	return {
		id,
		name,
		startedAt: '2026-06-19T10:00:00.000Z',
		endedAt: '2026-06-19T10:05:00.000Z',
		notes: '',
		perSideWeight: false,
		splitWeight: false,
		settings: [],
		tracksReps: true,
		tracksTime: false,
		tracksWeight: true,
		status: 'done',
		sets: [{ id: -1, reps: 5, weight: 100 }]
	};
}

function makeRecord(): OfflineSessionRecord {
	return {
		key: 'offline.today.session.-100',
		status: 'in_progress',
		updated_at: '2026-06-19T10:00:00.000Z',
		session: {
			id: -100,
			startedAt: '2026-06-19T10:00:00.000Z',
			endedAt: '2026-06-19T10:10:00.000Z',
			notes: '',
			timezoneOffsetMinutes: 0,
			exercises: [makeExercise(-1, 'Bench'), makeExercise(-2, 'Squat')]
		} as unknown as UiSession,
		server_exercise_ids_by_local: {},
		deleted_server_exercise_ids: []
	};
}

function makeApi(overrides: Partial<SyncApi> = {}): SyncApi {
	return {
		cancelExercise: vi.fn(async () => undefined),
		cancelWorkout: vi.fn(async () => undefined),
		createExercise: vi.fn(async () => ({ id: Math.floor(Math.random() * 1000) + 1 })),
		createWorkout: vi.fn(async () => ({ id: 555 })),
		endExercise: vi.fn(async () => undefined),
		endWorkout: vi.fn(async () => undefined),
		replaceSets: vi.fn(async () => []),
		...overrides
	};
}

describe('syncOne idempotency across partial failures', () => {
	beforeEach(() => {
		saved.records = [];
		vi.clearAllMocks();
	});

	it('persists server_workout_id and exercise map before a mid-loop failure', async () => {
		let calls = 0;
		const createExercise = vi.fn(async () => {
			calls += 1;
			if (calls === 1) return { id: 11 };
			throw new TypeError('Failed to fetch');
		});
		const api = makeApi({ createExercise });

		await expect(syncOne(makeRecord(), api)).rejects.toThrow();

		// The workout id and the first exercise's mapping must be persisted so a
		// retry resumes rather than re-creating the workout.
		const last = saved.records.at(-1);
		expect(last?.server_workout_id).toBe(555);
		expect(last?.server_exercise_ids_by_local).toEqual({ '-1': 11 });
	});

	it('sends stable idempotency keys derived from local ids (F-HIGH-3)', async () => {
		const createWorkout = vi.fn(async () => ({ id: 555 }));
		const createExercise = vi.fn(async () => ({ id: Math.floor(Math.random() * 1000) + 1 }));
		const api = makeApi({ createWorkout, createExercise });

		await syncOne(makeRecord(), api);

		// Workout key is derived from the session's negative local id, so a retry
		// carries the same key and the server dedups it.
		expect(createWorkout).toHaveBeenCalledWith(expect.anything(), 'w:-100');
		// Each exercise create carries a key derived from its own local id.
		expect(createExercise).toHaveBeenCalledWith(555, expect.anything(), 'e:-1');
		expect(createExercise).toHaveBeenCalledWith(555, expect.anything(), 'e:-2');
	});

	it('sends the plan a session was started from with no connection', async () => {
		const plan = {
			id: 4,
			name: 'Push day',
			exercises: [
				{
					position: 0,
					exercise_type: 'Bench',
					notes: null,
					per_side_weight: false,
					split_weight: false,
					settings: [{ key: 'Bench', value: 'Flat' }]
				},
				{ position: 1, exercise_type: 'Dips', settings: [] }
			]
		};
		const record = makeRecord();
		record.session.plan = plan;
		const api = makeApi();

		await syncOne(record, api);

		expect(api.createWorkout).toHaveBeenCalledWith(
			{
				date: '2026-06-19T10:00:00.000Z',
				start_time: '2026-06-19T10:00:00.000Z',
				notes: undefined,
				timezone_offset_minutes: 0,
				plan
			},
			'w:-100'
		);
		// Only what was logged is created: "Dips" was never reached.
		expect(api.createExercise).toHaveBeenCalledTimes(2);
	});

	it('sends no plan for a session started without one', async () => {
		const api = makeApi();

		await syncOne(makeRecord(), api);

		const [payload] = vi.mocked(api.createWorkout).mock.calls[0];
		expect(payload).not.toHaveProperty('plan');
	});

	it('retry after partial failure does not re-create the workout or done exercises', async () => {
		// Simulate the persisted state after the first run created workout 555 and
		// mapped the first exercise.
		const record = makeRecord();
		record.server_workout_id = 555;
		record.server_exercise_ids_by_local = { '-1': 11 };

		const api = makeApi();
		await syncOne(record, api);

		expect(api.createWorkout).not.toHaveBeenCalled();
		// Only the still-unmapped second exercise should be created.
		expect(api.createExercise).toHaveBeenCalledTimes(1);
	});
});

it('sends an edited note on an existing session without ending it', async () => {
	const record = makeRecord();
	record.session.id = 42;
	Object.assign(record.session, { notes: 'pause', notesEdited: true });
	const api = { ...makeApi(), saveWorkoutNotes: vi.fn(async () => undefined) };
	await syncOne(record, api);
	expect(api.saveWorkoutNotes).toHaveBeenCalledExactlyOnceWith(42, 'pause');
	expect(api.endWorkout).not.toHaveBeenCalled();
});

it('keeps the saved name when replay resumes after losing the connection', async () => {
	const record = makeRecord();
	const api = makeApi({
		createExercise: async () => ({ id: 11, exercise_type: 'Bench press' }),
		replaceSets: async () => {
			throw new TypeError('Failed to fetch');
		}
	});
	await expect(syncOne(record, api)).rejects.toThrow('Failed to fetch');
	const result = await syncOne(saved.records.at(-1)!, makeApi());
	expect(result?.names.get(-1)).toBe('Bench press');
});
