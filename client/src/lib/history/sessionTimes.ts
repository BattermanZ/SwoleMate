import { clockTime, dayNumbers } from '$lib/today/format';
import type { UpdateWorkoutTimesRequest, Workout } from '$lib/types';

/** The start and the end of a session as the person types them, to the minute. */
export interface TypedTimes {
	start: string;
	end: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** As the server allows: the session may come from a device whose clock runs a little ahead. */
const AHEAD_MS = 5 * 60 * 1000;

/** A moment as a date-and-time field holds it, on this device's clock: 2026-12-24T18:10. */
function fieldOf(iso: string): string {
	const at = new Date(iso);
	return `${dayNumbers(at)}T${clockTime(at)}`;
}

export function typedTimesOf(session: Workout): TypedTimes {
	return { start: fieldOf(session.start_time), end: fieldOf(session.end_time) };
}

/**
 * The moment a field names. One left as it was keeps its moment whole: the
 * field shows no seconds. The hour that comes twice when the clock goes back
 * is the one the session was in.
 */
function momentOf(field: string, stored: string): Date {
	const was = new Date(stored);
	if (field === fieldOf(stored)) return was;
	const typed = new Date(field);
	const shift = (was.getTimezoneOffset() - typed.getTimezoneOffset()) * 60_000;
	if (!shift) return typed;
	const other = new Date(typed.getTime() + shift);
	return fieldOf(other.toISOString()) === field ? other : typed;
}

/** What to send for the times typed, or why they are not taken. `now` is in milliseconds. */
export function readTypedTimes(
	typed: TypedTimes,
	session: Workout,
	now: number
): { times: UpdateWorkoutTimesRequest } | { refusal: string } {
	const start = momentOf(typed.start, session.start_time);
	const end = momentOf(typed.end, session.end_time);
	const length = end.getTime() - start.getTime();
	if (!Number.isFinite(length)) return { refusal: 'Fill in both the start and the end.' };
	// An end at the start is no end: the server would take the session for a running one.
	if (length <= 0) return { refusal: 'The end must be after the start.' };
	if (length > DAY_MS) {
		return { refusal: 'A session cannot be longer than a day. Check the dates.' };
	}
	if (end.getTime() > now + AHEAD_MS) return { refusal: 'The end is still to come.' };
	return { times: { start_time: start.toISOString(), end_time: end.toISOString() } };
}
