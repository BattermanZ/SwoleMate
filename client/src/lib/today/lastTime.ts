import type { LastTime } from './controller/actions/types';
import type { UiSession } from './types';

/**
 * The most recent finished session of an exercise: from the recent sessions, or
 * from what was fetched for an exercise those do not hold.
 */
export function findLastTime(
	name: string,
	recentSessions: UiSession[],
	fetched: Record<string, LastTime | null>
): LastTime | undefined {
	for (const session of recentSessions) {
		const match = session.exercises.find((e) => e.name === name);
		if (!match) continue;
		return {
			startedAt: session.startedAt,
			notes: match.notes,
			sets: match.sets,
			settings: match.settings,
			tracksReps: match.tracksReps,
			tracksTime: match.tracksTime,
			tracksWeight: match.tracksWeight,
			perSideWeight: match.perSideWeight,
			splitWeight: match.splitWeight
		};
	}
	return fetched[name] ?? undefined;
}
