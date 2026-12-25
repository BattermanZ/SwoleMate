import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenSession, Workout } from '$lib/types';

// History drawn from answers of the server. Every session is invented.

const api = vi.hoisted(() => ({
	getWorkouts: vi.fn(),
	getWorkout: vi.fn(),
	updateWorkoutTimes: vi.fn(async () => undefined)
}));
const invalidateAll = vi.hoisted(() => vi.fn<() => Promise<void>>(async () => undefined));
const state = vi.hoisted(() => ({
	navigating: { to: null as unknown },
	page: { params: {} as { id?: string } }
}));
vi.mock('$lib/api', async (original) => ({
	...(await original<typeof import('$lib/api')>()),
	...api
}));
vi.mock('$app/navigation', () => ({ invalidateAll, goto: vi.fn() }));
vi.mock('$app/state', () => state);

import { ApiError } from '$lib/api';
import { progressFigures } from '$lib/progress/figures';
import type { HistoryData } from '../routes/workouts/+layout';
import type { SessionPageData } from '../routes/workouts/[id]/+page';
import { load as loadSession } from '../routes/workouts/[id]/+page';
import { load as loadList } from '../routes/workouts/+layout';
import History from './fixtures/HistoryHarness.svelte';

const NOW = new Date(2026, 11, 24, 18, 0);

function listed(id: number, start: Date, over: Partial<Workout> = {}): Workout {
	const minutes = over.duration_minutes === undefined ? 50 : (over.duration_minutes ?? 0);
	return {
		id,
		date: start.toISOString(),
		start_time: start.toISOString(),
		end_time: new Date(start.getTime() + minutes * 60_000).toISOString(),
		running: false,
		counts: true,
		duration_minutes: 50,
		exercise_count: 5,
		set_count: 12,
		plan_name: null,
		exercise_names: [],
		exercise_notes: [],
		...over
	};
}

const SESSIONS = [
	listed(4, new Date(2026, 11, 20, 10, 40), {
		feedback: '😊',
		plan_name: 'Full body A',
		exercise_names: ['Leg press'],
		notes: 'Short on time'
	}),
	listed(3, new Date(2026, 11, 2, 9), { exercise_count: 1, auto_closed_at: '2026-12-02T12:00Z' }),
	listed(2, new Date(2026, 10, 9, 9), {
		counts: false,
		duration_minutes: null,
		exercise_count: 0,
		auto_closed_at: '2026-11-09T12:00Z'
	}),
	listed(1, new Date(2025, 9, 12, 9), { feedback: '😞', duration_minutes: 71 })
];

const opened = (of: Workout, exercises: OpenSession['exercises'] = []): SessionPageData => ({
	id: of.id as number,
	session: { ...of, id: of.id as number, exercises },
	state: 'found'
});

function show(sessions: Workout[] | null = SESSIONS, open?: SessionPageData, ageMs = 0) {
	state.page.params = open ? { id: String(open.id) } : {};
	const history = { sessions, answeredAt: NOW.getTime() - ageMs };
	return render(History, { history, open });
}
const words = (node: Element | null) => node?.textContent?.replace(/\s+/g, ' ').trim();
const rows = () =>
	screen
		.queryAllByRole('link')
		.filter((link) => /^\/workouts\/\d/.test(link.getAttribute('href') ?? ''));
