import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	ExerciseList,
	ListedExercise,
	StandingMeasures,
	StandingSet,
	Workout
} from '$lib/types';

// Progress, drawn from two answers of the server. Every row is invented.

const api = vi.hoisted(() => ({ getExerciseList: vi.fn(), getWorkouts: vi.fn() }));
const invalidateAll = vi.hoisted(() => vi.fn(async () => undefined));
const navigating = vi.hoisted(() => ({ to: null as unknown }));
vi.mock('$lib/api', async (original) => ({
	...(await original<typeof import('$lib/api')>()),
	...api
}));
vi.mock('$app/navigation', () => ({ invalidateAll }));
vi.mock('$app/state', () => ({ navigating }));

import Page from '../routes/progress/+page.svelte';
import { load } from '../routes/progress/+page';

const WEIGHT: StandingMeasures = { weight: true, reps: true, time: false };
const HOLD: StandingMeasures = { weight: false, reps: false, time: true };
const NOW = new Date(2026, 5, 10, 12, 0);

function set(over: Partial<StandingSet>): StandingSet {
	return {
		reps: 0,
		weight: 0,
		weight_left: null,
		weight_right: null,
		duration_seconds: null,
		per_side_weight: false,
		split_weight: false,
		...over
	};
}
const lift = (weight: number, reps: number) => set({ weight, reps });

function listed(name: string, over: Partial<ListedExercise>): ListedExercise {
	return {
		name,
		last_done: '2026-06-09T12:00:00Z',
		sessions: 8,
		compared: 8,
		tracked: WEIGHT,
		latest: lift(82.5, 8),
		trend: { direction: 'holding', before: lift(82.5, 8) },
		line: [0, 0, 1, 1],
		...over
	};
}

const EXERCISES: ListedExercise[] = [
	listed('Leg press', { trend: { direction: 'up', before: lift(80, 8) } }),
	listed('Curl & press', { latest: lift(12, 10) }),
	listed('Plank', {
		tracked: HOLD,
		latest: set({ duration_seconds: 45 }),
		trend: { direction: 'down', before: set({ duration_seconds: 60 }) }
	}),
	listed('Goblet squat', {
		sessions: 2,
		compared: 2,
		trend: { direction: 'new', before: null },
		line: [0, 1]
	}),
	listed('Dip', { sessions: 1, compared: 1, trend: { direction: 'new', before: null }, line: [0] })
];
const LIST: ExerciseList = {
	exercises: EXERCISES,
	new_bests: [
		{
			name: 'Leg press',
			start_time: '2026-06-09T12:00:00Z',
			tracked: WEIGHT,
			set: lift(82.5, 8),
			previous: lift(80, 8)
		}
	]
};

function sessions(daysAgo: number[]): Workout[] {
	return daysAgo.map((days, i) => {
		const start = new Date(2026, 5, 10 - days, 8).toISOString();
		return {
			id: i + 1,
			date: start,
			start_time: start,
			end_time: start,
			running: false,
			counts: true,
			duration_minutes: 52,
			exercise_count: 4,
			set_count: 10
		};
	});
}

const show = (list: ExerciseList = LIST, all: Workout[] = sessions([1, 3, 40])) =>
	render(Page, { data: { progress: { sessions: all, list }, answeredAt: NOW.getTime() } });
const rows = () =>
	within(screen.getByRole('region', { name: /Your exercises/ })).getAllByRole('link');
const words = (node: Element) => node.textContent?.replace(/\s+/g, ' ').trim();
const tile = (label: string) =>
	words(screen.getByText(label, { selector: '.tile .k' }).closest('.tile') as HTMLElement);

beforeEach(() => {
	vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	invalidateAll.mockClear();
	navigating.to = null;
});
afterEach(() => {
	vi.useRealTimers();
});

