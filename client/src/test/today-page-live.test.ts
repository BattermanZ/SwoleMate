import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	cancelWorkout,
	createSet,
	endWorkout,
	getExerciseStanding,
	getWorkout,
	getWorkouts
} from '$lib/api';
import type { Exercise, SessionPlan, Set, Workout } from '$lib/types';
import { restTimer } from '$lib/rest/restTimer.svelte';
import TodayPage from '../routes/+page.svelte';

vi.mock('$lib/api', () => ({
	cancelExercise: vi.fn(),
	cancelWorkout: vi.fn(),
	createExercise: vi.fn(),
	createSet: vi.fn(),
	createWorkout: vi.fn(),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	getExerciseStanding: vi.fn(),
	getExerciseTypes: vi.fn(async () => []),
	getLastExerciseData: vi.fn(async () => null),
	getWorkout: vi.fn(),
	getWorkouts: vi.fn(),
	getWorkoutTemplates: vi.fn(async () => []),
	replaceSets: vi.fn()
}));

const START = '2026-12-24T09:18:00.000Z';

const fullBody: SessionPlan = {
	id: 3,
	name: 'Full body A',
	exercises: ['Leg press', 'Seated row', 'Hip abduction', 'Plank'].map((name, position) => ({
		position,
		exercise_type: name,
		notes: null,
		per_side_weight: false,
		split_weight: false,
		settings: []
	}))
};

function exercise(id: number, name: string, done: boolean | string, sets: Array<[number, number]>) {
	const item: Exercise = {
		id,
		workout_id: 9,
		exercise_type: name,
		start_time: START,
		// `done` may give the moment the exercise was marked done.
		end_time: typeof done === 'string' ? done : done ? '2026-12-24T09:30:00.000Z' : START,
		notes: '',
		per_side_weight: false,
		split_weight: false,
		settings: []
	};
	const logged: Set[] = sets.map(([reps, weight], index) => ({
		id: id * 100 + index,
		exercise_id: id,
		reps,
		weight,
		notes: undefined
	}));
	return { exercise: item, sets: logged };
}

/** The server holds one running session, with these exercises. */
function running(exercises: ReturnType<typeof exercise>[], plan?: SessionPlan) {
	const workout: Workout = {
		id: 9,
		date: START,
		start_time: START,
		end_time: START,
		notes: '',
		running: true,
		counts: false,
		duration_minutes: null
	};
	vi.mocked(getWorkouts).mockResolvedValue([workout]);
	vi.mocked(getWorkout).mockResolvedValue({ workout, exercises, ...(plan ? { plan } : {}) });
}

const counts = () => screen.getByTestId('session-counts').textContent?.replace(/\s+/g, ' ').trim();

const strip = () => within(screen.getByRole('region', { name: 'Session' }));

