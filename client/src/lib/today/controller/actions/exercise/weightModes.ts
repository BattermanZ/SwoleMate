import { inMode } from '$lib/today/weightConversion';
import { writeExercise, updatePending } from './setWrites';
import { endExercise, replaceSets } from '$lib/api';
import { toSetRequest } from '$lib/today/backend';
import { get } from 'svelte/store';
import { persistInProgressSession, setOffline } from '../../offline';
import type { TodayState } from '../../state';
import { getErrorMessage, isNetworkFailure } from '../../utils';
import { trackingFieldsSetting } from '$lib/today/tracking';

export type ExerciseWeightModeActions = {
	toggleExercisePerSideWeight: (exerciseId: number, enabled: boolean) => Promise<void>;
	toggleExerciseSplitWeight: (exerciseId: number, enabled: boolean) => Promise<void>;
};

export function createExerciseWeightModeActions(args: {
	state: TodayState;
	refreshFromBackend: () => Promise<void>;
}) {
	const { state, refreshFromBackend } = args;

	async function changeMode(
		exerciseId: number,
		field: 'perSideWeight' | 'splitWeight',
		enabled: boolean
	) {
		const session = get(state.currentSession);
		const ex = session?.exercises.find((e) => e.id === exerciseId);
		if (!session || !ex || ex.status === 'done' || ex[field] === enabled) return;
		if (field === 'splitWeight' && !ex.perSideWeight) return;
		const perSideWeight = field === 'perSideWeight' ? enabled : ex.perSideWeight;
		const splitWeight = perSideWeight && (field === 'splitWeight' ? enabled : ex.splitWeight);
		const nextSets = ex.sets.map((set) => inMode(set, ex, { perSideWeight, splitWeight }));
		state.currentSession.set({
			...session,
			exercises: session.exercises.map((e) =>
				e === ex ? { ...e, perSideWeight, splitWeight, sets: nextSets } : e
			)
		});
		if (get(state.offlineMode) || session.id < 0 || exerciseId < 0) {
			await persistInProgressSession(state);
			return;
		}

		try {
			await endExercise(exerciseId, {
				end_time: ex.endedAt,
				notes: ex.notes || undefined,
				per_side_weight: perSideWeight,
				split_weight: splitWeight,
				settings: [
					...ex.settings.map((s) => ({ key: s.key, value: s.value })),
					trackingFieldsSetting({
						reps: ex.tracksReps ?? true,
						time: ex.tracksTime ?? false,
						weight: ex.tracksWeight ?? true
					})
				]
			});

			if (nextSets.length) {
				await replaceSets(exerciseId, nextSets.map(toSetRequest));
			}
			await updatePending(state);
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state);
				await persistInProgressSession(state);
			} else {
				state.error.set(getErrorMessage(e));
				await refreshFromBackend();
			}
		}
	}

	return {
		toggleExercisePerSideWeight: (id, enabled) =>
			writeExercise(state, id, (currentId) => changeMode(currentId, 'perSideWeight', enabled)),
		toggleExerciseSplitWeight: (id, enabled) =>
			writeExercise(state, id, (currentId) => changeMode(currentId, 'splitWeight', enabled))
	} satisfies ExerciseWeightModeActions;
}