describe('Progress', () => {
	it('lists the exercises in the order given, each with its set, its trend and its page', () => {
		show();
		expect(rows().map(words)).toEqual([
			'Leg press 82,5 kg × 8 · up from 80 kg × 8 ↑ Up',
			'Curl & press 12 kg × 10 · same as before → Holding',
			expect.stringMatching(/^Plank .*45.* · down from .* ↓ Down$/),
			'Goblet squat 82,5 kg × 8 · too new to tell 2 sessions',
			'Dip 82,5 kg × 8 · too new to tell 1 session'
		]);
		expect(rows()[1]).toHaveAttribute('href', '/exercise?name=Curl%20%26%20press');
		expect(screen.getByRole('heading', { name: 'Your exercises · 5' })).toBeInTheDocument();
	});

	it('draws a line that rises with the place of each session, and a dot for one session', () => {
		show();
		const heights = (row: Element) =>
			(row.querySelector('polyline')?.getAttribute('points') ?? '')
				.split(' ')
				.filter(Boolean)
				.map((point) => Number(point.split(',')[1]));
		const [first, second, third, fourth] = heights(rows()[0]);
		expect(first).toBe(second);
		expect(third).toBeLessThan(second);
		expect(third).toBe(fourth);
		expect(rows()[4].querySelector('polyline')).toBeNull();
		expect(rows()[4].querySelector('circle')).not.toBeNull();
	});

	it('opens on the exercises, and Overview is one tap away', async () => {
		show();
		const list = screen.getByRole('region', { name: /Your exercises/ });
		const overview = screen.getByText('Last 30 days').closest('.col');
		expect(list).not.toHaveClass('other');
		expect(overview).toHaveClass('other');
		await fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
		expect(list).toHaveClass('other');
		expect(overview).not.toHaveClass('other');
	});

	it('says how the last 30 days stand against the 30 before', () => {
		show();
		expect(tile('Sessions')).toBe('Sessions 2 +1 against the 30 days before');
		expect(tile('Time')).toBe('Time 104 min +52 min against the 30 days before');
		expect(tile('Sets')).toBe('Sets 20 +10 against the 30 days before');
		expect(tile('Days trained')).toBe('Days trained 2 of 30');
	});

	it('shows the new bests with the set each one beat, and no volume nor one-rep max', () => {
		const { container } = show();
		const best = screen.getByText('New bests').closest('.card')?.querySelector('li');
		expect(words(best as HTMLElement)).toBe('Leg press Tue 9 Jun 82,5 kg × 8, up from 80 kg × 8');
		expect(words(container)).not.toMatch(/volume|rep max|1RM/i);
	});

	it('draws two new bests of one exercise that carry the same start', () => {
		const [best] = LIST.new_bests;
		const { container } = show({ ...LIST, new_bests: [best, { ...best, set: lift(85, 8) }] });
		expect(container.querySelectorAll('.set b')).toHaveLength(EXERCISES.length + 2);
	});

	it('greets an account whose sessions do not count yet with what to do', () => {
		const running = { ...sessions([0])[0], running: true, counts: false, duration_minutes: null };
		show({ exercises: [], new_bests: [] }, [running]);
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Nothing to chart yet.');
		expect(screen.getByRole('link', { name: 'Go to Today' })).toHaveAttribute('href', '/');
		expect(screen.queryByRole('group')).toBeNull();
	});

	it('says why the list is empty when no session holds a set', () => {
		show({ exercises: [], new_bests: [] });
		expect(screen.getByText(/once a session with at least one set of it has ended/)).toBeVisible();
	});
});

describe('loading Progress', () => {
	const open = () => load({ fetch } as unknown as Parameters<typeof load>[0]);

	it('asks for the sessions and the exercises', async () => {
		const all = sessions([1]);
		api.getWorkouts.mockResolvedValueOnce(all);
		api.getExerciseList.mockResolvedValueOnce(LIST);
		expect(await open()).toEqual({
			progress: { sessions: all, list: LIST },
			answeredAt: NOW.getTime()
		});
	});

	it('returns a failure with its time, and the page says so with a way to try again', async () => {
		api.getWorkouts.mockResolvedValueOnce([]);
		api.getExerciseList.mockRejectedValueOnce(new Error('no connection'));
		const data = await open();
		expect(data).toEqual({ progress: null, answeredAt: NOW.getTime() });

		render(Page, { data: data as { progress: null; answeredAt: number } });
		expect(screen.getByRole('alert')).toHaveTextContent('This page could not be loaded.');
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(invalidateAll).toHaveBeenCalledOnce();
	});

	it('asks once more by itself before it shows an old failure', async () => {
		render(Page, { data: { progress: null, answeredAt: NOW.getTime() - 60_000 } });
		expect(screen.queryByRole('alert')).toBeNull();
		expect(screen.getByText('Loading…')).toBeInTheDocument();
		await vi.advanceTimersByTimeAsync(100);
		expect(invalidateAll).toHaveBeenCalledOnce();
	});

	it('asks once more when its figures were loaded a while before the page was opened', async () => {
		// The pointer rested on the link, a session ended, and the click came later.
		const progress = { sessions: sessions([1]), list: LIST };
		render(Page, { data: { progress, answeredAt: NOW.getTime() - 60_000 } });
		expect(rows()).toHaveLength(EXERCISES.length);
		await vi.advanceTimersByTimeAsync(100);
		expect(invalidateAll).toHaveBeenCalledOnce();
	});

	it('does not ask again for fresh figures', async () => {
		show();
		await vi.advanceTimersByTimeAsync(5000);
		expect(invalidateAll).not.toHaveBeenCalled();
	});
});
