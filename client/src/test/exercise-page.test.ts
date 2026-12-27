import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExercisePage, ExercisePageSession, StandingMeasures, StandingSet } from '$lib/types';

// The page of one exercise, drawn from an answer of the server.

const api = vi.hoisted(() => ({
	getExercisePage: vi.fn(),
	exerciseDirectory: vi.fn(async () => [
		{ name: 'Leg press', tracking: [], sessions: 8, plans: 2 },
		{
			name: 'Leg-press',
			tracking: [{ weight: false, reps: false, time: true }],
			sessions: 4,
			plans: 1
		}
	]),
	getExerciseList: vi.fn(async () => ({ exercises: [] }))
}));
const device = vi.hoisted(() => ({ listOfflineSessions: vi.fn(async () => [] as unknown[]) }));
const invalidateAll = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('$lib/api', async (original) => ({
	...(await original<typeof import('$lib/api')>()),
	...api
}));
vi.mock('$lib/offline/todaySessions', async (original) => ({
	...(await original<typeof import('$lib/offline/todaySessions')>()),
	...device
}));
const navigating = vi.hoisted(() => ({ to: null as unknown }));
vi.mock('$app/navigation', () => ({ invalidateAll }));
vi.mock('$app/state', () => ({ navigating }));

import { ApiError } from '$lib/api';
import { exerciseAddress } from '$lib/exercises/address';
import Page from '../routes/exercise/+page.svelte';
import { load } from '../routes/exercise/+page';

const WEIGHT: StandingMeasures = { weight: true, reps: true, time: false };
const REPS: StandingMeasures = { weight: false, reps: true, time: false };
const HOLD: StandingMeasures = { weight: false, reps: false, time: true };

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

/** Sessions on their best set alone, oldest first here and newest first in the answer. */
function history(bests: StandingSet[]): ExercisePageSession[] {
	return bests
		.map((best, i) => ({
			workout_id: 100 + i,
			// Noon, so the day is the same in every time zone the tests run in.
			start_time: new Date(Date.UTC(2026, 9, 1 + 4 * i, 12)).toISOString(),
			best: {
				...best,
				total_weight:
					(best.weight_left ?? best.weight) +
					(best.weight_right ?? (best.per_side_weight ? best.weight : 0))
			},
			turns: [{ notes: null, sets: [best, best] }]
		}))
		.reverse();
}

function page(bests: StandingSet[], over: Partial<ExercisePage> = {}): ExercisePage {
	const sessions = history(bests);
	const last = bests[bests.length - 1] ?? null;
	return {
		name: 'Leg press',
		plans: 1,
		since: sessions[sessions.length - 1]?.start_time ?? null,
		sessions: bests.length,
		compared: bests.length,
		tracked: WEIGHT,
		best: last,
		latest: last,
		streak: 1,
		trend: { direction: 'new', before: null },
		one_rep_max_kg: null,
		history: sessions,
		...over
	};
}

const show = (exercise: ExercisePage) =>
	render(Page, { data: { asked: exercise.name, exercise, state: 'found' } });

const tile = (label: string) =>
	screen.getByText(label, { selector: '.k' }).closest('.tile') as HTMLElement;
const chart = () => screen.getByRole('img', { name: 'Best set per session' });
const chartTexts = () => [...chart().querySelectorAll('text')].map((t) => t.textContent);

const rising = [60, 65, 70, 70, 75, 75, 80, 85].map((weight) => lift(weight, 10));

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-12-24T12:00:00.000Z'));
});
afterEach(() => {
	vi.useRealTimers();
	vi.clearAllMocks();
});

