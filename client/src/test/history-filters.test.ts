import { describe, expect, it } from 'vitest';
import {
	filterSessions,
	filtersOn,
	groupByMonth,
	noFilters,
	type HistoryFilters
} from '$lib/history/filters';
import type { Workout } from '$lib/types';

// Every session is invented.

const NOW = new Date(2026, 11, 24, 18).getTime();

function session(id: number, start: Date, over: Partial<Workout> = {}): Workout {
	return {
		id,
		date: start.toISOString(),
		start_time: start.toISOString(),
		end_time: new Date(start.getTime() + 50 * 60_000).toISOString(),
		notes: null,
		feedback: null,
		running: false,
		counts: true,
		duration_minutes: 50,
		exercise_count: 0,
		plan_name: null,
		exercise_names: [],
		exercise_notes: [],
		...over
	};
}

const SESSIONS = [
	session(1, new Date(2026, 11, 20, 10), {
		notes: 'Slept badly',
		feedback: '😊',
		duration_minutes: 40,
		plan_name: 'Full body A',
		exercise_names: ['Leg press', 'Plank'],
		exercise_notes: ['Seat at 4']
	}),
	session(2, new Date(2026, 11, 3, 10), { feedback: '😐', duration_minutes: 70 }),
	session(3, new Date(2026, 9, 12, 10), { feedback: '😞', duration_minutes: 55 }),
	session(4, new Date(2026, 5, 1, 10), { counts: false, duration_minutes: null }),
	session(5, new Date(2025, 2, 9, 10), { exercise_names: ['leg PRESS'], duration_minutes: 60 })
];

const ids = (filters: Partial<HistoryFilters>) =>
	filterSessions(SESSIONS, { ...noFilters(), ...filters }, NOW).map(({ id }) => id);

describe('the search', () => {
	it.each([
		['a word of the note', 'badly', [1]],
		['a word of an exercise, whatever its capitals', 'PRESS', [1, 5]],
		['a word of the note of an exercise', 'seat', [1]],
		['a word of the plan', 'full body', [1]],
		['the day as the row writes it', 'thu 3 dec', [2]],
		['a month', 'october', [3]],
		['a month and its year', 'March 2025', [5]],
		['the day in numbers', '2026-06-01', [4]],
		['spaces around the word', '  plank ', [1]],
		['a word that is nowhere', 'kettlebell', []],
		['nothing typed', '   ', [1, 2, 3, 4, 5]]
	])('finds %s', (_, query, found) => {
		expect(ids({ query })).toEqual(found);
	});

	it('does not find words that only meet across two texts', () => {
		expect(ids({ query: 'badly full' })).toEqual([]);
	});
});

describe('the filters', () => {
	it.each([
		['all time', { range: 'all' }, [1, 2, 3, 4, 5]],
		['the last 30 days', { range: '30d' }, [1, 2]],
		['the last 90 days', { range: '90d' }, [1, 2, 3]],
		['the last year', { range: '365d' }, [1, 2, 3, 4]],
		['a custom range', { range: 'custom', from: '2026-06-01', to: '2026-12-03' }, [2, 3, 4]],
		['a custom range with one end', { range: 'custom', to: '2026-06-01' }, [4, 5]],
		['how it felt: good', { feel: '😊' }, [1]],
		['how it felt: okay', { feel: '😐' }, [2]],
		['how it felt: rough', { feel: '😞' }, [3]],
		['the newest first', { sort: 'newest' }, [1, 2, 3, 4, 5]],
		['the oldest first', { sort: 'oldest' }, [5, 4, 3, 2, 1]],
		['the longest first, one with no length last', { sort: 'longest' }, [2, 5, 3, 1, 4]],
		['the shortest first, one with no length last', { sort: 'shortest' }, [1, 3, 5, 2, 4]],
		['two filters and a sort', { range: '90d', feel: '😞', sort: 'oldest' }, [3]]
	] satisfies Array<[string, Partial<HistoryFilters>, number[]]>)(
		'leave %s',
		(_, filters, left) => {
			expect(ids(filters)).toEqual(left);
		}
	);

	it('count those that are not at their default, and not the search', () => {
		expect(filtersOn(noFilters())).toBe(0);
		expect(filtersOn({ ...noFilters(), query: 'press' })).toBe(0);
		expect(filtersOn({ ...noFilters(), feel: '😊' })).toBe(1);
		expect(filtersOn({ ...noFilters(), range: 'custom', from: '2026-01-01' })).toBe(1);
		expect(filtersOn({ ...noFilters(), range: '30d', feel: '😊', sort: 'oldest' })).toBe(3);
	});
});

describe('the months', () => {
	const groups = (sort: HistoryFilters['sort']) =>
		groupByMonth(filterSessions(SESSIONS, { ...noFilters(), sort }, NOW), sort).map(
			({ month, sessions }) => [month, sessions.map(({ id }) => id)]
		);

	it('head the sessions in the order of the list', () => {
		expect(groups('newest')).toEqual([
			['December 2026', [1, 2]],
			['October 2026', [3]],
			['June 2026', [4]],
			['March 2025', [5]]
		]);
		expect(groups('oldest')[0]).toEqual(['March 2025', [5]]);
	});

	it('are left out of a list by length', () => {
		expect(groups('longest')).toEqual([[null, [2, 5, 3, 1, 4]]]);
	});
});
