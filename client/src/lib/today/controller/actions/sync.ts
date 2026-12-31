import { checkClosure } from './backend';
import { inOrder } from './exercise/setWrites';
import {
	cancelExercise,
	cancelWorkout,
	createExercise,
	createWorkout,
	endExercise,
	endWorkout,
	saveWorkoutNotes,
	replaceSets
} from '$lib/api';
import { refreshHeldPlans } from '$lib/offline/plans';
import { syncRestTimes } from '$lib/rest/restTimes';
import { listOfflineSessions } from '$lib/offline/todaySessions';
import { get } from 'svelte/store';
import {
	hydrateOfflineState,
	persistInProgressSession,
	refreshPendingSyncCount,
	setOffline,
	syncOne
} from '../offline';
import type { TodayState } from '../state';
import { getErrorMessage, isNetworkFailure } from '../utils';

export type SyncActions = {
	syncPendingSessions: () => Promise<void>;
	start: () => () => void;
};

// Module-level guard: flaky connectivity fires online/offline/online in quick
// succession, and each `online` invokes syncPendingSessions. Two concurrent runs
// would both list and re-create the same offline records, duplicating workouts on
// the server. A single in-flight run short-circuits the rest.
let isSyncing = false;

export function createSyncActions(args: {
	state: TodayState;
	refreshFromBackend: () => Promise<void>;
	hydrateExerciseLibrary: () => Promise<void>;
}) {
	const { state, refreshFromBackend, hydrateExerciseLibrary } = args;

	async function syncPendingSessions() {
		if (isSyncing) return;
		isSyncing = true;
		try {
			await inOrder(state, 'sync', replay);
		} finally {
			isSyncing = false;
		}
	}
	async function replay() {
		const cardIds = new Map<number, number>();
		state.error.set(null);
		state.notice.set('Syncing offline changes…');

		try {
			const records = await listOfflineSessions();
			if (!records.length) {
				state.notice.set(null);
				return;
			}

			state.loading.set(true);
			let skipped = 0;
			for (const record of records) {
				try {
					const ids = await syncOne(record, {
						savedName: (localId, name) => {
							// Keep the acknowledged name even if the next upload fails.
							state.currentSession.update((session) =>
								session?.id === record.session.id
									? {
											...session,
											exercises: session.exercises.map((ex) =>
												ex.id === localId ? { ...ex, name } : ex
											)
										}
									: session
							);
						},
						cancelExercise,
						cancelWorkout,
						// Adapt to thread the Idempotency-Key through the fetcher arg (F-HIGH-3).
						createExercise: (workoutId, exercise, idempotencyKey) =>
							createExercise(workoutId, exercise, fetch, idempotencyKey),
						createWorkout: (workout, idempotencyKey) =>
							createWorkout(workout, fetch, idempotencyKey),
						endExercise,
						endWorkout,
						saveWorkoutNotes,
						replaceSets
					});
					if (ids) {
						for (const [server, card] of ids.cardIds) cardIds.set(server, card);
						for (const [local, server] of Object.entries(ids.exerciseMap))
							state.syncedExercises.set(Number(local), server);
						// A second interruption can prevent the refresh. Use the acknowledged
						// numbers immediately, including for a hold waiting in the write queue.
						state.currentSession.update((session) =>
							session?.id === record.session.id
								? {
										...session,
										id: ids.workoutId,
										exercises: session.exercises.map((ex) => ({
											...ex,
											name: ids.names.get(ex.id) ?? ex.name,
											id: ids.exerciseMap[ex.id] ?? ex.id
										}))
									}
								: session
						);
					}
				} catch (e) {
					// A network failure means we've gone offline again — stop the whole
					// run and let the outer catch flip to offline mode.
					if (isNetworkFailure(e)) throw e;
					// Otherwise this is a corrupt / version-skewed record. Skip it so it
					// does not permanently block every OTHER queued session (F-MED-2).
					skipped += 1;
					console.error('Skipping unsyncable offline record', record.key, e);
				}
			}
			await refreshPendingSyncCount(state);
			state.offlineMode.set(false);
			if (skipped > 0) {
				state.error.set(
					`${skipped} offline ${skipped === 1 ? 'session' : 'sessions'} could not be synced and ${
						skipped === 1 ? 'was' : 'were'
					} skipped.`
				);
			}
			state.notice.set(get(state.pendingSyncCount) ? 'Some changes are still pending sync.' : null);
			// The server now holds sessions it did not hold when Today asked where
			// each exercise stands: the answers are asked again.
			state.standings.set({});
			void syncRestTimes();
			await refreshFromBackend();
			// Sync replaces rows too. Match only the exact rows it created.
			if (cardIds.size)
				state.currentSession.update(
					(session) =>
						session && {
							...session,
							exercises: session.exercises.map((ex) => ({
								...ex,
								sets: ex.sets.map((set) => ({ ...set, id: cardIds.get(set.id) ?? set.id }))
							}))
						}
				);
		} catch (e) {
			if (isNetworkFailure(e)) {
				setOffline(state, 'Still offline. Your changes are safe and will sync later.');
			} else {
				state.error.set(getErrorMessage(e));
			}
		} finally {
			state.loading.set(false);
		}
	}

	function start() {
		void hydrateOfflineState(state);
		void refreshFromBackend();
		void hydrateExerciseLibrary();
		// So that a session can start from a plan when the connection is gone.
		void refreshHeldPlans();

		const onOnline = () => {
			if (get(state.pendingSyncCount)) void syncPendingSessions();
			else if (get(state.offlineMode)) void refreshFromBackend();
			void refreshHeldPlans();
		};
		const onOffline = () => {
			setOffline(state);
			void persistInProgressSession(state);
		};
		window.addEventListener('online', onOnline);
		window.addEventListener('offline', onOffline);

		let checking = false;
		const check = async () => {
			if (checking || document.hidden) return;
			checking = true;
			try {
				await checkClosure(state);
			} finally {
				checking = false;
			}
		};
		document.addEventListener('visibilitychange', check);
		window.addEventListener('focus', check);
		const poll = window.setInterval(check, 30000);
		// The strip's clock counts the seconds.
		const timer = window.setInterval(() => state.nowMs.set(Date.now()), 1_000);
		return () => {
			window.clearInterval(timer);
			window.clearInterval(poll);
			document.removeEventListener('visibilitychange', check);
			window.removeEventListener('focus', check);
			window.removeEventListener('online', onOnline);
			window.removeEventListener('offline', onOffline);
		};
	}

	return { syncPendingSessions, start } satisfies SyncActions;
}
