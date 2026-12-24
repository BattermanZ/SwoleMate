import { cancelWorkout, createWorkout, endExercise, endWorkout } from '$lib/api';
import { createDemoSession } from '$lib/mocks/today';
import {
	deleteOfflineSession,
	loadOfflineSession,
	saveOfflineSession,
	sessionKeyForId
} from '$lib/offline/todaySessions';
import { heldPlan } from '$lib/offline/plans';
import { planOfTemplate } from '$lib/today/plan';
import { startPlanSession } from '$lib/today/planStart';
import type { SessionPlan } from '$lib/types';
import type { UiSession } from '$lib/today/types';
import { get } from 'svelte/store';
import {
	hydrateOfflineState,
	persistInProgressSession,
	refreshPendingSyncCount,
	setOffline
} from '../offline';
import type { TodayState } from '../state';
import { getErrorMessage, isNetworkFailure, makeLocalNumericId } from '../utils';
import type { ExerciseSeedOptions, SeedSet } from './types';
import { resetLocalSessionUi } from './shared';
import { trackingFieldsSetting } from '$lib/today/tracking';

export type SessionActions = {
	startSession: (mode: 'empty' | 'demo') => Promise<void>;
	startSessionFromTemplate: (templateId: number) => Promise<void>;
	cancelSession: () => Promise<void>;
	openEndModal: () => void;
	submitEndSession: () => Promise<void>;
};

