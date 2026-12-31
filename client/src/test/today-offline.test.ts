import { render, screen, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import SessionExercise from '$lib/components/today/SessionExercise.svelte';
import { createTodayController } from '$lib/today/controller';
import { createExercise } from '$lib/api';
import { loadOfflineSession, sessionKeyForId } from '$lib/offline/todaySessions';

vi.mock('$lib/api', () => ({
	cancelExercise: vi.fn(),
	cancelWorkout: vi.fn(),
	saveWorkoutNotes: vi.fn(),
	createExercise: vi.fn(),
	createSet: vi.fn(),
	createWorkout: vi.fn(async () => {
		throw new TypeError('Failed to fetch');
	}),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	getExerciseTypes: vi.fn(async () => []),
	getWorkout: vi.fn(),
	getWorkouts: vi.fn(async () => {
		throw new TypeError('Failed to fetch');
	}),
	replaceSets: vi.fn()
}));

describe('offline today flow', () => {
	it('starts and persists a local session when offline', async () => {
		localStorage.clear();
		// A real offline session happens while logged in, so an active user scope
		// exists for persistence (F-LOW-2 guard).
		localStorage.setItem('auth.activeUserId', '1');
		const controller = createTodayController();

		await controller.startSession('empty');

		const session = get(controller.currentSession);
		expect(session).toBeTruthy();
		expect(session!.id).toBeLessThan(0);

		const record = await loadOfflineSession(sessionKeyForId(session!.id));
		expect(record?.status).toBe('in_progress');
		expect(record?.session.id).toBe(session!.id);
		expect(get(controller.notice)).toBeTruthy();
	});

	it('adds exercises locally without calling the API', async () => {
		localStorage.clear();
		// A real offline session happens while logged in, so an active user scope
		// exists for persistence (F-LOW-2 guard).
		localStorage.setItem('auth.activeUserId', '1');
		const controller = createTodayController();

		await controller.startSession('empty');
		await controller.addExercise('Bench Press');

		expect(createExercise).not.toHaveBeenCalled();
		const session = get(controller.currentSession);
		expect(session?.exercises).toHaveLength(1);
		expect(session?.exercises[0]?.id).toBeLessThan(0);
	});

	it('leaves the other exercise in progress when one is marked done', async () => {
		localStorage.clear();
		// A real offline session happens while logged in, so an active user scope
		// exists for persistence (F-LOW-2 guard).
		localStorage.setItem('auth.activeUserId', '1');
		const controller = createTodayController();

		await controller.startSession('empty');
		await controller.addExercise('Bench Press');
		await controller.addExercise('Cable Row');

		const session = get(controller.currentSession);
		const exerciseId = session?.exercises[0]?.id;
		const nextExerciseId = session?.exercises[1]?.id;
		expect(exerciseId).toBeTruthy();
		expect(nextExerciseId).toBeTruthy();
		const inProgress = () =>
			get(controller.currentSession)!
				.exercises.filter((exercise) => exercise.status === 'active')
				.map((exercise) => exercise.id);
		expect(inProgress()).toEqual([exerciseId, nextExerciseId]);

		await controller.markExerciseDone(exerciseId!);

		expect(inProgress()).toEqual([nextExerciseId]);
	});

	it('offers the values of a set logged offline again after a reload', async () => {
		localStorage.clear();
		localStorage.setItem('auth.activeUserId', '1');
		const before = createTodayController();
		await before.startSession('empty');
		await before.addExercise('Bench Press');
		await before.addSet(get(before.currentSession)!.exercises[0]!.id, 5, 70);

		// A reload keeps only what the device stored.
		const after = createTodayController();
		const stop = after.start();
		await waitFor(() => expect(get(after.currentSession)).toBeTruthy());
		stop();

		render(SessionExercise, { exercise: get(after.currentSession)!.exercises[0]! });
		expect(screen.getByRole('button', { name: 'Edit Reps' })).toHaveTextContent('5');
		expect(screen.getByRole('button', { name: 'Edit Weight' })).toHaveTextContent('70');
	});
});

it('keeps the acknowledged name through a failed set upload and another edit', async () => {
	localStorage.clear();
	localStorage.setItem('auth.activeUserId', '98');
	const { createWorkout, replaceSets } = await import('$lib/api');
	const c = createTodayController();
	await c.startSession('empty');
	await c.addExercise('Plank');
	vi.mocked(createWorkout).mockResolvedValueOnce({ id: 456 });
	vi.mocked(createExercise).mockResolvedValueOnce({ id: 123, exercise_type: 'Front plank' });
	vi.mocked(replaceSets).mockRejectedValueOnce(new TypeError('Failed to fetch'));
	await c.syncPendingSessions();
	expect(get(c.currentSession)?.exercises[0]?.name).toBe('Front plank');
	await c.addExercise('Row');
	const record = await loadOfflineSession(sessionKeyForId(get(c.currentSession)!.id));
	expect(record?.session.exercises[0]?.name).toBe('Front plank');
});
