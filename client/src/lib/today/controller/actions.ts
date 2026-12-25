import type { TodayState } from './state';
import { refreshFromBackend } from './actions/backend';
import { hydrateExerciseLibrary } from './actions/library';
import { createPersistScheduler, attachSessionNotesPersistence } from './actions/shared';
import { createSyncActions } from './actions/sync';
import { createSessionActions } from './actions/session';
import { createExerciseCoreActions } from './actions/exercise/core';
import { createExerciseSetActions } from './actions/exercise/sets';
import { createExerciseSettingsActions } from './actions/exercise/settings';
import { createExerciseWeightModeActions } from './actions/exercise/weightModes';
import { createExerciseStandingActions } from './actions/exercise/standing';
import { get } from 'svelte/store';

export function createTodayActions(state: TodayState) {
	const { schedulePersist } = createPersistScheduler(state);
	attachSessionNotesPersistence(state, schedulePersist);

	const refresh = () => refreshFromBackend(state);
	const hydrateLibrary = () => hydrateExerciseLibrary(state);

	const setActions = createExerciseSetActions({ state });
	const coreActions = createExerciseCoreActions({
		state,
		addSet: setActions.addSet,
		refreshFromBackend: refresh
	});
	const settingsActions = createExerciseSettingsActions({ state, schedulePersist });
	const weightModeActions = createExerciseWeightModeActions({ state, refreshFromBackend: refresh });
	const standingActions = createExerciseStandingActions({ state });

	const sessionActions = createSessionActions({
		state,
		addExercise: coreActions.addExercise,
		refreshFromBackend: refresh
	});

	/**
	 * Adds the exercise of the plan that stands at this position, with the
	 * configuration the plan gives it. Once it is in the session it is no longer
	 * among the next ones.
	 */
	async function startPlannedTemplateExercise(position: number) {
		const planned = get(state.plannedTemplateExercises).find(
			(exercise) => exercise.position === position
		);
		if (!planned) return;

		await coreActions.addExercise(planned.name, {
			notes: planned.notes,
			perSideWeight: planned.perSideWeight,
			splitWeight: planned.splitWeight,
			tracksReps: planned.tracksReps,
			tracksTime: planned.tracksTime,
			tracksWeight: planned.tracksWeight,
			settings: planned.settings
		});
	}

	const syncActions = createSyncActions({
		state,
		refreshFromBackend: refresh,
		hydrateExerciseLibrary: hydrateLibrary
	});

	return {
		// actions
		...coreActions,
		...setActions,
		...settingsActions,
		...weightModeActions,
		...standingActions,
		...sessionActions,
		startPlannedTemplateExercise,
		...syncActions,
		refreshFromBackend: refresh
	};
}
