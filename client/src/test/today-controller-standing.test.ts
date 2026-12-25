import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { UiSession } from '$lib/today/types';
import type { ExerciseStanding } from '$lib/types';
import { createTodayController } from '$lib/today/controller';
import { standingKey } from '$lib/today/standing';
import { getExerciseStanding } from '$lib/api';
import { listOfflineSessions } from '$lib/offline/todaySessions';

vi.mock('$lib/api', () => ({
	cancelExercise: vi.fn(),
	cancelWorkout: vi.fn(),
	createExercise: vi.fn(),
	createWorkout: vi.fn(),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	getExerciseStanding: vi.fn(),
	getExerciseTypes: vi.fn(async () => []),
	getWorkouts: vi.fn(async () => []),
	replaceSets: vi.fn()
}));

vi.mock('$lib/offline/todaySessions', async (original) => ({
	...(await original<typeof import('$lib/offline/todaySessions')>()),
	listOfflineSessions: vi.fn(async () => [])
}));

// One record to send, which the sync is told went through.
vi.mock('$lib/today/controller/offline', async (original) => ({
	...(await original<typeof import('$lib/today/controller/offline')>()),
	syncOne: vi.fn(async () => undefined),
	refreshPendingSyncCount: vi.fn(async () => undefined)
}));

const found: ExerciseStanding = {
	sessions: 3,
	compared: 3,
	streak: 2,
	tracked: { weight: true, reps: true, time: false },
	best: null,
	previous: null,
	change: null,
	to_beat: { weight: 30, reps: 12, duration_seconds: null }
};

const bench = { name: 'Bench Press', tracksReps: true, tracksTime: false, tracksWeight: true };

function session(id: number): UiSession {
	return { id, startedAt: '2026-01-02T10:00:00.000Z', notes: '', exercises: [] };
}

describe('where an exercise stands, for the session now running', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getExerciseStanding).mockResolvedValue(found);
	});

	it('leaves the running session out and says what the exercise tracks now', async () => {
		const controller = createTodayController();
		controller.currentSession.set(session(77));

		await controller.loadStanding(bench);

		expect(getExerciseStanding).toHaveBeenCalledWith('Bench Press', {
			excludeWorkoutId: 77,
			tracks: 'reps,weight'
		});
		expect(get(controller.standings)[standingKey(77, bench)]).toEqual(found);
	});

	it('asks once for an exercise, under any spelling of its name', async () => {
		const controller = createTodayController();
		controller.currentSession.set(session(77));

		await controller.loadStanding(bench);
		await controller.loadStanding({ ...bench, name: ' bench press' });

		expect(getExerciseStanding).toHaveBeenCalledTimes(1);
	});

	it('asks again when the exercise tracks something else, and for another session', async () => {
		const controller = createTodayController();
		controller.currentSession.set(session(77));
		await controller.loadStanding(bench);

		await controller.loadStanding({ ...bench, tracksWeight: false });
		expect(getExerciseStanding).toHaveBeenLastCalledWith('Bench Press', {
			excludeWorkoutId: 77,
			tracks: 'reps'
		});

		controller.currentSession.set(session(78));
		await controller.loadStanding(bench);
		expect(getExerciseStanding).toHaveBeenCalledTimes(3);
	});

	it('does not ask with no connection', async () => {
		const controller = createTodayController();
		controller.currentSession.set(session(77));
		controller.offlineMode.set(true);
		await controller.loadStanding(bench);

		expect(getExerciseStanding).not.toHaveBeenCalled();
	});

	it('asks for a session started with no connection too, with no session to leave out', async () => {
		const controller = createTodayController();
		controller.currentSession.set(session(-5));

		await controller.loadStanding(bench);

		expect(getExerciseStanding).toHaveBeenCalledWith('Bench Press', {
			excludeWorkoutId: undefined,
			tracks: 'reps,weight'
		});
		expect(get(controller.standings)[standingKey(-5, bench)]).toEqual(found);
	});

	it('forgets the answers when a sync has sent sessions to the server', async () => {
		localStorage.setItem('auth.activeUserId', '1');
		const controller = createTodayController();
		controller.currentSession.set(session(77));
		await controller.loadStanding(bench);
		expect(Object.keys(get(controller.standings))).toHaveLength(1);

		vi.mocked(listOfflineSessions).mockResolvedValueOnce([{ key: 'k' } as never]);
		await controller.syncPendingSessions();

		expect(get(controller.standings)).toEqual({});
	});

	it('keeps nothing when the request fails, and asks again the next time', async () => {
		vi.mocked(getExerciseStanding).mockRejectedValueOnce(new Error('Failed to fetch'));
		const controller = createTodayController();
		controller.currentSession.set(session(77));

		await controller.loadStanding(bench);
		expect(get(controller.standings)).toEqual({});

		await controller.loadStanding(bench);
		expect(get(controller.standings)[standingKey(77, bench)]).toEqual(found);
	});
});
