import {
	countAndMinutes,
	startedBetween,
	startOfLastDays,
	summariseSessions,
	sessionCounts
} from '$lib/sessions/facts';
import { MONTHS } from '$lib/today/format';
import type { Workout } from '$lib/types';

/** Sessions that count, their whole minutes, and the sets logged. */
export interface PeriodFigures {
	sessions: number;
	minutes: number;
	sets: number;
}

export interface CalendarDay {
	date: Date;
	/** 0 for no training, then darker with more exercises. */
	level: 0 | 1 | 2 | 3;
}

/** What Progress shows of the sessions themselves. */
export interface ProgressFigures {
	/** Of all time. The same figures as History's, from the same function. */
	total: number;
	averageMinutes: number | null;
	/** Sessions per week over the last 4 weeks. */
	perWeek: number;
	/** Different days with a session, of the last 30. */
	daysTrained: number;
	last30: PeriodFigures;
	before: PeriodFigures;
	/** The last 6 months, this one last. */
	months: Array<{ label: string; count: number }>;
	/** The last 6 months from a Monday to today. */
	calendar: CalendarDay[];
}

const dayKey = (date: Date) => date.toDateString();
const startOf = (session: Workout) => new Date(session.start_time);

/**
 * Everything but the sets reads the sessions that count. The sets are those
 * logged in the period, the running session's included, as the agent door's
 * overview adds them up.
 */
function period(sessions: Workout[], from: number, to: number): PeriodFigures {
	const started = startedBetween(sessions, from, to);
	const { count, minutes } = countAndMinutes(started);
	return {
		sessions: count,
		minutes,
		sets: started.reduce((sum, session) => sum + (session.set_count ?? 0), 0)
	};
}

function monthsUntil(today: Date, counted: Workout[]) {
	return [5, 4, 3, 2, 1, 0].map((back) => {
		const month = new Date(today.getFullYear(), today.getMonth() - back, 1);
		const next = new Date(today.getFullYear(), today.getMonth() - back + 1, 1);
		return {
			label: MONTHS[month.getMonth()],
			count: startedBetween(counted, month.getTime(), next.getTime()).length
		};
	});
}

/** Half a year back, and on to the Monday before: the columns are weeks. */
const CALENDAR_DAYS = 181;

function calendarUntil(today: Date, counted: Workout[]): CalendarDay[] {
	const exercisesOn = new Map<string, number>();
	for (const session of counted) {
		const day = dayKey(startOf(session));
		exercisesOn.set(day, (exercisesOn.get(day) ?? 0) + (session.exercise_count ?? 0));
	}
	const levelOf = (exercises: number | undefined): CalendarDay['level'] => {
		if (exercises === undefined) return 0;
		return exercises <= 3 ? 1 : exercises <= 5 ? 2 : 3;
	};
	const dayBefore = (days: number) =>
		new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
	const sinceMonday = (dayBefore(CALENDAR_DAYS).getDay() + 6) % 7;
	const first = CALENDAR_DAYS + sinceMonday;
	return Array.from({ length: first + 1 }, (_, i) => {
		const date = dayBefore(first - i);
		return { date, level: levelOf(exercisesOn.get(dayKey(date))) };
	});
}

/** `sessions` are all the sessions of the account, and `now` is in milliseconds. */
export function progressFigures(sessions: Workout[], now: number): ProgressFigures {
	const today = new Date(now);
	const counted = sessions.filter(sessionCounts);
	const { total, averageMinutes } = summariseSessions(sessions, now);
	const from30 = startOfLastDays(30, now);
	const from60 = startOfLastDays(60, now);
	const last30 = startedBetween(counted, from30, now);
	return {
		total,
		averageMinutes,
		perWeek: startedBetween(counted, startOfLastDays(28, now), now).length / 4,
		daysTrained: new Set(last30.map((session) => dayKey(startOf(session)))).size,
		last30: period(sessions, from30, now),
		before: period(sessions, from60, from30),
		months: monthsUntil(today, counted),
		calendar: calendarUntil(today, counted)
	};
}
