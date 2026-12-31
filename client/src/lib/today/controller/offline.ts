import type { CreatedExercise } from '$lib/api';
import { readHistory, type History } from './runningHistory';
import { kvGet } from '$lib/offline/storage';
import {
	deleteOfflineSession,
	listOfflineSessions,
	loadOfflineSession,
	saveOfflineSession,
	sessionKeyForId,
	type OfflineSessionRecord
} from '$lib/offline/todaySessions';
import type { CreateSetRequest, SessionPlan, Set } from '$lib/types';
import type { UiSession } from '$lib/today/types';
import { toSetRequest } from '$lib/today/backend';
import { trackingFieldsSetting } from '$lib/today/tracking';
import { scopedKey } from '$lib/auth/scope';
import { get, type Writable } from 'svelte/store';

export const RECENT_SESSIONS_KEY = 'offline.today.recentSessions';

function recentSessionsKey(): string {
	return scopedKey(RECENT_SESSIONS_KEY);
}

export function getRecentSessionsStorageKey(): string {
	return recentSessionsKey();
}

export type OfflineStoreAccess = {
	lastTimeByExercise?: Writable<History>;
	currentSession: Writable<UiSession | null>;
	recentSessions: Writable<UiSession[]>;
	sessionNotes: Writable<string>;
	notice: Writable<string | null>;
	offlineMode: Writable<boolean>;
	pendingSyncCount: Writable<number>;
};

export function setOffline(
	access: Pick<OfflineStoreAccess, 'offlineMode' | 'notice'>,
	message?: string
) {
	access.offlineMode.set(true);
	access.notice.set(
		message ?? 'Offline mode: changes are saved on this device and will sync later.'
	);
}

export async function refreshPendingSyncCount(
	access: Pick<OfflineStoreAccess, 'pendingSyncCount'>
): Promise<number> {
	const sessions = await listOfflineSessions().catch(() => []);
	const count = sessions.filter(
		(r) =>
			r.cancel_workout ||
			r.status === 'pending_sync' ||
			// A partially sent session still needs replay after a reload.
			(r.status === 'in_progress' && r.session.id < 0) ||
			// Server-started session edited while offline. Its record only exists
			// when there are unsynced local edits (it is deleted by syncOne once
			// pushed), so counting it ensures reconnect triggers a sync instead of
			// silently dropping the edits on the next refresh.
			(r.status === 'in_progress' && r.session.id > 0 && Boolean(r.server_workout_id))
	).length;
	access.pendingSyncCount.set(count);
	return count;
}

export async function findInProgressOffline(): Promise<OfflineSessionRecord | null> {
	const records = await listOfflineSessions().catch(() => []);
	return records.find((r) => r.status === 'in_progress') ?? null;
}

export async function hydrateOfflineState(access: OfflineStoreAccess) {
	await refreshPendingSyncCount(access);

	const cachedRecent = await kvGet<UiSession[]>(recentSessionsKey()).catch(() => null);
	if (cachedRecent?.length) access.recentSessions.set(cachedRecent);

	const inProgress = await findInProgressOffline();
	const cached = access.lastTimeByExercise ? await readHistory() : null;
	const session = inProgress?.session ?? (get(access.offlineMode) ? cached?.session : null);
	if (!get(access.currentSession) && session) {
		if (cached?.session.id === session.id) access.lastTimeByExercise?.set(cached.history);
		access.currentSession.set(session);
		access.sessionNotes.set(session.notes);
	}
}

// `extra` may be a plain patch or a function that derives the patch from the
// record as it exists at write time. The functional form is required for
// merge-only fields (deleted ids, id map): computing them from a value read
// outside the critical section reintroduces the very race we serialize against.
type PersistExtra =
	| Partial<OfflineSessionRecord>
	| ((existing: OfflineSessionRecord | null) => Partial<OfflineSessionRecord>);

// Single-flight queue: overlapping persists (e.g. the fire-and-forget offline
// handler racing a removeExercise persist) must not interleave their
// load-then-save, or the later save clobbers the earlier one's merge-only
// fields. Chaining forces each read-modify-write to run to completion before the
// next begins (F-MED-3).
let persistChain: Promise<void> = Promise.resolve();

export function persistInProgressSession(
	access: Pick<OfflineStoreAccess, 'currentSession' | 'pendingSyncCount'>,
	extra?: PersistExtra
): Promise<void> {
	const run = persistChain.then(() => persistInProgressSessionInner(access, extra));
	// Keep the chain alive even if one write throws, so a single failure does not
	// wedge every subsequent persist.
	persistChain = run.catch(() => undefined);
	return run;
}

async function persistInProgressSessionInner(
	access: Pick<OfflineStoreAccess, 'currentSession' | 'pendingSyncCount'>,
	extra?: PersistExtra
) {
	const session = get(access.currentSession);
	if (!session) return;
	const key = sessionKeyForId(session.id);
	const existing = await loadOfflineSession(key).catch(() => null);
	const resolvedExtra = typeof extra === 'function' ? extra(existing) : extra;
	const record: OfflineSessionRecord = {
		key,
		status: 'in_progress',
		updated_at: new Date().toISOString(),
		session,
		server_workout_id: existing?.server_workout_id ?? (session.id > 0 ? session.id : undefined),
		server_exercise_ids_by_local: existing?.server_exercise_ids_by_local ?? {},
		deleted_server_exercise_ids: existing?.deleted_server_exercise_ids ?? [],
		cancel_workout: existing?.cancel_workout,
		...resolvedExtra
	};
	await saveOfflineSession(record);
	await refreshPendingSyncCount(access);
}