describe('The heading and the tiles', () => {
	it('names the exercise, its sessions, its first day and its plans', () => {
		show(page(rising, { plans: 2 }));

		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Leg press');
		expect(screen.getByText('8 sessions since Thu 1 Oct · in 2 plans')).toBeInTheDocument();
	});

	it('writes one session and one plan in the singular, and the year of an older day', () => {
		const exercise = page([lift(12, 10)], { plans: 1 });
		show({ ...exercise, since: '2025-11-03T12:00:00Z' });

		expect(screen.getByText('1 session since Mon 3 Nov 2025 · in 1 plan')).toBeInTheDocument();
	});

	it('shows the best set ever, the trend and the row of sessions', () => {
		show(
			page(rising, {
				best: lift(90, 6),
				trend: { direction: 'up', before: lift(75, 10) },
				streak: 2
			})
		);

		expect(tile('Best set')).toHaveTextContent('90 kg × 6');
		expect(tile('Trend')).toHaveTextContent('↑ Up');
		expect(tile('Trend')).toHaveTextContent('up from 75 kg × 10');
		expect(tile('In a row')).toHaveTextContent('2');
		expect(tile('In a row')).toHaveTextContent('at 85 kg × 10');
	});

	it.each([
		['holding', lift(30, 12), '→ Holding', 'same as before'],
		['down', lift(40, 10), '↓ Down', 'down from 40 kg × 10']
	] as const)('words a trend that is %s', (direction, before, label, words) => {
		show(page(rising, { trend: { direction, before } }));

		expect(tile('Trend')).toHaveTextContent(label);
		expect(tile('Trend')).toHaveTextContent(words);
	});

	it('counts the sessions when it is too new to tell', () => {
		show(page(rising.slice(0, 3)));

		expect(tile('Trend')).toHaveTextContent('3 sessions');
		expect(tile('Trend')).toHaveTextContent('too new to tell');
	});
});