const search = () => screen.getByRole('searchbox', { name: 'Search sessions' });
const filtersButton = () => screen.getByRole('button', { name: /^Filters/ });
const choose = (label: string, value: string) =>
	fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
	vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	vi.clearAllMocks();
	state.navigating.to = null;
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('the list of sessions', () => {
	it('groups them by month, and a row names the plan the session recorded', () => {
		show();
		const headings = screen.getAllByRole('heading', { level: 2 }).map(words);
		expect(headings).toEqual(['December 2026', 'November 2026', 'October 2025']);
		expect(rows().map(words)).toEqual([
			'Sun 20 Dec 😊 50 min · 5 exercises · Full body A Short on time →',
			'Wed 2 Dec Auto-closed 50 min · 1 exercise →',
			'Mon 9 Nov Auto-closed no length · 0 exercises →',
			'Sun 12 Oct 😞 71 min · 5 exercises →'
		]);
	});

	it('gives the figures of Progress in one line, whatever is searched', async () => {
		show();
		const { total, averageMinutes, last30 } = progressFigures(SESSIONS, NOW.getTime());
		const line = `${total} sessions ${last30.sessions} in the last 30 days ${averageMinutes} min on average`;
		expect([total, last30.sessions, averageMinutes]).toEqual([3, 2, 57]);
		const figures = () => words(screen.getByText('in the last 30 days').parentElement);
		expect(figures()).toBe(line);
		await fireEvent.input(search(), { target: { value: 'press' } });
		expect(figures()).toBe(line);
	});

	it('says "1 session" for one', async () => {
		show([listed(1, new Date(2026, 11, 20, 10), { exercise_count: 1 })]);
		expect(words(screen.getByText('in the last 30 days').parentElement)).toBe(
			'1 session 1 in the last 30 days 50 min on average'
		);
		await fireEvent.input(search(), { target: { value: 'dec' } });
		expect(screen.getByText('1 of 1 session')).toBeInTheDocument();
	});

	it('names a running session as one', () => {
		show([
			listed(1, new Date(2026, 11, 24, 17), {
				running: true,
				counts: false,
				duration_minutes: null
			})
		]);
		expect(words(rows()[0])).toBe('Thu 24 Dec still running · 5 exercises →');
	});

	it('gives the year of an earlier year in a list by length, which has no months', async () => {
		show();
		await fireEvent.click(filtersButton());
		await choose('Sort', 'longest');
		expect(screen.queryByRole('heading', { name: /20\d\d/ })).toBeNull();
		expect(words(rows()[0])).toMatch(/^Sun 12 Oct 2025 /);
		expect(words(rows()[1])).toMatch(/^Sun 20 Dec 😊 /);
	});

	it('greets an account with no session', () => {
		show([]);
		expect(screen.getByRole('heading', { name: 'No sessions yet' })).toBeInTheDocument();
		expect(screen.queryByRole('searchbox')).toBeNull();
	});
});

describe('the search and the filters', () => {
	it('stand folded, and open with every filter there was', async () => {
		show();
		expect(screen.queryByLabelText('Date range')).toBeNull();
		await fireEvent.click(filtersButton());
		const options = (label: string) =>
			within(screen.getByLabelText(label)).getAllByRole('option').map(words);
		expect(options('Date range')).toEqual([
			'All time',
			'Last 30 days',
			'Last 90 days',
			'Last year',
			'Custom…'
		]);
		expect(options('How it felt')).toEqual(['Any', 'Good', 'Okay', 'Rough']);
		expect(options('Sort')).toEqual([
			'Newest first',
			'Oldest first',
			'Longest first',
			'Shortest first'
		]);
		expect(screen.queryByLabelText('From')).toBeNull();
		await choose('Date range', 'custom');
		await fireEvent.input(screen.getByLabelText('To'), { target: { value: '2025-12-31' } });
		expect(rows()).toHaveLength(1);
	});

	it('say on the button how many are on, also when folded', async () => {
		show();
		expect(filtersButton()).toHaveTextContent(/^Filters$/);
		await fireEvent.click(filtersButton());
		await choose('How it felt', '😊');
		expect(filtersButton()).toHaveTextContent('Filters · 1');
		await choose('Sort', 'oldest');
		await fireEvent.click(filtersButton());
		expect(filtersButton()).toHaveTextContent('Filters · 2');
		expect(screen.getByText('1 of 4 sessions')).toBeInTheDocument();
	});

	it('clear without the search from the panel', async () => {
		show();
		await fireEvent.input(search(), { target: { value: 'press' } });
		await fireEvent.click(filtersButton());
		await choose('How it felt', '😊');
		await fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
		expect(filtersButton()).toHaveTextContent(/^Filters$/);
		expect(search()).toHaveValue('press');
		expect(rows()).toHaveLength(1);
	});

	it('say what was searched when nothing matches, and clear all of it', async () => {
		show();
		await fireEvent.click(filtersButton());
		await choose('How it felt', '😞');
		await fireEvent.input(search(), { target: { value: 'kettlebell' } });
		expect(
			screen.getByRole('heading', { name: 'Nothing matches “kettlebell”' })
		).toBeInTheDocument();
		expect(
			screen.getByText('The search looks in notes, exercise names, plan names and dates.')
		).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
		expect(rows()).toHaveLength(4);
		expect(search()).toHaveValue('');
		expect(filtersButton()).toHaveTextContent(/^Filters$/);
	});
});

