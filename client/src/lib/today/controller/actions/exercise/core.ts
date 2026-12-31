import {
	cancelExercise,
	createExercise,
	getLastExerciseData,
	type LastExerciseData
} from '$lib/api';
import { nameKey, sameExercise } from '$lib/exercises/names';
import { toUiExercise } from '$lib/today/backend';
import { findLastTime } from '$lib/today/lastTime';
import { createId } from '$lib/utils/id';
import { get } from 'svelte/store';
import { hydrateOfflineState, persistInProgressSession, setOffline } from '../../offline';
import type { TodayState } from '../../state';
import { getErrorMessage, isNetworkFailure, makeLocalNumericId } from '../../utils';
import type { ExerciseSeedOptions, LastTime, SeedSet } from '../types';
import { trackingFieldsSetting } from '$lib/today/tracking';

function lastTimeFrom({ session_start, exercise, sets }: LastExerciseData): LastTime {
	const ui = toUiExercise(exercise, sets);
	return {
		startedAt: session_start,
		notes: ui.notes,
		sets: ui.sets,
		settings: ui.settings,
		tracksReps: ui.tracksReps,
		tracksTime: ui.tracksTime,
		tracksWeight: ui.tracksWeight,
		perSideWeight: ui.perSideWeight,
		splitWeight: ui.splitWeight
	};
}

export type ExerciseCoreActions = {
	getLastTimeForExercise: (name: string) => LastTime | undefined;
	loadLastTimeForExercise: (
		name: string,
		recent?: import('$lib/today/types').UiSession[]
	) => Promise<void>;
	addExercise: (name: string, options?: ExerciseSeedOptions, seedSets?: SeedSet[]) => Promise<void>;
	removeExercise: (exerciseId: number) => Promise<void>;
};