describe('The chart', () => {
	it('draws the best set of the last 12 sessions with the reps beside each point', () => {
		const bests = Array.from({ length: 14 }, (_, i) => lift(50 + 2.5 * i, i + 1));
		show(page(bests));

		expect(chart().querySelectorAll('circle')).toHaveLength(12);
		const texts = chartTexts();
		expect(texts).toContain('82,5 kg');
		expect(texts).toContain('55 kg');
		expect(texts.filter((text) => text?.startsWith('×'))).toEqual(
			Array.from({ length: 12 }, (_, i) => `×${i + 3}`)
		);
		expect(screen.getByText('last 12 sessions')).toBeInTheDocument();
		expect(
			screen.getByText(
				'The line is the heaviest set of each session. The small number is its reps.'
			)
		).toBeInTheDocument();
	});

	it('draws reps, and a hold, with nothing beside the points', () => {
		const { unmount } = show(page([set({ reps: 10 }), set({ reps: 14 })], { tracked: REPS }));
		expect(chartTexts().slice(0, 2)).toEqual(['14', '10']);
		expect(chartTexts().some((text) => text?.startsWith('×'))).toBe(false);
		expect(screen.queryByText(/The line is the heaviest/)).toBeNull();
		unmount();

		show(page([set({ duration_seconds: 45 }), set({ duration_seconds: 75 })], { tracked: HOLD }));
		expect(chartTexts().slice(0, 2)).toEqual(['1:15', '0:45']);
	});

	it('draws the reps of an exercise that tracks weight and never had any', () => {
		show(page([lift(0, 10), lift(0, 14)]));

		expect(chartTexts().slice(0, 2)).toEqual(['14', '10']);
		expect(screen.queryByText(/The line is the heaviest/)).toBeNull();
		expect(tile('Best set')).toHaveTextContent('14 reps');
	});

	it('writes one value for a flat line', () => {
		show(page([lift(30, 12), lift(30, 12)]));

		expect(chartTexts().filter((text) => text?.endsWith('kg'))).toEqual(['30 kg']);
	});

	it('draws two weights the server calls equal as one, however they add up', () => {
		const sides = (left: number, right: number) =>
			set({
				reps: 10,
				weight: left,
				weight_left: left,
				weight_right: right,
				per_side_weight: true,
				split_weight: true
			});
		show(page([sides(1.1, 2.2), sides(1.65, 1.65)]));

		expect(chartTexts().filter((text) => text?.endsWith('kg'))).toEqual(['3,3 kg']);
		const heights = [...chart().querySelectorAll('circle')].map((c) => c.getAttribute('cy'));
		expect(new Set(heights).size).toBe(1);
	});

	it('explains the time beside the reps of an exercise without weight', () => {
		const held = (reps: number, seconds: number) => set({ reps, duration_seconds: seconds });
		show(
			page([held(10, 45), held(12, 60)], {
				tracked: { weight: false, reps: true, time: true }
			})
		);

		expect(chartTexts()).toContain('1:00');
		expect(
			screen.getByText('The line is the reps of each session. The small number is the time.')
		).toBeInTheDocument();
	});

	it('does not say "one session so far" when only one can be compared', () => {
		const exercise = page([lift(5, 8), lift(5, 9), lift(5, 10)]);
		exercise.history[1].best = null;
		exercise.history[2].best = null;
		show({ ...exercise, compared: 1 });

		expect(screen.queryByText(/One session so far/)).toBeNull();
		expect(
			screen.getByText('One session to compare so far. The line starts with the second.')
		).toBeInTheDocument();
		expect(tile('Trend')).toHaveTextContent('1 of 3 sessions');
	});

	it('says that a weight per side counts double', () => {
		const side = (weight: number) => set({ weight, reps: 10, per_side_weight: true });
		show(page([side(10), side(12.5)]));

		expect(chartTexts()).toContain('25 kg');
		expect(screen.getByText(/Both sides are added up/)).toBeInTheDocument();
		expect(tile('Best set')).toHaveTextContent('12,5 kg/side × 10');
	});

	it('says in words that one session makes no line', () => {
		show(page([lift(12, 10)]));

		expect(
			screen.getByText('One session so far. The line starts with the second.')
		).toBeInTheDocument();
		expect(screen.getByText(/The line is the heaviest set of each session/)).toBeInTheDocument();
		expect(screen.queryByRole('img', { name: 'Best set per session' })).toBeNull();
	});

	it('shows the one-rep max only when the server gives one', () => {
		const { unmount } = show(page(rising, { one_rep_max_kg: 113 }));
		expect(screen.getByText(/Estimated one-rep max/)).toHaveTextContent(
			'Estimated one-rep max: 113 kg, from your best set.'
		);
		unmount();

		show(page(rising));
		expect(screen.queryByText(/one-rep max/)).toBeNull();
	});

	it('leaves out a session that tracked something else, and says so', () => {
		const exercise = page([lift(5, 8), lift(5, 9), lift(5, 10)]);
		exercise.history[2].best = null;
		show({ ...exercise, compared: 2 });

		expect(chart().querySelectorAll('circle')).toHaveLength(2);
		expect(
			screen.getByText('1 session tracked something else and is not in the figures above.')
		).toBeInTheDocument();
		expect(screen.getAllByRole('listitem')).toHaveLength(3);
	});
});

