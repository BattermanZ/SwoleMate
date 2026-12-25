import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { endExercise, getWorkout, getWorkouts } from '$lib/api';
import TodayPage from '../routes/+page.svelte';

vi.mock('$lib/api', () => ({
	endExercise: vi.fn(),
	getExerciseStanding: vi.fn(async () => {
		throw new Error('not asked here');
	}),
	getExerciseTypes: vi.fn(async () => []),
	getLastExerciseData: vi.fn(async () => null),
	getWorkout: vi.fn(),
	getWorkouts: vi.fn(),
	getWorkoutTemplates: vi.fn(async () => [])
}));

const START = '2026-12-24T09:18:00.000Z';
const workout = {
	id: 9,
	date: START,
	start_time: START,
	end_time: START,
	notes: '',
	running: true,
	counts: false,
	duration_minutes: null
};
const row = {
	exercise: {
		id: 91,
		workout_id: 9,
		exercise_type: 'Seated row',
		start_time: START,
		end_time: START,
		notes: '',
		per_side_weight: false,
		split_weight: false,
		settings: []
	},
	sets: [{ id: 1, exercise_id: 91, reps: 12, weight: 30, notes: undefined }]
};

describe('marking an exercise done', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('brings the top of the page back, where what comes next stands', async () => {
		localStorage.setItem('auth.activeUserId', '1');
		vi.mocked(getWorkouts).mockResolvedValue([workout]);
		vi.mocked(getWorkout).mockResolvedValue({ workout, exercises: [row] });
		vi.mocked(endExercise).mockResolvedValue(undefined as never);
		const scrollTo = vi.fn();
		vi.stubGlobal('scrollTo', scrollTo);

		render(TodayPage);
		await fireEvent.click(await screen.findByRole('button', { name: '✓ Mark done' }));

		await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' }));
		// The exercise is a short card among the done ones by then.
		expect(screen.getByText('Done this session')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: '✓ Mark done' })).toBeNull();
	}, 15_000);
});