export type SyncApi = {
	savedName?: (localId: number, name: string) => void;
	saveWorkoutNotes?: (id: number, notes: string) => Promise<void>;
	cancelExercise: (id: number) => Promise<void>;
	cancelWorkout: (id: number) => Promise<void>;
	createExercise: (
		workoutId: number,
		exercise: {
			exercise_type: string;
			start_time: string;
			notes?: string;
			per_side_weight: boolean;
			split_weight: boolean;
			settings?: Array<{ key: string; value: string }>;
		},
		idempotencyKey?: string
	) => Promise<CreatedExercise>;
	createWorkout: (
		workout: {
			date: string;
			start_time: string;
			notes?: string;
			timezone_offset_minutes?: number;
			plan?: SessionPlan;
		},
		idempotencyKey?: string
	) => Promise<{ id: number }>;
	endExercise: (
		id: number,
		payload: {
			end_time: string;
			notes?: string;
			per_side_weight: boolean;
			split_weight: boolean;
			settings: Array<{ key: string; value: string }>;
		}
	) => Promise<void>;
	endWorkout: (
		id: number,
		payload: {
			end_time: string;
			notes?: string;
			feedback: '😊' | '😐' | '😞';
		}
	) => Promise<void>;
	replaceSets: (exerciseId: number, sets: CreateSetRequest[]) => Promise<Set[]>;
};

export async function syncOne(record: OfflineSessionRecord, api: SyncApi) {
	if (record.cancel_workout) {
		const id = record.server_workout_id ?? (record.session.id > 0 ? record.session.id : undefined);
		if (id) await api.cancelWorkout(id);
		await deleteOfflineSession(record.key);
		return;
	}

	const cardIds = new Map<number, number>();
	let workoutId =
		record.server_workout_id ?? (record.session.id > 0 ? record.session.id : undefined);
	const exerciseMap = record.server_exercise_ids_by_local ?? {};

	// Persist mapping progress so that a failure mid-replay (likely, since we just
	// regained connectivity) resumes from where it stopped rather than restarting
	// — restarting would re-run createWorkout/createExercise and duplicate data.
	const checkpoint = async () => {
		await saveOfflineSession({
			...record,
			server_workout_id: workoutId,
			server_exercise_ids_by_local: exerciseMap,
			updated_at: new Date().toISOString()
		});
	};

	if (!workoutId) {
		// Stable key derived from the offline session's local (negative) id so a
		// retried create after a lost response is deduped, not duplicated (F-HIGH-3).
		const created = await api.createWorkout(
			{
				date: record.session.startedAt,
				start_time: record.session.startedAt,
				notes: record.session.notes.trim() || undefined,
				timezone_offset_minutes: record.session.timezoneOffsetMinutes,
				// A session started from a plan with no connection brings the copy
				// it took at the start.
				...(record.session.plan ? { plan: record.session.plan } : {})
			},
			`w:${record.session.id}`
		);
		workoutId = created.id;
		await checkpoint();
	}

	for (const ex of record.session.exercises) {
		let exerciseId = ex.id > 0 ? ex.id : exerciseMap[ex.id];
		if (!exerciseId) {
			const created = await api.createExercise(
				workoutId,
				{
					exercise_type: ex.name,
					start_time: ex.startedAt,
					notes: ex.notes.trim() || undefined,
					per_side_weight: ex.perSideWeight,
					split_weight: ex.splitWeight,
					settings: ex.settings.length
						? [
								...ex.settings.map((s) => ({ key: s.key, value: s.value })),
								trackingFieldsSetting({
									reps: ex.tracksReps ?? true,
									time: ex.tracksTime ?? false,
									weight: ex.tracksWeight ?? true
								})
							]
						: [
								trackingFieldsSetting({
									reps: ex.tracksReps ?? true,
									time: ex.tracksTime ?? false,
									weight: ex.tracksWeight ?? true
								})
							]
				},
				// Stable key from the exercise's local (negative) id (F-HIGH-3).
				`e:${ex.id}`
			);
			exerciseId = created.id;
			exerciseMap[ex.id] = created.id;
			if (created.exercise_type) {
				ex.name = created.exercise_type;
				api.savedName?.(ex.id, ex.name);
			}
			await checkpoint();
		}

		// Each set goes with the time it was logged, which may be days ago.
		const stored = await api.replaceSets(exerciseId, ex.sets.map(toSetRequest));
		stored.forEach((set, index) => {
			const original = ex.sets[index];
			if (set.id != null && original) cardIds.set(set.id, original.id);
		});

		const endTime =
			ex.status === 'done'
				? ex.endedAt
				: record.session.endedAt
					? record.session.endedAt
					: ex.endedAt;
		await api.endExercise(exerciseId, {
			end_time: endTime,
			notes: ex.notes.trim() || undefined,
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
	}

	if (record.deleted_server_exercise_ids?.length) {
		for (const id of record.deleted_server_exercise_ids) {
			await api.cancelExercise(id);
		}
	}

	if (record.status === 'pending_sync' && record.end_mood && record.session.endedAt) {
		await api.endWorkout(workoutId, {
			end_time: record.session.endedAt,
			notes: record.end_notes?.trim() || undefined,
			feedback: record.end_mood
		});
		await deleteOfflineSession(record.key);
		return;
	}

	if (record.session.notesEdited && (record.session.id > 0 || record.server_workout_id)) {
		if (!api.saveWorkoutNotes) throw new Error('Cannot save the session note.');
		await api.saveWorkoutNotes(workoutId, record.session.notes);
	}

	// Once every write is acknowledged, both kinds of session live on the server.
	await deleteOfflineSession(record.key);
	const names = new Map(record.session.exercises.map((ex) => [ex.id, ex.name]));
	return { cardIds, exerciseMap, workoutId, names };
}