describe('Every session', () => {
	it('lists six, newest first, and shows the older ones six at a time', async () => {
		show(page(Array.from({ length: 14 }, () => lift(30, 12))));
		const days = () =>
			screen.getAllByRole('listitem').map((row) => within(row).getByRole('link').textContent);

		expect(days()).toHaveLength(6);
		expect(days()[0]).toBe('Sun 22 Nov');
		await fireEvent.click(screen.getByRole('button', { name: 'Show 6 older' }));
		expect(days()).toHaveLength(12);
		await fireEvent.click(screen.getByRole('button', { name: 'Show 2 older' }));
		expect(days()).toHaveLength(14);
		expect(days()[13]).toBe('Thu 1 Oct');
		expect(screen.queryByRole('button', { name: /older/ })).toBeNull();
	});

	it('opens the session in History from its date, and shows its sets and notes', () => {
		const exercise = page([lift(30, 12)]);
		exercise.history[0].turns = [
			{ notes: 'Elbows close.', sets: [lift(30, 12), lift(30, 12)] },
			{ notes: 'Again.', sets: [set({ weight: 10, reps: 8, per_side_weight: true })] }
		];
		show(exercise);

		const row = within(screen.getByRole('listitem'));
		expect(row.getByRole('link')).toHaveAttribute('href', '/workouts/100');
		expect(row.getByText('30kg')).toBeInTheDocument();
		expect(row.getByText('10kg/side')).toBeInTheDocument();
		expect(row.getByText('Elbows close.')).toBeInTheDocument();
		expect(row.getByText('Again.')).toBeInTheDocument();
	});

	it('writes sets of reps alone in words', () => {
		const exercise = page([set({ reps: 14 })], { tracked: REPS });
		exercise.history[0].turns = [
			{ notes: null, sets: [set({ reps: 14 }), set({ reps: 14 }), set({ reps: 1 })] }
		];
		show(exercise);

		const row = within(screen.getByRole('listitem'));
		expect(row.getByText('2×')).toBeInTheDocument();
		expect(row.getByText('14 reps')).toBeInTheDocument();
		expect(row.getByText('1 rep')).toBeInTheDocument();
	});

	it('writes a best set of one rep in the singular', () => {
		show(page([set({ reps: 1 })], { tracked: REPS }));
		expect(tile('Best set').querySelector('.v')).toHaveTextContent(/^1 rep$/);
	});
});

describe('A page with nothing to show', () => {
	it('says an exercise has no finished session yet', () => {
		show(page([], { tracked: null, plans: 0 }));

		expect(screen.getByText('No finished session yet · in 0 plans')).toBeInTheDocument();
		expect(screen.queryByText('Best set', { selector: '.k' })).toBeNull();
	});

	it('says a name is no exercise, with a way back', () => {
		render(Page, { data: { asked: 'Leg pres', exercise: null, state: 'unknown' } });

		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('No such exercise.');
		expect(screen.getByText(/“Leg pres”/)).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Back to Progress' })).toHaveAttribute(
			'href',
			'/progress'
		);
	});

	it('says a session with the exercise is still on the device', () => {
		render(Page, {
			data: { asked: 'leg press', exercise: null, state: 'on-device', name: 'Leg press' }
		});

		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Leg press');
		expect(screen.getByText('Not sent to the server yet')).toBeInTheDocument();
	});

	it('asks again by itself about a failure from before the tap', async () => {
		// SvelteKit loads a page when the pointer rests on its link, and hands a
		// failure from then to the tap that comes later.
		const old = Date.now() - 10_000;
		const { rerender } = render(Page, {
			data: { asked: 'Leg press', exercise: null, state: 'failed', failedAt: old }
		});
		expect(screen.queryByRole('alert')).toBeNull();
		expect(invalidateAll).not.toHaveBeenCalled();

		// Nothing but the page itself starts this: opened by its address, it can
		// come long after SvelteKit has finished.
		await waitFor(() => expect(invalidateAll).toHaveBeenCalledOnce());
		await rerender({
			data: { asked: 'Leg press', exercise: null, state: 'failed', failedAt: Date.now() }
		});
		expect(await screen.findByRole('alert')).toHaveTextContent('This page could not be loaded.');
		expect(invalidateAll).toHaveBeenCalledOnce();
	});

	it('does not ask while the person is on the way to another page', async () => {
		navigating.to = { url: new URL('http://localhost/workouts') };
		render(Page, {
			data: {
				asked: 'Leg press',
				exercise: null,
				state: 'failed',
				failedAt: Date.now() - 10_000
			}
		});
		await new Promise((later) => setTimeout(later, 100));
		navigating.to = null;
		// Asking would take the place of the page they tapped.
		expect(invalidateAll).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
	});

	it('shows a failure of just now at once, and tries again when asked to', async () => {
		const { rerender } = render(Page, {
			data: { asked: 'Leg press', exercise: null, state: 'failed', failedAt: Date.now() }
		});
		await new Promise((later) => setTimeout(later, 100));
		expect(screen.getByRole('alert')).toHaveTextContent('This page could not be loaded.');
		expect(invalidateAll).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(invalidateAll).toHaveBeenCalledOnce();
		await rerender({ data: { asked: 'Leg press', exercise: page(rising), state: 'found' } });
		expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Leg press');
	});
});

