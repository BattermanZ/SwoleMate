import type { Workout } from '$lib/types';

/**
 * What the server says of a session. It works the three facts out once, in the
 * view `workout_facts` (server/src/session_rules.rs), and sends them with every
 * session. Read them here: no other place in the client works one of them out
 * from a session's start and end.
 *
 * A session the app closed with nothing logged ends when it started, as a
 * running session does. Only `running` tells the two apart.
 */
type SessionFacts = Pick<Workout, 'running' | 'counts' | 'duration_minutes'>;

/** Not ended yet, and not closed by the app. */
export function sessionIsRunning(session: SessionFacts): boolean {
	return session.running === true;
}

/** Ended with a length above zero: it enters a session count or an average. */
export function sessionCounts(session: SessionFacts): boolean {
	return session.counts === true;
}

/** Whole minutes, and null for a session that does not count. */
export function sessionMinutes(session: SessionFacts): number | null {
	return sessionCounts(session) ? (session.duration_minutes ?? null) : null;
}

/** How long a session was, in words: "52 min". */
export function lengthText(session: SessionFacts): string {
	if (sessionIsRunning(session)) return 'still running';
	const minutes = sessionMinutes(session);
	return minutes === null ? 'no length' : `${minutes} min`;
}

/** How many of the sessions count, and their whole minutes added up. */
export function countAndMinutes(sessions: Workout[]): { count: number; minutes: number } {
	const counted = sessions.filter(sessionCounts);
	return {
		count: counted.length,
		minutes: counted.reduce((sum, session) => sum + (session.duration_minutes ?? 0), 0)
	};
}

export interface SessionSummary {
	/** How many of the sessions count. */
	total: number;
	/** Their average length in whole minutes, null when none counts. */
	averageMinutes: number | null;
	/** How many of them started in the last 30 days, today included. */
	last30: number;
}

/**
 * Where the last so many days start, today included: at this device's
 * midnight, 29 days before today for the last 30.
 */
export function startOfLastDays(days: number, now: number): number {
	const today = new Date(now);
	// Counted in days of the calendar: one of them has 23 or 25 hours when the clock changes.
	return new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1)).getTime();
}

/** The sessions that started from `from` on and before `to`. */
export function startedBetween(sessions: Workout[], from: number, to: number): Workout[] {
	return sessions.filter((session) => {
		const start = new Date(session.start_time).getTime();
		return Number.isFinite(start) && start >= from && start < to;
	});
}

/**
 * The figures of a list of sessions. History and Progress show them for all
 * the sessions of the account. The agent door gives the same: it sums the same minutes over the same sessions and rounds the same
 * way.
 */
export function summariseSessions(sessions: Workout[], now: number): SessionSummary {
	const { count, minutes } = countAndMinutes(sessions);
	return {
		total: count,
		averageMinutes: count ? Math.round(minutes / count) : null,
		last30: countAndMinutes(startedBetween(sessions, startOfLastDays(30, now), now)).count
	};
}

/**
 * Orders sessions by length. A session with no length has nothing to compare,
 * and goes last whichever way the list is sorted.
 */
export function byMinutes(order: 'longest' | 'shortest') {
	return (a: SessionFacts, b: SessionFacts): number => {
		const aMinutes = sessionMinutes(a);
		const bMinutes = sessionMinutes(b);
		if (aMinutes === null || bMinutes === null) {
			return (aMinutes === null ? 1 : 0) - (bMinutes === null ? 1 : 0);
		}
		return order === 'shortest' ? aMinutes - bMinutes : bMinutes - aMinutes;
	};
}

export function canResume(session: Workout): boolean {
	return session.can_resume === true;
}

export function closedByApp(session: Workout): boolean {
	return session.closed_by_app === true;
}