describe('one session', () => {
	const exercise = (id: number, name: string, over = {}): OpenSession['exercises'][number] => ({
		exercise: {
			id,
			workout_id: 4,
			exercise_type: name,
			start_time: new Date(2026, 11, 20, 10, 52).toISOString(),
			end_time: new Date(2026, 11, 20, 11, 4).toISOString(),
			...over
		},
		sets: [
			{ exercise_id: id, reps: 10, weight: 85 },
			{ exercise_id: id, reps: 10, weight: 85 }
		]
	});

	const withSetAt = (logged: OpenSession['exercises'][number], at: Date) => ({
		...logged,
		sets: logged.sets.map((set) => ({ ...set, logged_at: at.toISOString() }))
	});

	it('shows beside the list with its row marked, and each exercise leads to its page', () => {
		show(SESSIONS, opened(SESSIONS[0], [exercise(1, 'Leg press'), exercise(2, 'Curl & press')]));
		expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([
			'page',
			null,
			null,
			null
		]);
		expect(screen.getByRole('heading', { name: 'Sun 20 Dec 😊' })).toBeInTheDocument();
		expect(screen.getByText('10:40 – 11:30 · 50 min · 2 exercises')).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Curl & press' })).toHaveAttribute(
			'href',
			'/exercise?name=Curl%20%26%20press'
		);
		expect(screen.getAllByText('10:52 – 11:04')).toHaveLength(2);
	});

	it('says "1 exercise" for one', () => {
		show(SESSIONS, opened(SESSIONS[0], [exercise(1, 'Leg press')]));
		expect(screen.getByText('10:40 – 11:30 · 50 min · 1 exercise')).toBeInTheDocument();
	});

	it.each([
		['its last set', SESSIONS[1], [exercise(1, 'Leg press')], /ends at the last set you logged\./],
		[
			'its last exercise, with no set',
			SESSIONS[1],
			[{ ...exercise(1, 'Leg press'), sets: [] }],
			/ends at the last exercise you added\./
		],
		[
			'an exercise added after the last set',
			SESSIONS[1],
			[
				withSetAt(exercise(1, 'Leg press'), new Date(2026, 11, 20, 11, 0)),
				{
					...exercise(2, 'Plank', { start_time: new Date(2026, 11, 20, 11, 9).toISOString() }),
					sets: []
				}
			],
			/ends at the last exercise you added\./
		],
		[
			'a set logged after the last exercise was added',
			SESSIONS[1],
			[withSetAt(exercise(1, 'Leg press'), new Date(2026, 11, 20, 11, 0)), exercise(2, 'Plank')],
			/ends at the last set you logged\./
		],
		['its start, with nothing logged', SESSIONS[2], [], /it has no length\./]
	])('says that an auto-closed session ends at %s, and can be edited', (_, of, logged, why) => {
		show(SESSIONS, opened(of, logged));
		const text = screen.getByText(/^You did not end this session/);
		expect(text).toHaveTextContent(why);
		expect(text).toHaveTextContent(/Edit the times if that is wrong\.$/);
	});

	it('leaves the times of a running session to "End session"', () => {
		const running = { running: true, counts: false, duration_minutes: null };
		show(SESSIONS, opened({ ...SESSIONS[0], ...running }));
		expect(screen.getByText('10:40 · still running · 0 exercises')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Edit times' })).toBeNull();
		expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
	});
});

