import { createSet, endExercise, replaceSets } from '$lib/api';
import { toSetRequest, toUiSet } from '$lib/today/backend';
import type { UiSet } from '$lib/today/types';
import type { TodayState } from '../../state';
import { get } from 'svelte/store';
import { hydrateOfflineState, persistInProgressSession, setOffline } from '../../offline';
import { getErrorMessage, isNetworkFailure, makeLocalNumericId } from '../../utils';
import { trackingFieldsSetting } from '$lib/today/tracking';

export type ExerciseSetActions = {
	markExerciseDone: (exerciseId: number) => Promise<void>;
	addSet: (
		exerciseId: number,
		reps: number,
		weight: number,
		weightLeft?: number,
		weightRight?: number,
		durationSeconds?: number,
		loggedAt?: string
	) => Promise<boolean>;
	updateSet: (exerciseId: number, setId: number, patch: Omit<UiSet, 'id'>) => Promise<void>;
	removeSet: (exerciseId: number, setId: number) => Promise<void>;
};

export function createExerciseSetActions(args: { state: TodayState }) {
	const { state } = args;

	function fromApiSet(set: Awaited<ReturnType<typeof replaceSets>>[number]): UiSet {
		return { ...toUiSet(set), id: set.id ?? makeLocalNumericId() };
	}

	async function replaceExerciseSets(
		exerciseId: number,
		nextSetsForExercise: (sets: UiSet[]) => UiSet[]
	) {
		const session = get(state.currentSession);
		if (!session) return;
		const exercise = session.exercises.find((e) => e.id === exerciseId);
		if (!exercise) return;

		const nextSets = nextSetsForExercise(exercise.sets);
		const nextSession = {
			...session,
			exercises: session.exercises.map((e) => (e.id === exerciseId ? { ...e, sets: nextSets } : e))
		};

		state.error.set(null);
		state.currentSession.set(nextSession);
		await persistInProgressSession(state);

		if (get(state.offlineMode) || session.id < 0 || exerciseId < 0) return;

		try {
			state.loading.set(true);
			const replaced = await replaceSets(exerciseId, nextSets.map(toSetRequest));
			state.currentSession.update((current) => {
				if (!current) return current;
				return {
					...current,
					exercises: current.exercises.map((e) =>
						e.id === exerciseId ? { ...e, sets: replaced.map(fromApiSet) } : e
					)
				};
			});
			await persistInProgressSession(state);
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state);
				await persistInProgressSession(state);
			} else {
				state.currentSession.set(session);
				await persistInProgressSession(state);
				state.error.set(getErrorMessage(e));
			}
		} finally {
			state.loading.set(false);
		}
	}

	async function markExerciseDone(exerciseId: number) {
		const session = get(state.currentSession);
		if (!session) return;
		state.error.set(null);

		try {
			const endedAt = new Date().toISOString();
			const ex = session.exercises.find((e) => e.id === exerciseId);
			if (!ex) return;

			if (get(state.offlineMode) || session.id < 0 || exerciseId < 0) {
				state.currentSession.set({
					...session,
					exercises: session.exercises.map((e) =>
						e.id === exerciseId ? { ...e, status: 'done' as const, endedAt } : e
					)
				});
				await persistInProgressSession(state);
				return;
			}

			state.loading.set(true);
			await endExercise(exerciseId, {
				end_time: endedAt,
				notes: ex.notes || undefined,
				per_side_weight: ex.perSideWeight,
				split_weight: ex.splitWeight,
				settings: [
					...ex.settings.map((s) => ({ key: s.key, value: s.value })),
					trackingFieldsSetting({
						reps: ex.tracksReps ?? true,
						time: ex.tracksTime ?? false,
						weight: ex.tracksWeight ?? true
					})
				]
			});

			// Merge into the live store rather than overwriting a pre-await snapshot,
			// so concurrent edits (sets/notes on other exercises) survive (F-HIGH-1).
			state.currentSession.update((current) => {
				if (!current) return current;
				return {
					...current,
					exercises: current.exercises.map((e) =>
						e.id === exerciseId ? { ...e, status: 'done' as const, endedAt } : e
					)
				};
			});
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state);
				await persistInProgressSession(state);
				await markExerciseDone(exerciseId);
			} else {
				state.error.set(getErrorMessage(e));
			}
		} finally {
			state.loading.set(false);
		}
	}

	async function addSet(
		exerciseId: number,
		reps: number,
		weight: number,
		weightLeft?: number,
		weightRight?: number,
		durationSeconds?: number,
		loggedAt?: string
	) {
		// The moment of the tap, or the end of a hold that logged itself. A set
		// that has to wait for a connection keeps it.
		return storeSet(exerciseId, {
			reps,
			weight,
			weightLeft,
			weightRight,
			durationSeconds,
			loggedAt: loggedAt ?? new Date().toISOString()
		});
	}

	/** False when the set was not logged: the server refused it. */
	async function storeSet(exerciseId: number, logged: Omit<UiSet, 'id'>): Promise<boolean> {
		const session = get(state.currentSession);
		if (!session) return false;
		state.error.set(null);

		try {
			if (get(state.offlineMode) || session.id < 0 || exerciseId < 0) {
				const setId = makeLocalNumericId();
				state.currentSession.set({
					...session,
					exercises: session.exercises.map((e) => {
						if (e.id !== exerciseId) return e;
						return { ...e, sets: [...e.sets, { id: setId, ...logged }] };
					})
				});
				await persistInProgressSession(state);
				return true;
			}

			state.loading.set(true);
			const created = await createSet(exerciseId, toSetRequest(logged));

			// Merge into the live store rather than overwriting a pre-await snapshot,
			// so a set logged on another exercise during the await survives (F-HIGH-1).
			state.currentSession.update((current) => {
				if (!current) return current;
				return {
					...current,
					exercises: current.exercises.map((e) => {
						if (e.id !== exerciseId) return e;
						return { ...e, sets: [...e.sets, { id: created.id ?? 0, ...logged }] };
					})
				};
			});
			return true;
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state);
				await persistInProgressSession(state);
				await hydrateOfflineState(state);
				return await storeSet(exerciseId, logged);
			}
			state.error.set(getErrorMessage(e));
			return false;
		} finally {
			state.loading.set(false);
		}
	}

	async function updateSet(exerciseId: number, setId: number, patch: Omit<UiSet, 'id'>) {
		// A set that is corrected keeps the time it was logged.
		await replaceExerciseSets(exerciseId, (sets) =>
			sets.map((set) =>
				set.id === setId ? { ...patch, id: setId, loggedAt: patch.loggedAt ?? set.loggedAt } : set
			)
		);
	}

	async function removeSet(exerciseId: number, setId: number) {
		await replaceExerciseSets(exerciseId, (sets) => sets.filter((set) => set.id !== setId));
	}

	return { addSet, markExerciseDone, removeSet, updateSet } satisfies ExerciseSetActions;
}