describe('the live session', () => {
	// A set logged by one test starts a rest, which outlives the page.
	afterEach(() => restTimer.end());

	beforeEach(() => {
		vi.clearAllMocks();
		localStorage.setItem('auth.activeUserId', '1');
		vi.mocked(getExerciseStanding).mockResolvedValue({
			sessions: 0,
			compared: 0,
			streak: 0,
			tracked: null,
			best: null,
			previous: null,
			change: null,
			to_beat: null
		});
	});

	it('keeps the session in one strip: clock, how far it is, the plan and "End session"', async () => {
		running(
			[
				exercise(90, 'Leg press', true, [
					[10, 85],
					[10, 85]
				]),
				exercise(91, 'Seated row', false, [[12, 30]])
			],
			fullBody
		);

		render(TodayPage);

		await waitFor(() => expect(counts()).toBe('1 of 4 exercises · 3 sets'));
		expect(strip().getByText('Full body A')).toBeInTheDocument();
		expect(strip().getByTestId('session-clock')).toHaveTextContent(/^\d+:\d\d(:\d\d)?$/);
		expect(strip().getByRole('button', { name: 'End session' })).toBeInTheDocument();
	}, 15_000);

	it('shows the exercise in progress first, then the rest of the plan and what is done', async () => {
		running(
			[exercise(90, 'Leg press', true, [[10, 85]]), exercise(91, 'Seated row', false, [])],
			fullBody
		);

		const { container } = render(TodayPage);
		await screen.findByRole('button', { name: '▶ Log set 1' });

		const parts = ['strip', 'live', 'plan-next', 'composer', 'done-card', 'session-note'];
		const order = Array.from(
			container.querySelectorAll(
				'.strip, .ex.live, .plan-next, .composer, .done-card, .session-note'
			)
		).map((el) => parts.find((part) => el.classList.contains(part)));
		expect(order).toEqual(parts);

		const plan = within(screen.getByRole('region', { name: 'Plan' }));
		expect(plan.getByText('Rest of Full body A')).toBeInTheDocument();
		expect(plan.getByText('2 left')).toBeInTheDocument();
		expect(plan.getByRole('button', { name: 'Next · Hip abduction' })).toBeInTheDocument();
		expect(plan.getByRole('button', { name: '+ Plank' })).toBeInTheDocument();
		expect(screen.getByText('Done this session')).toBeInTheDocument();
	}, 15_000);

	it('lists the finished exercises with the one finished last on top', async () => {
		running([
			exercise(90, 'Leg press', '2026-12-24T09:50:00.000Z', [[10, 85]]),
			exercise(91, 'Seated row', '2026-12-24T09:40:00.000Z', [[12, 30]]),
			exercise(92, 'Plank', '2026-12-24T09:45:00.000Z', [[1, 0]])
		]);

		const { container } = render(TodayPage);
		await screen.findByText('Done this session');

		const names = Array.from(container.querySelectorAll('.done-card h3')).map((el) =>
			el.textContent?.replace('Done', '').trim()
		);
		expect(names).toEqual(['Leg press', 'Plank', 'Seated row']);
	}, 15_000);

	it('puts the next exercise of the plan first when none is open', async () => {
		running([exercise(90, 'Leg press', true, [[10, 85]])], fullBody);

		const { container } = render(TodayPage);

		const plan = within(await screen.findByRole('region', { name: 'Plan' }));
		expect(plan.getByText('Next in Full body A')).toBeInTheDocument();
		expect(plan.getByRole('button', { name: 'Next · Seated row' })).toBeInTheDocument();
		const order = Array.from(container.querySelectorAll('.strip, .plan-next, .composer')).map(
			(el) => el.className.split(' ')[0]
		);
		expect(order).toEqual(['strip', 'plan-next', 'composer']);
	}, 15_000);

	it('names no plan for a session started without one', async () => {
		running([exercise(91, 'Seated row', false, [])]);

		render(TodayPage);

		await waitFor(() => expect(counts()).toBe('0 of 1 exercise · 0 sets'));
		expect(screen.queryByRole('region', { name: 'Plan' })).toBeNull();
	}, 15_000);

	it('asks the server where the open exercise stands, and shows the line', async () => {
		running([exercise(91, 'Seated row', false, [])], fullBody);

		render(TodayPage);

		expect(await screen.findByTestId('standing-line')).toHaveTextContent(
			'First time. Nothing to compare with yet.'
		);
		expect(getExerciseStanding).toHaveBeenCalledWith('Seated row', {
			excludeWorkoutId: 9,
			tracks: 'reps,weight'
		});
	}, 15_000);

	it('counts a set logged with no connection at once', async () => {
		running([exercise(91, 'Seated row', false, [[12, 30]])], fullBody);
		vi.mocked(createSet).mockRejectedValue(new TypeError('Failed to fetch'));

		render(TodayPage);
		await waitFor(() => expect(counts()).toBe('0 of 4 exercises · 1 set'));
		await fireEvent.click(screen.getByRole('button', { name: '▶ Log set 2' }));
		// The strip is the countdown of the rest until it is skipped.
		await fireEvent.click(screen.getByRole('button', { name: 'Skip' }));

		await waitFor(() => expect(counts()).toBe('0 of 4 exercises · 2 sets'));
		expect(await screen.findByRole('button', { name: '▶ Log set 3' })).toBeInTheDocument();
		expect(screen.getByText('2 sets done')).toBeInTheDocument();
	}, 15_000);

	it('ends the session from the strip, through the same dialog as before', async () => {
		running([exercise(91, 'Seated row', false, [[12, 30]])], fullBody);
		vi.mocked(endWorkout).mockResolvedValue(undefined as never);

		render(TodayPage);
		await screen.findByRole('region', { name: 'Session' });
		await fireEvent.click(strip().getByRole('button', { name: 'End session' }));

		const dialog = within(await screen.findByRole('dialog'));
		await fireEvent.click(dialog.getByRole('radio', { name: 'Good' }));
		await fireEvent.click(dialog.getByRole('button', { name: '▶ Submit & end' }));

		await waitFor(() => expect(endWorkout).toHaveBeenCalledTimes(1));
		expect(vi.mocked(endWorkout).mock.calls[0]?.[0]).toBe(9);
	}, 15_000);

	it('cancels a session with nothing logged', async () => {
		running([]);
		vi.mocked(cancelWorkout).mockResolvedValue(undefined as never);

		render(TodayPage);
		await waitFor(() => expect(counts()).toBe('0 of 0 exercises · 0 sets'));
		vi.mocked(getWorkouts).mockResolvedValue([]);
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel session' }));

		await waitFor(() => expect(cancelWorkout).toHaveBeenCalledWith(9));
		expect(await screen.findByRole('button', { name: '▶ Start session' })).toBeInTheDocument();
	}, 15_000);
});