describe('"Edit times"', () => {
	const type = (label: string, value: string) =>
		fireEvent.input(screen.getByLabelText(label), { target: { value } });
	const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save times' }));

	beforeEach(async () => {
		show(SESSIONS, opened(SESSIONS[0]));
		await fireEvent.click(screen.getByRole('button', { name: 'Edit times' }));
	});

	it('sends the start and the end, then asks for everything again', async () => {
		expect(screen.getByLabelText('Start')).toHaveValue('2026-12-20T10:40');
		expect(screen.getByLabelText('End')).toHaveValue('2026-12-20T11:30');
		await type('Start', '2026-12-19T10:00');
		await type('End', '2026-12-19T10:45');
		await save();
		expect(api.updateWorkoutTimes).toHaveBeenCalledExactlyOnceWith(4, {
			start_time: new Date(2026, 11, 19, 10).toISOString(),
			end_time: new Date(2026, 11, 19, 10, 45).toISOString()
		});
		await waitFor(() => expect(invalidateAll).toHaveBeenCalledOnce());
		expect(screen.queryByRole('dialog')).toBeNull();
	});

	it.each([
		['an end before the start', '2026-12-20T10:00', 'The end must be after the start.'],
		['a session longer than a day', '2026-12-21T10:41', 'A session cannot be longer than a day.']
	])('refuses %s, and sends nothing', async (_, end, why) => {
		await type('End', end);
		await save();
		expect(screen.getByRole('alert')).toHaveTextContent(why);
		expect(api.updateWorkoutTimes).not.toHaveBeenCalled();
		// Typing again takes the refusal away.
		await type('End', '2026-12-20T11:00');
		expect(screen.queryByRole('alert')).toBeNull();
	});

	it('keeps what was typed when the server cannot be reached', async () => {
		api.updateWorkoutTimes.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		await type('End', '2026-12-20T11:00');
		await save();
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('The times could not be saved.')
		);
		expect(screen.getByLabelText('End')).toHaveValue('2026-12-20T11:00');
		expect(screen.getByLabelText('End')).toHaveAttribute('aria-invalid', 'false');
		expect(invalidateAll).not.toHaveBeenCalled();
	});

	it('stays open until the server has answered', async () => {
		let answer = () => {};
		api.updateWorkoutTimes.mockReturnValueOnce(
			new Promise((resolve) => (answer = () => resolve(undefined)))
		);
		await save();
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
		await fireEvent.keyDown(window, { key: 'Escape' });
		expect(screen.getByRole('dialog')).toBeInTheDocument();
		answer();
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});
});

