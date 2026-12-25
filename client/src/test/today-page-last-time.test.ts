import { render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLastExerciseData, getWorkout, getWorkouts } from '$lib/api';
import { kvSet } from '$lib/offline/storage';
import { getRecentSessionsStorageKey } from '$lib/today/controller/offline';
import { toUiSession } from '$lib/today/backend';
import TodayPage from '../routes/+page.svelte';

vi.mock('$lib/api', () => ({
	cancelExercise: vi.fn(),
	cancelWorkout: vi.fn(),
	createExercise: vi.fn(),
	createSet: vi.fn(),
	createWorkout: vi.fn(),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	getExerciseTypes: vi.fn(async () => []),
	getLastExerciseData: vi.fn(async () => null),
	getExerciseStanding: vi.fn(async () => {
		throw new Error('not asked here');
	}),
	getWorkout: vi.fn(),
	getWorkouts: vi.fn(),
	getWorkoutTemplates: vi.fn(async () => []),
	replaceSets: vi.fn()
}));

/** A workout holding one exercise. Without an end it is the running one. */
function workout(
	id: number,
	day: string,
	set?: { reps: number; weight: number },
	name = 'Bench Press'
) {
	const start = `${day}T10:00:00.000Z`;
	const end = set ? `${day}T11:00:00.000Z` : start;
	return {
		workout: {
			id,
			date: start,
			start_time: start,
			end_time: end,
			notes: '',
			running: !set,
			counts: !!set,
			duration_minutes: set ? 60 : null
		},
		exercises: [
			{
				exercise: {
					id: id * 10,
					workout_id: id,
					exercise_type: name,
					start_time: start,
					end_time: end,
					notes: '',
					per_side_weight: false,
					split_weight: false,
					settings: []
				},
				sets: set ? [{ id: id * 100, exercise_id: id * 10, notes: undefined, ...set }] : []
			}
		]
	};
}

type Workout = ReturnType<typeof workout>;

const kept = workout(1, '2026-01-02', { reps: 8, weight: 50 });
const running = workout(9, '2026-01-16');

/** The server's workouts, newest first. The finished ones wait until `release`. */
function serve(finished: Workout[]) {
	let release = () => {};
	const released = new Promise<void>((resolve) => (release = resolve));
	const known = [running, ...finished];
	vi.mocked(getWorkouts).mockResolvedValue(known.map((w) => w.workout));
	vi.mocked(getWorkout).mockImplementation(async (id) => {
		if (id !== running.workout.id) await released;
		return known.find((w) => w.workout.id === id)!;
	});
	return release;
}

const showsWeight = (weight: string) =>
	waitFor(
		() => expect(screen.getByRole('button', { name: 'Edit Weight' })).toHaveTextContent(weight),
		{ timeout: 4000 }
	);

describe('the Today page, opened on a device that was away for a while', () => {
	beforeEach(async () => {
		localStorage.setItem('auth.activeUserId', '1');
		await kvSet(getRecentSessionsStorageKey(), [toUiSession(kept.workout, kept.exercises)]);
	});

	it('offers the first set of the newest session once it is in, not of the one it had kept', async () => {
		const release = serve([workout(2, '2026-01-09', { reps: 6, weight: 60 }), kept]);

		render(TodayPage);
		await showsWeight('50');
		release();

		await showsWeight('60');
		expect(screen.getByRole('button', { name: 'Edit Reps' })).toHaveTextContent('6');
	}, 15_000);

	it('asks for last time when the newest sessions do not hold the exercise', async () => {
		const { workout: session, exercises } = workout(3, '2026-01-07', { reps: 5, weight: 70 });
		const older = { session_start: session.start_time, ...exercises[0]! };
		vi.mocked(getLastExerciseData).mockResolvedValue(older);
		const release = serve([
			workout(5, '2026-01-12', { reps: 5, weight: 100 }, 'Squat'),
			workout(4, '2026-01-10', { reps: 5, weight: 100 }, 'Squat')
		]);

		render(TodayPage);
		await showsWeight('50');
		release();

		await showsWeight('70');
	}, 15_000);
});
