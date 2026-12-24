import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { UiSession } from '$lib/today/types';
import { createTodayController } from '$lib/today/controller';
import { createExercise } from '$lib/api';

vi.mock('$lib/api', () => ({
	cancelExercise: vi.fn(),
	cancelWorkout: vi.fn(),
	createExercise: vi.fn(async () => ({ id: 123 })),
	createSet: vi.fn(),
	createWorkout: vi.fn(),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	getExerciseTypes: vi.fn(),
	getWorkout: vi.fn(),
	getWorkouts: vi.fn(),
	replaceSets: vi.fn()
}));

describe('today controller carry-over', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('carries over settings and weight modes when adding exercise', async () => {
		const controller = createTodayController();

		const session: UiSession = {
			id: 99,
			startedAt: '2026-01-02T10:00:00.000Z',
			notes: '',
			exercises: []
		};

		controller.currentSession.set(session);
		controller.recentSessions.set([
			{
				id: 1,
				startedAt: '2025-12-20T10:00:00.000Z',
				endedAt: '2025-12-20T11:00:00.000Z',
				notes: '',
				exercises: [
					{
						id: 10,
						name: 'Bench Press',
						notes: '',
						startedAt: '2025-12-20T10:00:00.000Z',
						endedAt: '2025-12-20T10:30:00.000Z',
						status: 'done',
						perSideWeight: true,
						splitWeight: false,
						sets: [{ id: 20, reps: 8, weight: 30 }],
						settings: [
							{ id: 's1', key: 'Bench', value: 'Flat' },
							{ id: 's2', key: 'Rack height', value: '6' }
						]
					}
				]
			}
		]);

		await controller.addExercise('Bench Press');

		expect(createExercise).toHaveBeenCalledWith(
			99,
			expect.objectContaining({
				exercise_type: 'Bench Press',
				per_side_weight: true,
				split_weight: false,
				settings: expect.arrayContaining([
					{ key: 'Bench', value: 'Flat' },
					{ key: 'Rack height', value: '6' },
					{ key: '_tracking_fields', value: 'reps,weight' }
				])
			})
		);

		const updated = get(controller.currentSession);
		expect(updated?.exercises).toHaveLength(1);
		expect(updated?.exercises[0]?.perSideWeight).toBe(true);
		expect(updated?.exercises[0]?.splitWeight).toBe(false);
		expect(updated?.exercises[0]?.tracksReps).toBe(true);
		expect(updated?.exercises[0]?.tracksTime).toBe(false);
		expect(updated?.exercises[0]?.tracksWeight).toBe(true);
		expect(updated?.exercises[0]?.settings.map((s) => `${s.key}:${s.value}`)).toEqual([
			'Bench:Flat',
			'Rack height:6'
		]);
	});

	it('allows multiple active exercises to stay expanded', () => {
		const controller = createTodayController();

		controller.toggleExercise(10);
		controller.toggleExercise(20);

		expect(get(controller.openExerciseIds)).toEqual([10, 20]);

		controller.toggleExercise(10);

		expect(get(controller.openExerciseIds)).toEqual([20]);
	});

	it('starts a planned template exercise carrying over its template notes', async () => {
		const controller = createTodayController();

		controller.currentSession.set({
			id: 99,
			startedAt: '2026-01-02T10:00:00.000Z',
			notes: '',
			exercises: [],
			plan: {
				id: 5,
				name: 'Push day',
				exercises: [
					{
						position: 0,
						exercise_type: 'Incline Press',
						notes: 'controlled eccentric',
						per_side_weight: false,
						split_weight: false,
						settings: [
							{ key: 'Bench angle', value: '30' },
							{ key: '_tracking_fields', value: 'reps,weight' }
						]
					},
					{ position: 1, exercise_type: 'Dips', settings: [] }
				]
			}
		});
		expect(get(controller.plannedTemplateExercises).map((e) => e.name)).toEqual([
			'Incline Press',
			'Dips'
		]);

		await controller.startPlannedTemplateExercise(0);

		expect(createExercise).toHaveBeenCalledWith(
			99,
			expect.objectContaining({
				exercise_type: 'Incline Press',
				settings: expect.arrayContaining([
					{ key: 'Bench angle', value: '30' },
					{ key: '_tracking_fields', value: 'reps,weight' }
				])
			})
		);
		expect(createExercise).toHaveBeenCalledWith(
			99,
			expect.objectContaining({ notes: 'controlled eccentric' })
		);
		expect(get(controller.currentSession)?.exercises[0]?.name).toBe('Incline Press');
		expect(get(controller.currentSession)?.exercises[0]?.notes).toBe('controlled eccentric');
		// It is in the session now, so only the other one is left.
		expect(get(controller.plannedTemplateExercises).map((e) => e.name)).toEqual(['Dips']);
		// The session still holds its whole plan.
		expect(get(controller.currentSession)?.plan?.exercises).toHaveLength(2);
	});
});