describe('answers that came before the click', () => {
	const soon = () => vi.advanceTimersByTimeAsync(100);

	it('asks once more for an old list, and keeps what is open when the new one comes', async () => {
		const open = opened(SESSIONS[1]);
		const { rerender } = show(SESSIONS.slice(1), open, 60_000);
		await fireEvent.click(filtersButton());
		await choose('Date range', '30d');
		await fireEvent.input(search(), { target: { value: 'dec' } });
		expect(rows()).toHaveLength(1);
		// The person has scrolled the open row out of the pane.
		const pane = search().closest('.pane') as HTMLElement;
		const box = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
		vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
			this: Element
		) {
			return this === pane ? box(0, 500) : box(900, 60);
		});
		pane.scrollTop = 40;
		await soon();
		expect(invalidateAll).toHaveBeenCalledOnce();
		await rerender({ history: { sessions: SESSIONS, answeredAt: NOW.getTime() }, open });
		expect(search()).toHaveValue('dec');
		expect(screen.getByLabelText('Date range')).toHaveValue('30d');
		expect(rows()).toHaveLength(2);
		expect(rows()[1]).toHaveAttribute('aria-current', 'page');
		expect(search().closest('.pane')).toBe(pane);
		expect(pane.scrollTop).toBe(40);
		// Changed times give the open row another place, and it is brought into the pane.
		await rerender({
			history: {
				sessions: SESSIONS.map((s) => (s.id === 3 ? { ...s, start_time: NOW.toISOString() } : s)),
				answeredAt: NOW.getTime()
			}
		});
		expect(pane.scrollTop).toBe(40 + 900 - (500 - 60) / 2);
	});

	it('keeps the list and the session that were there when asking again fails', async () => {
		const { rerender } = show(SESSIONS, opened(SESSIONS[0]), 60_000);
		await soon();
		const failedAt = Date.now();
		await rerender({
			history: { sessions: null, answeredAt: failedAt },
			open: { id: 4, session: null, state: 'failed', failedAt }
		});
		expect(rows()).toHaveLength(4);
		expect(screen.getByRole('heading', { name: 'Sun 20 Dec 😊' })).toBeInTheDocument();
		expect(screen.getAllByRole('alert').map(words)).toEqual([
			'Your sessions could not be loaded. Check the connection, then try again.',
			'This session could not be loaded. Check the connection, then try again.'
		]);
		// Another session that fails does not show the one before it.
		await rerender({
			history: { sessions: null, answeredAt: failedAt },
			open: { id: 3, session: null, state: 'failed', failedAt }
		});
		expect(screen.queryByRole('heading', { name: 'Sun 20 Dec 😊' })).toBeNull();
	});

	it('says that it failed when the second answer is a failure too, however late it came', async () => {
		const failed = (failedAt: number): SessionPageData => ({
			id: 99,
			session: null,
			state: 'failed',
			failedAt
		});
		const { rerender } = show(SESSIONS, failed(NOW.getTime() - 60_000));
		// The session fails at once, and the list beside it takes three seconds more.
		invalidateAll.mockImplementationOnce(() => rerender({ open: failed(Date.now() - 3000) }));
		await soon();
		await vi.advanceTimersByTimeAsync(5000);
		expect(invalidateAll).toHaveBeenCalledOnce();
		expect(screen.queryByText('Loading…')).toBeNull();
		expect(screen.getByRole('alert')).toHaveTextContent('This session could not be loaded.');
	});

	it('does not ask again for a fresh list', async () => {
		show();
		await vi.advanceTimersByTimeAsync(5000);
		expect(invalidateAll).not.toHaveBeenCalled();
	});

	it('asks once more for a session that could not be loaded a while before', async () => {
		show(SESSIONS, { id: 99, session: null, state: 'failed', failedAt: NOW.getTime() - 60_000 });
		expect(screen.queryByRole('alert')).toBeNull();
		await soon();
		expect(invalidateAll).toHaveBeenCalledOnce();
	});
});

describe('loading History', () => {
	const list = () => loadList({ fetch, params: {} } as unknown as Parameters<typeof loadList>[0]);
	const one = (id: string) =>
		loadSession({ fetch, params: { id } } as unknown as Parameters<typeof loadSession>[0]);

	it('says that the list could not be loaded, and never that there is none', async () => {
		api.getWorkouts.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		const history = (await list()) as HistoryData;
		expect(history).toEqual({ sessions: null, answeredAt: NOW.getTime() });
		render(History, { history });
		expect(screen.getByRole('alert')).toHaveTextContent('Your sessions could not be loaded.');
		expect(screen.queryByText('No sessions yet')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(invalidateAll).toHaveBeenCalledOnce();
	});

	it('says that a session could not be loaded, with a way to try again', async () => {
		api.getWorkout.mockRejectedValueOnce(new TypeError('Failed to fetch'));
		const open = (await one('4')) as SessionPageData;
		expect(open).toEqual({ id: 4, session: null, state: 'failed', failedAt: NOW.getTime() });
		show(SESSIONS, open);
		expect(screen.getByRole('alert')).toHaveTextContent('This session could not be loaded.');
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(invalidateAll).toHaveBeenCalledOnce();
	});

	it.each(['99', 'abc', '1.5'])('says that there is no session %s', async (id) => {
		api.getWorkout.mockRejectedValue(new ApiError(404, 'Workout #99 not found'));
		const open = (await one(id)) as SessionPageData;
		show(SESSIONS, open);
		expect(screen.getByText('No such session.')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
	});
});
