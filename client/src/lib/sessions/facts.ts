import type { Workout } from '$lib/types';

/**
 * What the server says of a session. It works the three facts out once, in the
 * view `workout_facts` (server/src/session_rules.rs), and sends them with every
 * session. Read them here: no other place in the client compares a session's
 * start with its end.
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

export interface SessionSummary {
	/** How many of the sessions count. */
	total: number;
	/** Their average length in whole minutes, null when none counts. */
	averageMinutes: number | null;
	/** How many of them started in the last 30 days, today included. */
	last30: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Where the last 30 days start: at this device's midnight, 29 days before
 * today. Progress counts its "Last 30 days" from the same moment.
 */
function startOfLast30Days(now: number): number {
	const today = new Date(now);
	today.setHours(0, 0, 0, 0);
	return today.getTime() - 29 * DAY_MS;
}

/**
 * The figures History shows over a list of sessions. Progress shows the same
 * count and the same average for the whole list: the server sums the same
 * minutes over the same sessions and rounds the same way.
 */
export function summariseSessions(sessions: Workout[], now: number): SessionSummary {
	const counted = sessions.filter(sessionCounts);
	const minutes = counted.reduce((sum, session) => sum + (session.duration_minutes ?? 0), 0);
	const from = startOfLast30Days(now);
	const last30 = counted.filter((session) => {
		const start = new Date(session.start_time).getTime();
		return Number.isFinite(start) && start >= from && start < now;
	}).length;
	return {
		total: counted.length,
		averageMinutes: counted.length ? Math.round(minutes / counted.length) : null,
		last30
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
