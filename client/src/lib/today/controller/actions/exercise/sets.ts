import { inMode } from '$lib/today/weightConversion';
import { writeExercise, updatePending } from './setWrites';
import { createSet, endExercise, replaceSets } from '$lib/api';
import { toSetRequest } from '$lib/today/backend';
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

	function mode(id: number) {
		return get(state.currentSession)?.exercises.find((e) => e.id === id);
	}
	async function replaceExerciseSets(
		exerciseId: number,
		setId: number,
		patch?: Omit<UiSet, 'id'>,
		from?: ReturnType<typeof mode>
	) {
		const session = get(state.currentSession);
		const exercise = session?.exercises.find((e) => e.id === exerciseId);
		const target = exercise?.sets.find((s) => s.id === setId);
		if (!session || !exercise || !target) {
			state.error.set('This set is no longer available.');
			return;
		}
		state.error.set(null);
		const weights =
			from?.tracksWeight === false
				? { weight: target.weight, weightLeft: target.weightLeft, weightRight: target.weightRight }
				: {};
		const sets = patch
			? exercise.sets.map((s) =>
					s === target
						? {
								...inMode(patch, from, exercise),
								...weights,
								id: setId,
								loggedAt: patch.loggedAt ?? s.loggedAt
							}
						: s
				)
			: exercise.sets.filter((s) => s !== target);
		let local = get(state.offlineMode) || session.id < 0 || exerciseId < 0;
		if (!local) {
			try {
				state.loading.set(true);
				await replaceSets(exerciseId, sets.map(toSetRequest));
			} catch (error) {
				if (!isNetworkFailure(error)) {
					state.error.set(getErrorMessage(error));
					return;
				}
				setOffline(state);
				local = true;
			} finally {
				state.loading.set(false);
			}
		}
		// Server row numbers change on every replacement. Keep the card's keys
		// for the lifetime of the list so an open edit still names the same set.
		state.currentSession.update((current) =>
			current?.id === session.id
				? {
						...current,
						exercises: current.exercises.map((e) => (e.id === exerciseId ? { ...e, sets } : e))
					}
				: current
		);
		if (local) await persistInProgressSession(state);
		else await updatePending(state);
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
		const set = {
			reps,
			weight,
			weightLeft,
			weightRight,
			durationSeconds,
			loggedAt: loggedAt ?? new Date().toISOString()
		};
		const from = mode(exerciseId);
		return writeExercise(state, exerciseId, (currentId) =>
			storeSet(currentId, inMode(set, from, mode(currentId)))
		);
	}

	/** False when the set was not logged: the server refused it. */
	async function storeSet(exerciseId: number, logged: Omit<UiSet, 'id'>): Promise<boolean> {
		const session = get(state.currentSession);
		if (!session?.exercises.some((e) => e.id === exerciseId)) {
			state.error.set('This exercise is no longer available.');
			return false;
		}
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
			await updatePending(state);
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
		const from = mode(exerciseId);
		await writeExercise(state, exerciseId, (currentId) =>
			replaceExerciseSets(currentId, setId, patch, from)
		);
	}
	async function removeSet(exerciseId: number, setId: number) {
		await writeExercise(state, exerciseId, (currentId) => replaceExerciseSets(currentId, setId));
	}

	return { addSet, markExerciseDone, removeSet, updateSet } satisfies ExerciseSetActions;
}