export function createSessionActions(args: {
	state: TodayState;
	addExercise: (name: string, options?: ExerciseSeedOptions, seedSets?: SeedSet[]) => Promise<void>;
	refreshFromBackend: () => Promise<void>;
}) {
	const { state, addExercise, refreshFromBackend } = args;

	function beginLocalSession(
		sessionId: number,
		startIso: string,
		notes: string,
		plan?: SessionPlan
	) {
		const timezoneOffsetMinutes = new Date(startIso).getTimezoneOffset();
		state.currentSession.set({
			id: sessionId,
			startedAt: startIso,
			timezoneOffsetMinutes,
			notes,
			exercises: [],
			...(plan ? { plan } : {})
		});
		state.sessionNotes.set(notes);
		state.openExerciseIds.set([]);
		resetLocalSessionUi(state);
	}

	async function startSession(mode: 'empty' | 'demo') {
		if (get(state.currentSession)) return;
		state.error.set(null);

		try {
			const demo = mode === 'demo' ? createDemoSession() : null;
			const startIso = demo?.startedAt ?? new Date().toISOString();
			const timezoneOffsetMinutes = new Date(startIso).getTimezoneOffset();

			state.loading.set(true);
			const payload = {
				date: startIso,
				start_time: startIso,
				notes: demo?.notes?.trim() || undefined,
				timezone_offset_minutes: timezoneOffsetMinutes
			};
			const created = await createWorkout(payload);
			beginLocalSession(created.id, startIso, demo?.notes ?? '');

			if (demo) {
				for (const ex of demo.exercises) {
					await addExercise(
						ex.name,
						{
							notes: ex.notes,
							perSideWeight: ex.perSideWeight,
							splitWeight: ex.splitWeight,
							tracksReps: ex.tracksReps,
							tracksTime: ex.tracksTime,
							tracksWeight: ex.tracksWeight,
							settings: ex.settings.map((s) => ({ key: s.key, value: s.value }))
						},
						ex.sets.map((s) => ({
							reps: s.reps,
							weight: s.weight,
							weightLeft: s.weightLeft,
							weightRight: s.weightRight,
							durationSeconds: s.durationSeconds
						}))
					);
				}
			}

			await refreshFromBackend();
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state, 'Offline mode: started a local session (will sync when back online).');
				const demo = mode === 'demo' ? createDemoSession() : null;
				const startIso = demo?.startedAt ?? new Date().toISOString();
				const localId = makeLocalNumericId();
				beginLocalSession(localId, startIso, demo?.notes ?? '');

				if (demo) {
					for (const ex of demo.exercises) {
						await addExercise(
							ex.name,
							{
								notes: ex.notes,
								perSideWeight: ex.perSideWeight,
								splitWeight: ex.splitWeight,
								tracksReps: ex.tracksReps,
								tracksTime: ex.tracksTime,
								tracksWeight: ex.tracksWeight,
								settings: ex.settings.map((s) => ({ key: s.key, value: s.value }))
							},
							ex.sets.map((s) => ({
								reps: s.reps,
								weight: s.weight,
								weightLeft: s.weightLeft,
								weightRight: s.weightRight,
								durationSeconds: s.durationSeconds
							}))
						);
					}
				}

				await persistInProgressSession(state);
			} else {
				state.error.set(getErrorMessage(e));
			}
			await refreshFromBackend();
		} finally {
			state.loading.set(false);
		}
	}

	/**
	 * Starts a session from a plan. The server takes the copy of the plan and
	 * the session is read back from it, so this browser shows what any other
	 * shows. With no connection the session starts on this device, from the copy
	 * of the plan it holds, and brings that copy to the server when it is sent.
	 */
	async function startSessionFromTemplate(templateId: number) {
		if (get(state.currentSession)) return;
		state.error.set(null);
		state.loading.set(true);

		const startIso = new Date().toISOString();
		// The id the session gets if it has to start on this device. The start
		// carries it as its key: when only the answer is lost, the session sent
		// later is the one the server already made.
		const localId = makeLocalNumericId();

		try {
			const created = await startPlanSession(templateId, startIso, `w:${localId}`);
			// Shown at once, so that a connection lost right now does not leave
			// Today without the session the server just started. Until the
			// server's copy of the plan is read, the one this device holds stands in.
			const held = await heldPlan(templateId);
			beginLocalSession(created.id, startIso, '', held ? planOfTemplate(held) : undefined);
			await refreshFromBackend();
		} catch (e) {
			if (!isNetworkFailure(e)) {
				// Refused, most often because a session already runs, started on
				// another device. Today reads the server again so that session
				// shows, then says why nothing started.
				const refusal = getErrorMessage(e);
				await refreshFromBackend();
				state.error.set(refusal);
				return;
			}
			const held = await heldPlan(templateId);
			if (!held) {
				state.error.set('This template is not on this device yet. Connect to start from it.');
				return;
			}
			setOffline(state, 'Offline mode: started a local session (will sync when back online).');
			beginLocalSession(localId, startIso, '', planOfTemplate(held));
			await persistInProgressSession(state);
		} finally {
			state.loading.set(false);
		}
	}

	async function cancelSession() {
		const session = get(state.currentSession);
		if (!session) return;
		state.error.set(null);

		try {
			if (get(state.offlineMode) || session.id < 0) {
				const key = sessionKeyForId(session.id);
				const existing = await loadOfflineSession(key).catch(() => null);
				if (existing?.server_workout_id) {
					await saveOfflineSession({
						...existing,
						status: 'pending_sync',
						cancel_workout: true,
						updated_at: new Date().toISOString()
					});
				} else {
					await deleteOfflineSession(key).catch(() => undefined);
				}
				state.currentSession.set(null);
				state.sessionNotes.set('');
				state.openExerciseIds.set([]);
				resetLocalSessionUi(state);
				await refreshPendingSyncCount(state);
				state.notice.set('Session canceled locally.');
				return;
			}

			state.loading.set(true);
			await cancelWorkout(session.id);
			const cancelKey = sessionKeyForId(session.id);
			await deleteOfflineSession(cancelKey).catch(() => undefined);
			state.currentSession.set(null);
			state.sessionNotes.set('');
			state.openExerciseIds.set([]);
			resetLocalSessionUi(state);
			await refreshFromBackend();
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state);
				await persistInProgressSession(state);
				await hydrateOfflineState(state);
			} else {
				state.error.set(getErrorMessage(e));
			}
		} finally {
			state.loading.set(false);
		}
	}

	function openEndModal() {
		const session = get(state.currentSession);
		if (!session) return;
		state.endNotes.set(get(state.sessionNotes));
		state.endMood.set(null);
		state.endModalOpen.set(true);
	}

	async function submitEndSession() {
		const session = get(state.currentSession);
		const mood = get(state.endMood);
		if (!session || !mood) return;
		state.error.set(null);

		// Persist a completed, replayable end record (status 'pending_sync' WITH
		// mood / notes / endedAt) and clear the live UI. Shared by the offline branch
		// and the online path's network-failure fallback so a drop mid-end never
		// loses the entered mood/notes or leaves the workout un-ended: syncOne's
		// endWorkout branch fires on reconnect only for such a record
		// (F-HIGH-2 / F-MED-1 / F-MED-6).
		async function persistPendingEnd(endedAt: string) {
			const endedExercises = session!.exercises.map((e) =>
				e.status === 'done' ? e : { ...e, status: 'done' as const, endedAt }
			);
			const ended: UiSession = { ...session!, endedAt, mood: mood!, exercises: endedExercises };
			state.currentSession.set(null);
			state.sessionNotes.set('');
			state.openExerciseIds.set([]);
			resetLocalSessionUi(state);

			const key = sessionKeyForId(session!.id);
			const existing = await loadOfflineSession(key).catch(() => null);
			await saveOfflineSession({
				key,
				status: 'pending_sync',
				updated_at: new Date().toISOString(),
				session: ended,
				end_mood: mood!,
				end_notes: get(state.endNotes).trim() || undefined,
				// A server-started session keeps its id so reconnect ends the existing
				// workout instead of creating a duplicate.
				server_workout_id:
					existing?.server_workout_id ?? (session!.id > 0 ? session!.id : undefined),
				server_exercise_ids_by_local: existing?.server_exercise_ids_by_local ?? {},
				deleted_server_exercise_ids: existing?.deleted_server_exercise_ids ?? []
			});
			await refreshPendingSyncCount(state);
		}

		try {
			const endedAt = new Date().toISOString();

			if (get(state.offlineMode) || session.id < 0) {
				await persistPendingEnd(endedAt);
				setOffline(state, 'Saved locally. Sync when you’re back online.');
				state.endModalOpen.set(false);
				return;
			}

			state.loading.set(true);
			await Promise.all(
				session.exercises
					.filter((e) => e.status !== 'done')
					.map((e) =>
						endExercise(e.id, {
							end_time: endedAt,
							notes: e.notes || undefined,
							per_side_weight: e.perSideWeight,
							split_weight: e.splitWeight,
							settings: [
								...e.settings.map((s) => ({ key: s.key, value: s.value })),
								trackingFieldsSetting({
									reps: e.tracksReps ?? true,
									time: e.tracksTime ?? false,
									weight: e.tracksWeight ?? true
								})
							]
						})
					)
			);

			await endWorkout(session.id, {
				end_time: endedAt,
				notes: get(state.endNotes).trim() || undefined,
				feedback: mood
			});

			const endKey = sessionKeyForId(session.id);
			await deleteOfflineSession(endKey).catch(() => undefined);
			state.currentSession.set(null);
			state.sessionNotes.set('');
			state.openExerciseIds.set([]);
			resetLocalSessionUi(state);
			await refreshFromBackend();
		} catch (e) {
			if (isNetworkFailure(e)) {
				// The end request dropped mid-flight. Preserve the entered mood/notes and
				// mark the workout completed-pending so reconnect actually ends it,
				// rather than persisting a bare in_progress record that loses the mood
				// and leaves the workout un-ended forever (F-HIGH-2 / F-MED-1 / F-MED-6).
				await persistPendingEnd(new Date().toISOString());
				setOffline(state, 'Saved locally. Sync when you’re back online.');
				state.endModalOpen.set(false);
			} else {
				state.error.set(getErrorMessage(e));
			}
		} finally {
			state.loading.set(false);
		}
	}

	return {
		startSession,
		startSessionFromTemplate,
		cancelSession,
		openEndModal,
		submitEndSession
	} satisfies SessionActions;
}
