import { nameKey, sameExercise } from '$lib/exercises/names';
import type { LastTime } from './controller/actions/types';
import type { UiSession } from './types';

/**
 * The most recent finished session of an exercise: from the recent sessions, or
 * from what was fetched for an exercise those do not hold. `fetched` is keyed
 * by `nameKey`.
 *
 * It reads a session as the server's standing does: a session where the
 * exercise got no set is passed over, and one that holds the exercise twice
 * gives every set of both, with the note and the settings of the last turn
 * that got one.
 */
export function findLastTime(
	name: string,
	recentSessions: UiSession[],
	fetched: Record<string, LastTime | null>
): LastTime | undefined {
	for (const session of recentSessions) {
		const turns = session.exercises.filter((e) => sameExercise(e.name, name) && e.sets.length > 0);
		const last = turns.at(-1);
		if (!last) continue;
		return {
			startedAt: session.startedAt,
			notes: last.notes,
			sets: turns.flatMap((turn) => turn.sets),
			settings: last.settings,
			tracksReps: last.tracksReps,
			tracksTime: last.tracksTime,
			tracksWeight: last.tracksWeight,
			perSideWeight: last.perSideWeight,
			splitWeight: last.splitWeight
		};
	}
	return fetched[nameKey(name)] ?? undefined;
}