export function createExerciseCoreActions(args: {
	state: TodayState;
	addSet: (
		exerciseId: number,
		reps: number,
		weight: number,
		weightLeft?: number,
		weightRight?: number,
		durationSeconds?: number
	) => Promise<unknown>;
	refreshFromBackend: () => Promise<void>;
}): ExerciseCoreActions {
	const { state, addSet, refreshFromBackend } = args;

	function getLastTimeForExercise(name: string): LastTime | undefined {
		return findLastTime(name, get(state.recentSessions), get(state.lastTimeByExercise));
	}

	// Answers restored from the device are usable while a fresh lookup runs.
	let requested = new Set<string>();
	state.offlineMode.subscribe((offline) => {
		if (offline) requested = new Set<string>();
	});
	state.currentSession.subscribe((session) => {
		if (!session) requested = new Set<string>();
	});
	async function loadLastTimeForExercise(name: string, recent = get(state.recentSessions)) {
		const trimmed = name.trim();
		if (!trimmed || get(state.offlineMode)) return;

		// Already covered by the recent-sessions cache, or already fetched.
		const inRecent = recent.some((session) =>
			session.exercises.some((e) => sameExercise(e.name, trimmed))
		);
		const key = nameKey(trimmed);
		if (inRecent || requested.has(key)) return;
		const batch = requested;
		requested.add(key);
		const activeSessionId = get(state.currentSession)?.id;

		try {
			// Exclude the active workout so "last time" always means a prior session,
			// never the in-progress exercise the user is currently logging.

			const data = await getLastExerciseData(trimmed, {
				excludeWorkoutId:
					activeSessionId != null && activeSessionId > 0 ? activeSessionId : undefined
			});
			if (batch !== requested || get(state.currentSession)?.id !== activeSessionId) return;
			const last = data ? lastTimeFrom(data) : null;
			state.lastTimeByExercise.update((current) => ({ ...current, [key]: last }));
		} catch {
			// A failed refresh leaves the previous answer usable.
		}
	}

	async function addExercise(name: string, options?: ExerciseSeedOptions, seedSets?: SeedSet[]) {
		const session = get(state.currentSession);
		if (!session) return;
		const trimmed = name.trim();
		if (!trimmed) return;

		state.error.set(null);

		try {
			// Pull in the most recent prior session (any time it was done) so
			// settings, weight modes, and tracking carry over even for exercises
			// that are not in the recent-sessions cache.
			if (!getLastTimeForExercise(trimmed)) {
				await loadLastTimeForExercise(trimmed);
			}
			const last = getLastTimeForExercise(trimmed);
			const startIso = new Date().toISOString();
			const perSideWeight = options?.perSideWeight ?? last?.perSideWeight ?? false;
			const requestedSplit = options?.splitWeight ?? last?.splitWeight ?? false;
			const splitWeight = perSideWeight ? requestedSplit : false;
			const settings =
				options?.settings ?? last?.settings.map((s) => ({ key: s.key, value: s.value })) ?? [];
			const trackingFields = {
				reps: options?.tracksReps ?? last?.tracksReps ?? true,
				time: options?.tracksTime ?? last?.tracksTime ?? false,
				weight: options?.tracksWeight ?? last?.tracksWeight ?? true
			};
			const persistedSettings = [...settings, trackingFieldsSetting(trackingFields)];

			if (get(state.offlineMode) || session.id < 0) {
				const localExerciseId = makeLocalNumericId();
				const newExercise = {
					id: localExerciseId,
					name: trimmed,
					notes: options?.notes?.trim() ?? '',
					startedAt: startIso,
					endedAt: startIso,
					status: 'active' as const,
					perSideWeight,
					splitWeight,
					tracksReps: trackingFields.reps,
					tracksTime: trackingFields.time,
					tracksWeight: trackingFields.weight,
					settings: settings.map((s) => ({
						id: createId('setting'),
						key: s.key,
						value: s.value
					})),
					sets: []
				};

				// Merge into the live store rather than overwriting a pre-await snapshot,
				// so concurrent edits (notes/settings/sets) survive (F-HIGH-1).
				state.currentSession.update((current) => {
					if (!current) return current;
					if (current.exercises.some((e) => e.id === newExercise.id)) return current;
					return { ...current, exercises: [...current.exercises, newExercise] };
				});
				state.exerciseQuery.set('');
				await persistInProgressSession(state);

				if (seedSets?.length) {
					for (const s of seedSets) {
						await addSet(
							newExercise.id,
							s.reps,
							s.weight,
							s.weightLeft,
							s.weightRight,
							s.durationSeconds
						);
					}
				}
				return;
			}

			state.loading.set(true);
			const created = await createExercise(session.id, {
				exercise_type: trimmed,
				start_time: startIso,
				notes: options?.notes?.trim() || undefined,
				per_side_weight: perSideWeight,
				split_weight: splitWeight,
				settings: settings.length
					? persistedSettings.map((s) => ({ key: s.key, value: s.value }))
					: [trackingFieldsSetting(trackingFields)]
			});

			if (created.exercise_type && !sameExercise(created.exercise_type, trimmed))
				void loadLastTimeForExercise(created.exercise_type);
			const newExercise = {
				id: created.id,
				name: created.exercise_type ?? trimmed,
				notes: options?.notes?.trim() ?? '',
				startedAt: startIso,
				endedAt: startIso,
				status: 'active' as const,
				perSideWeight,
				splitWeight,
				tracksReps: trackingFields.reps,
				tracksTime: trackingFields.time,
				tracksWeight: trackingFields.weight,
				settings: settings.map((s) => ({
					id: createId('setting'),
					key: s.key,
					value: s.value
				})),
				sets: []
			};

			// Merge into the live store rather than overwriting a pre-await snapshot,
			// so concurrent edits (notes/settings/sets) survive (F-HIGH-1).
			state.currentSession.update((current) => {
				if (!current) return current;
				if (current.exercises.some((e) => e.id === newExercise.id)) return current;
				return { ...current, exercises: [...current.exercises, newExercise] };
			});

			state.exerciseQuery.set('');

			if (seedSets?.length) {
				for (const s of seedSets) {
					await addSet(
						newExercise.id,
						s.reps,
						s.weight,
						s.weightLeft,
						s.weightRight,
						s.durationSeconds
					);
				}
			}
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state);
				await persistInProgressSession(state);
				await addExercise(trimmed, options, seedSets);
			} else {
				state.error.set(getErrorMessage(e));
			}
		} finally {
			state.loading.set(false);
		}
	}

	async function removeExercise(exerciseId: number) {
		const session = get(state.currentSession);
		if (!session) return;
		state.error.set(null);

		try {
			if (get(state.offlineMode) || session.id < 0) {
				state.currentSession.update((current) =>
					current
						? { ...current, exercises: current.exercises.filter((e) => e.id !== exerciseId) }
						: current
				);
				if (exerciseId > 0) {
					// Derive the deleted-id list from the record at write time so an
					// overlapping persist cannot clobber this deletion (F-MED-3).
					await persistInProgressSession(state, (existing) => {
						const prev = existing?.deleted_server_exercise_ids ?? [];
						return {
							deleted_server_exercise_ids: Array.from(new Set([...prev, exerciseId]))
						};
					});
				} else {
					await persistInProgressSession(state);
				}
				return;
			}

			state.loading.set(true);
			await cancelExercise(exerciseId);
			// Merge into the live store rather than overwriting a pre-await snapshot (F-HIGH-1).
			state.currentSession.update((current) =>
				current
					? { ...current, exercises: current.exercises.filter((e) => e.id !== exerciseId) }
					: current
			);
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state);
				await persistInProgressSession(state);
				await hydrateOfflineState(state);
			} else {
				state.error.set(getErrorMessage(e));
				await refreshFromBackend();
			}
		} finally {
			state.loading.set(false);
		}
	}

	return {
		getLastTimeForExercise,
		loadLastTimeForExercise,
		addExercise,
		removeExercise
	};
}
