import { isWithinRange, resolveDateRange, type DateRangePreset } from '$lib/history/dateRange';
import { byMinutes } from '$lib/sessions/facts';
import { dayLabel, dayNumbers, monthLabel } from '$lib/today/format';
import type { FeedbackEmoji, Workout } from '$lib/types';

/** Which sessions History lists, and in which order. */

export type SortOrder = 'newest' | 'oldest' | 'longest' | 'shortest';

export interface HistoryFilters {
	query: string;
	range: DateRangePreset;
	/** The two days of a custom range, as 2026-12-24, and empty for an open end. */
	from: string;
	to: string;
	feel: 'all' | FeedbackEmoji;
	sort: SortOrder;
}

export const noFilters = (): HistoryFilters => ({
	query: '',
	range: 'all',
	from: '',
	to: '',
	feel: 'all',
	sort: 'newest'
});

/** How many of the three behind "Filters" are not at their default. The search is not one of them. */
export function filtersOn({ range, feel, sort }: HistoryFilters): number {
	return [range !== 'all', feel !== 'all', sort !== 'newest'].filter(Boolean).length;
}

/** The ways a person may type the day of a session: as the row and the heading write it, and as numbers. */
function dayTexts(date: Date): string[] {
	return [
		`${dayLabel(date)} ${date.getFullYear()}`,
		`${date.getDate()} ${monthLabel(date)}`,
		dayNumbers(date)
	];
}

function matches(session: Workout, term: string): boolean {
	return [
		session.notes ?? '',
		session.plan_name ?? '',
		...(session.exercise_names ?? []),
		...(session.exercise_notes ?? []),
		...dayTexts(new Date(session.start_time))
	].some((text) => text.toLowerCase().includes(term));
}

const startOf = (session: Workout) => new Date(session.start_time).getTime();

const ORDERS: Record<SortOrder, (a: Workout, b: Workout) => number> = {
	newest: (a, b) => startOf(b) - startOf(a),
	oldest: (a, b) => startOf(a) - startOf(b),
	longest: byMinutes('longest'),
	shortest: byMinutes('shortest')
};

/** The sessions the filters leave, in the order they ask for. `now` is in milliseconds. */
export function filterSessions(
	sessions: Workout[],
	filters: HistoryFilters,
	now: number
): Workout[] {
	const range = resolveDateRange(filters.range, filters.from, filters.to, now);
	const term = filters.query.trim().toLowerCase();
	return sessions
		.filter(
			(session) =>
				(filters.feel === 'all' || session.feedback === filters.feel) &&
				isWithinRange(session.start_time, range) &&
				(!term || matches(session, term))
		)
		.sort(ORDERS[filters.sort]);
}

export interface SessionGroup {
	/** "December 2026", and null for a list by length, which mixes the months. */
	month: string | null;
	sessions: Workout[];
}

/** The sorted sessions under a heading per month. */
export function groupByMonth(sessions: Workout[], sort: SortOrder): SessionGroup[] {
	if (sort === 'longest' || sort === 'shortest') return [{ month: null, sessions }];
	const groups: SessionGroup[] = [];
	for (const session of sessions) {
		const month = monthLabel(new Date(session.start_time));
		const last = groups.at(-1);
		if (last?.month === month) last.sessions.push(session);
		else groups.push({ month, sessions: [session] });
	}
	return groups;
}
