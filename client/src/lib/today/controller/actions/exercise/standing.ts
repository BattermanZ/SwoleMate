import { getExerciseStanding } from '$lib/api';
import { standingKey, tracksOf } from '$lib/today/standing';
import { get } from 'svelte/store';
import type { TodayState } from '../../state';

type Tracked = {
	name: string;
	tracksReps?: boolean;
	tracksTime?: boolean;
	tracksWeight?: boolean;
};

export type ExerciseStandingActions = {
	loadStanding: (exercise: Tracked) => Promise<void>;
};

/**
 * Asks the server where an exercise stands before the session now running:
 * the line of the "Last time" box and the set a record has to beat. Kept in
 * memory only. With no connection the card shows neither.
 */
export function createExerciseStandingActions(args: {
	state: TodayState;
}): ExerciseStandingActions {
	const { state } = args;
	const asking = new Set<string>();

	async function loadStanding(exercise: Tracked) {
		const session = get(state.currentSession);
		const name = exercise.name.trim();
		if (!session || !name || get(state.offlineMode)) return;

		const key = standingKey(session.id, exercise);
		if (asking.has(key) || Object.hasOwn(get(state.standings), key)) return;

		asking.add(key);
		try {
			const standing = await getExerciseStanding(name, {
				// The server counts no running session. Naming this one says so
				// twice. One started with no connection has no number to name.
				excludeWorkoutId: session.id > 0 ? session.id : undefined,
				tracks: tracksOf(exercise)
			});
			state.standings.update((current) => ({ ...current, [key]: standing }));
		} catch {
			// Nothing is kept, so the next change of the session asks again.
		} finally {
			asking.delete(key);
		}
	}

	return { loadStanding };
}
