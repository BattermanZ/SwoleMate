import { getWorkout, getWorkouts } from '$lib/api';
import { kvSet } from '$lib/offline/storage';
import { saveOfflineSession } from '$lib/offline/todaySessions';
import { sessionCounts } from '$lib/sessions/facts';
import { toUiSession, workoutIsActive } from '$lib/today/backend';
import { serverMadeThisSession } from '$lib/today/planStart';
import { get } from 'svelte/store';
import {
	findInProgressOffline,
	getRecentSessionsStorageKey,
	hydrateOfflineState,
	refreshPendingSyncCount,
	setOffline
} from '../offline';
import type { TodayState } from '../state';
import { getErrorMessage, isNetworkFailure } from '../utils';
import { resetLocalSessionUi } from './shared';

export async function refreshFromBackend(state: TodayState) {
	state.loading.set(true);
	state.error.set(null);

	try {
		const workouts = await getWorkouts();
		const active = workouts.find((w) => workoutIsActive(w) && w.id != null);

		if (active?.id != null) {
			const data = await getWorkout(active.id);
			let next = toUiSession(data.workout, data.exercises, data.plan);
			// If there are unsynced offline edits to this server-started session,
			// prefer them: the offline copy is the server session plus local edits,
			// so a refresh (e.g. a tab remount) must not overwrite it and silently
			// discard the edits. syncOne deletes the offline record once pushed, so
			// this only fires while edits are genuinely pending.
			const offlineEdited = await findInProgressOffline();
			// A start from a plan whose answer never came: the server made this
			// session and the device began the same one itself. Showing the
			// server's empty one would hide what was logged since. The device now
			// notes which session of the server it is, so that what it logged goes
			// into that one.
			const startedHere = offlineEdited?.session && serverMadeThisSession(offlineEdited, data);
			if (offlineEdited && startedHere) {
				await saveOfflineSession({
					...offlineEdited,
					server_workout_id: active.id,
					updated_at: new Date().toISOString()
				});
			}
			if (
				offlineEdited?.session &&
				(startedHere || (offlineEdited.server_workout_id ?? offlineEdited.session.id) === active.id)
			) {
				// The plan is the server's once it holds the session: the device's
				// edits never change it, and its own copy may be an older one.
				const plan = data.plan ?? offlineEdited.session.plan;
				next = { ...offlineEdited.session, ...(plan ? { plan } : {}) };
				state.notice.set('Local changes pending sync.');
			}
			state.currentSession.set(next);
			state.sessionNotes.set(next.notes);
			state.openExerciseIds.set(
				next.exercises
					.filter((exercise) => exercise.status !== 'done')
					.map((exercise) => exercise.id)
			);
		} else {
			const offlineInProgress = await findInProgressOffline();
			if (offlineInProgress?.session) {
				const offlineSessionId =
					offlineInProgress.server_workout_id ?? offlineInProgress.session.id;
				// The server workout for this offline record exists but is no longer
				// active — it was completed on another device. The offline record only
				// exists because it carries unsynced local edits, so deleting it here
				// silently dropped those edits (F-MED-5). Keep it (still counted as
				// pending) so reconnect's syncOne can replay the edits, and surface a
				// conflict notice instead of discarding data.
				const completedElsewhere =
					offlineSessionId > 0 && workouts.some((w) => w.id === offlineSessionId);
				state.currentSession.set(offlineInProgress.session);
				state.sessionNotes.set(offlineInProgress.session.notes);
				state.openExerciseIds.set(
					offlineInProgress.session.exercises
						.filter((exercise) => exercise.status !== 'done')
						.map((exercise) => exercise.id)
				);
				state.notice.set(
					completedElsewhere
						? 'This workout was completed on another device. Your unsynced changes are kept and will sync.'
						: 'Local session in progress. You can keep logging and sync later.'
				);
			} else {
				state.currentSession.set(null);
				state.sessionNotes.set('');
				state.openExerciseIds.set([]);
			}
		}

		// The past sessions are the ones that count: one the app closed with
		// nothing logged has nothing to recall.
		const completed = workouts.filter((w) => w.id != null && sessionCounts(w)).slice(0, 2);
		const recent = await Promise.all(completed.map((w) => getWorkout(w.id!)));
		const nextRecent = recent.map((d) => toUiSession(d.workout, d.exercises));
		state.recentSessions.set(nextRecent);
		void kvSet(getRecentSessionsStorageKey(), nextRecent);

		resetLocalSessionUi(state);
		state.offlineMode.set(false);
		await refreshPendingSyncCount(state);
		if (get(state.pendingSyncCount) && !get(state.notice)) {
			state.notice.set('Offline changes pending sync.');
		}
		if (!get(state.pendingSyncCount) && !get(state.currentSession)) {
			state.notice.set(null);
		}
	} catch (e) {
		if (isNetworkFailure(e)) {
			if (!get(state.offlineMode)) setOffline(state);
			state.error.set(null);
			await hydrateOfflineState(state);
		} else {
			state.error.set(getErrorMessage(e));
		}
	} finally {
		state.loading.set(false);
	}
}
