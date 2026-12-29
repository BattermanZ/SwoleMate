import { getWorkout, getWorkouts, saveWorkoutNotes } from '$lib/api';
import { kvSet } from '$lib/offline/storage';
import { saveOfflineSession } from '$lib/offline/todaySessions';
import { canResume, closedByApp, sessionCounts } from '$lib/sessions/facts';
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
import { restTimer } from '$lib/rest/restTimer.svelte';
import type { TodayState } from '../state';
import { getErrorMessage, isNetworkFailure } from '../utils';
import { resetLocalSessionUi } from './shared';

const continuing = 'The app closed this session during your break. Log a set to continue.';
const finished = 'This session was closed. Start a new session to keep logging.';

// Check only the displayed session. Rebuilding the page on every check would
// reset the exercise and notes someone is typing.
export async function checkClosure(state: TodayState) {
	const current = get(state.currentSession);
	if (!current || current.id <= 0 || get(state.loading) || get(state.offlineMode)) return;
	try {
		const { workout } = await getWorkout(current.id);
		if (get(state.currentSession) !== current || get(state.loading) || get(state.offlineMode))
			return;
		if (workoutIsActive(workout)) {
			if (get(state.notice) === continuing) state.notice.set(null);
		} else if (canResume(workout)) {
			state.notice.set(continuing);
		} else {
			const notes = get(state.endModalOpen) ? get(state.endNotes) : current.notes;
			if (current.notesEdited || notes !== current.notes) {
				try {
					await saveWorkoutNotes(current.id, notes);
				} catch (e) {
					state.error.set(getErrorMessage(e));
					return;
				}
				if (
					get(state.currentSession) !== current ||
					(get(state.endModalOpen) && get(state.endNotes) !== notes)
				)
					return;
			}
			resetLocalSessionUi(state);
			state.currentSession.set(null);
			restTimer.end();
			state.notice.set(finished);
		}
	} catch {
		// A failed check tells us nothing about whether training ended.
	}
}

export async function refreshFromBackend(state: TodayState) {
	state.loading.set(true);
	state.error.set(null);

	try {
		const workouts = await getWorkouts();
		const active =
			workouts.find((w) => workoutIsActive(w) && w.id != null) ??
			(workouts[0] && canResume(workouts[0]) ? workouts[0] : undefined);

		const data = active?.id != null ? await getWorkout(active.id) : null;
		if (active?.id != null && data && (workoutIsActive(data.workout) || canResume(data.workout))) {
			let next = toUiSession(data.workout, data.exercises, data.plan);
			if (canResume(data.workout)) {
				next.endedAt = undefined;
				state.notice.set(continuing);
			} else if (get(state.notice) === continuing || get(state.notice) === finished) {
				state.notice.set(null);
			}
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
				state.currentSession.set(completedElsewhere ? null : offlineInProgress.session);
				state.sessionNotes.set(offlineInProgress.session.notes);
				state.notice.set(
					completedElsewhere
						? 'This session was closed. Your unsynced changes are kept and will sync.'
						: 'Local session in progress. You can keep logging and sync later.'
				);
			} else {
				state.currentSession.set(null);
				// Neither the server nor the device has a session: it was ended or
				// deleted elsewhere, and its rest goes with it.
				restTimer.end();
				state.sessionNotes.set('');
			}
		}

		// The past sessions are the ones that count: one the app closed with
		// nothing logged has nothing to recall.
		const completed = workouts
			.filter((w) => w.id != null && w.id !== get(state.currentSession)?.id && sessionCounts(w))
			.slice(0, 2);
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
			state.notice.set(active || (workouts[0] && closedByApp(workouts[0])) ? finished : null);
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