describe('The address', () => {
	const open = (address: string) =>
		load({ url: new URL(address, 'http://localhost'), fetch } as never);

	it.each(['Leg press', 'Pull/push 70%80', 'Row & curl + press?', '.', 'Élévation #2'])(
		'brings the name %s back whole',
		async (name) => {
			api.getExercisePage.mockResolvedValue(page([lift(30, 12)]));
			await open(exerciseAddress(name));
			expect(api.getExercisePage).toHaveBeenCalledWith(name, expect.anything());
		}
	);

	it('tells an unknown name from a page that did not load', async () => {
		api.getExercisePage.mockRejectedValueOnce(new ApiError(404, 'No such exercise'));
		expect(await open('/exercise?name=Nope')).toMatchObject({ exercise: null, state: 'unknown' });

		// Returned and not thrown: after a release SvelteKit can answer a thrown
		// failure by loading the whole app again, without end.
		api.getExercisePage.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		expect(await open('/exercise?name=Nope')).toMatchObject({ exercise: null, state: 'failed' });
	});

	it('knows an exercise the server has not heard of yet from the session on the device', async () => {
		const held = (name: string, over = {}) => ({ session: { exercises: [{ name }] }, ...over });
		device.listOfflineSessions.mockResolvedValue([
			held('Brand new', { status: 'pending_sync' }),
			held('Given up', { status: 'pending_sync', cancel_workout: true })
		]);
		api.getExercisePage.mockRejectedValue(new ApiError(404, 'No such exercise'));

		expect(await open('/exercise?name=brand%20NEW')).toMatchObject({
			state: 'on-device',
			name: 'Brand new'
		});
		expect(await open('/exercise?name=Other')).toMatchObject({ state: 'unknown' });
		expect(await open('/exercise?name=Given%20up')).toMatchObject({ state: 'unknown' });

		device.listOfflineSessions.mockRejectedValue(new Error('no storage'));
		expect(await open('/exercise?name=Brand%20new')).toMatchObject({ state: 'unknown' });
	});

	it('asks the server nothing when the address holds no name', async () => {
		expect(await open('/exercise')).toMatchObject({ exercise: null, state: 'unknown' });
		expect(api.getExercisePage).not.toHaveBeenCalled();
	});
});

it('offers a separate confirmation for a name in use but allows changing capitals', async () => {
	show(page(rising));
	await fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
	const input = await screen.findByLabelText('New name');
	await fireEvent.input(input, { target: { value: 'LEG PRESS' } });
	expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Rename' })).toBeEnabled();
	await fireEvent.input(input, { target: { value: 'Leg-press' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Merge into Leg-press' }));
	await waitFor(() =>
		expect(screen.getByRole('dialog')).toHaveTextContent(
			'8 sessions of Leg press join the 4 of Leg-press'
		)
	);
	expect(screen.getByRole('dialog')).toHaveTextContent('This cannot be undone.');
});

it('preselects a similar name and warns about another tracking setting even without finished sets', async () => {
	show(page(rising));
	await screen.findByText(/Same as Leg-press/);
	await fireEvent.click(screen.getByRole('button', { name: 'Merge into another' }));
	expect(screen.getByRole('combobox')).toHaveValue('Leg-press');
	expect(screen.getByRole('dialog')).toHaveTextContent('These two are tracked differently');
});
