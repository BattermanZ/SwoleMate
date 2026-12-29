import { createSyncActions } from '$lib/today/controller/actions/sync';
vi.mock('$lib/rest/restTimes', () => ({ syncRestTimes: vi.fn() }));
import { get } from 'svelte/store';
import { beforeEach, expect, it, vi } from 'vitest';
import { createTodayState } from '$lib/today/controller/state';
import { refreshFromBackend } from '$lib/today/controller/actions/backend';
import { createExerciseSetActions } from '$lib/today/controller/actions/exercise/sets';
import { createExerciseSettingsActions } from '$lib/today/controller/actions/exercise/settings';
import { createExerciseWeightModeActions } from '$lib/today/controller/actions/exercise/weightModes';
import { syncOne, type SyncApi } from '$lib/today/controller/offline';
import { listOfflineSessions } from '$lib/offline/todaySessions';
import type { CreateSetRequest } from '$lib/types';

const disk = new Map<string, unknown>();
vi.mock('$lib/auth/scope', () => ({
	hasActiveUserScope: () => true,
	scopedKey: (key: string) => key
}));
vi.mock('$lib/offline/storage', () => ({
	kvSet: async (k: string, v: unknown) => disk.set(k, structuredClone(v)),
	kvGet: async (k: string) => disk.get(k),
	kvDelete: async (k: string) => disk.delete(k),
	kvListKeys: async (prefix: string) => [...disk.keys()].filter((k) => k.startsWith(prefix))
}));
const api = vi.hoisted(() => ({
	createExercise: vi.fn(),
	cancelWorkout: vi.fn(),
	cancelExercise: vi.fn(),
	endWorkout: vi.fn(),
	saveWorkoutNotes: vi.fn(),
	getWorkouts: vi.fn(),
	getWorkout: vi.fn(),
	createSet: vi.fn(),
	replaceSets: vi.fn(),
	endExercise: vi.fn()
}));
vi.mock('$lib/api', () => api);
const start = '2026-01-01T10:00:00Z';
let id = 0;
function row(set: CreateSetRequest) {
	return { ...set, id: ++id, exercise_id: 7 };
}
let rows: ReturnType<typeof row>[];
let exercise = {
	id: 7,
	exercise_type: 'Curl',
	start_time: start,
	end_time: start,
	per_side_weight: false,
	split_weight: false
};
beforeEach(() => {
	disk.clear();
	id = 0;
	rows = [5, 6].map((reps) => row({ reps, weight: 30 }));
	exercise = { ...exercise, per_side_weight: false, split_weight: false };
	const workout = { id: 10, running: true, start_time: start, end_time: start };
	api.getWorkouts.mockResolvedValue([workout]);
	api.getWorkout.mockImplementation(async () => ({
		workout,
		exercises: [{ exercise, sets: rows }]
	}));
	api.createSet.mockImplementation(async (_: number, set: CreateSetRequest) => {
		const added = row(set);
		rows.push(added);
		return added;
	});
	api.replaceSets.mockImplementation(
		async (_: number, sets: CreateSetRequest[]) => (rows = sets.map(row))
	);
	api.endExercise.mockImplementation(async (_: number, patch: Partial<typeof exercise>) =>
		Object.assign(exercise, patch)
	);
});
async function open() {
	const state = createTodayState();
	await refreshFromBackend(state);
	expect(get(state.error)).toBeNull();
	return {
		state,
		...createExerciseSetActions({ state }),
		...createExerciseSettingsActions({ state, schedulePersist: () => {} }),
		...createExerciseWeightModeActions({
			state,
			refreshFromBackend: () => refreshFromBackend(state)
		}),
		card: () => get(state.currentSession)!.exercises[0]!
	};
}
it.each(['edit', 'remove'])('reload keeps the set logged after an online %s', async (action) => {
	const page = await open();
	if (action === 'edit') await page.updateSet(7, 1, { reps: 9, weight: 30 });
	else await page.removeSet(7, 1);
	await page.addSet(7, 7, 30);
	const fresh = await open();
	expect(fresh.card().sets.map((s) => s.reps)).toEqual(action === 'edit' ? [9, 6, 7] : [6, 7]);
	expect(get(fresh.state.pendingSyncCount)).toBe(0);
	expect(get(fresh.state.notice)).toBeNull();
});
async function replay() {
	const [record] = await listOfflineSessions();
	expect(record).toBeDefined();
	await syncOne(record!, api as unknown as SyncApi);
}
it.each(['offline', 'network'])('replays a correction after a %s interruption', async (kind) => {
	const page = await open();
	if (kind === 'offline') page.state.offlineMode.set(true);
	else api.replaceSets.mockRejectedValueOnce(new TypeError('Failed to fetch'));
	await page.updateSet(7, 1, { reps: 9, weight: 30 });
	const fresh = await open();
	expect(fresh.card().sets[0]!.reps).toBe(9);
	await fresh.updateSet(7, 2, { reps: 8, weight: 30 });
	await fresh.addSet(7, 7, 30);
	await replay();
	expect(rows.map((s) => s.reps)).toEqual([9, 8, 7]);
});
it('keeps an open correction across removal', async () => {
	const page = await open();
	await page.removeSet(7, 2);
	await page.updateSet(7, 1, { reps: 9, weight: 30 });
	expect(rows.map((s) => s.reps)).toEqual([9]);
});
it('keeps a slow log across removal', async () => {
	const page = await open();
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	api.createSet.mockImplementationOnce(async (_: number, set: CreateSetRequest) => {
		const added = row(set);
		rows.push(added);
		await gate;
		return added;
	});
	const add = page.addSet(7, 7, 30);
	const remove = page.removeSet(7, 1);
	release();
	await Promise.all([add, remove]);
	expect(rows.map((s) => s.reps)).toEqual([6, 7]);
});
it('replays a lost log reply only once', async () => {
	const page = await open();
	api.createSet.mockImplementationOnce(async (_: number, set: CreateSetRequest) => {
		rows.push(row(set));
		throw new TypeError('Failed to fetch');
	});
	await page.addSet(7, 7, 30);
	await replay();
	expect(rows.map((s) => s.reps)).toEqual([5, 6, 7]);
});
it.each([true, false])('keeps per-side weights when hiding Weight, split %s', async (split) => {
	exercise.per_side_weight = true;
	exercise.split_weight = split;
	if (split) rows = [row({ reps: 10, weight: 0, weight_left: 14, weight_right: 16 })];
	const page = await open();
	page.state.offlineMode.set(true);
	for (const weight of [false, true])
		page.updateExerciseTracking(7, { reps: true, time: false, weight });
	await page.toggleExercisePerSideWeight(7, true);
	const first = page.card().sets[0]!;
	expect(page.card().splitWeight ? first.weightLeft! + first.weightRight! : first.weight * 2).toBe(
		split ? 30 : 60
	);
});
it('sends two corrections in order even when the first reply is late', async () => {
	const page = await open();
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	api.replaceSets.mockImplementationOnce(async (_: number, sets: CreateSetRequest[]) => {
		await gate;
		return (rows = sets.map(row));
	});
	const first = page.updateSet(7, 1, { reps: 9, weight: 30 });
	const second = page.updateSet(7, 2, { reps: 8, weight: 30 });
	release();
	await Promise.all([first, second]);
	expect(rows.map((s) => s.reps)).toEqual([9, 8]);
});
it('reports a correction of a removed set', async () => {
	const page = await open();
	await page.removeSet(7, 1);
	await page.updateSet(7, 1, { reps: 9, weight: 30 });
	expect(get(page.state.error)).toContain('no longer available');
	expect(rows.map((s) => s.reps)).toEqual([6]);
});
it('keeps an open edit through both mode conversions and reload', async () => {
	const page = await open();
	await page.toggleExercisePerSideWeight(7, true);
	await page.toggleExerciseSplitWeight(7, true);
	await page.updateSet(7, 1, { reps: 9, weight: 0, weightLeft: 14, weightRight: 16 });
	const fresh = await open();
	expect(fresh.card().sets[0]).toMatchObject({ reps: 9, weightLeft: 14, weightRight: 16 });
	expect(get(fresh.state.pendingSyncCount)).toBe(0);
});
it('converts a queued log and correction from the mode visible at the tap', async () => {
	const page = await open();
	await Promise.all([
		page.addSet(7, 7, 30),
		page.toggleExercisePerSideWeight(7, true),
		page.addSet(7, 8, 30),
		page.updateSet(7, 1, { reps: 9, weight: 30 })
	]);
	expect(rows.map((s) => s.weight)).toEqual([15, 15, 15, 15]);
});
it('keeps hidden weight when a queued correction runs after Weight returns', async () => {
	const page = await open();
	page.state.offlineMode.set(true);
	const log = page.addSet(7, 7, 30);
	page.updateExerciseTracking(7, { reps: true, time: false, weight: false });
	const edit = page.updateSet(7, 1, { reps: 9, weight: 0 });
	page.updateExerciseTracking(7, { reps: true, time: false, weight: true });
	await Promise.all([log, edit]);
	expect(page.card().sets[0]!.weight).toBe(30);
});
it.each([7, -7])('keeps a log during reconnect for exercise %s', async (exerciseId) => {
	const page = await open();
	page.card().id = exerciseId;
	api.createExercise.mockResolvedValue({ id: 7 });
	page.state.offlineMode.set(true);
	await page.updateSet(exerciseId, 1, { reps: 9, weight: 30 });
	const sync = createSyncActions({
		state: page.state,
		refreshFromBackend: () => refreshFromBackend(page.state),
		hydrateExerciseLibrary: async () => {}
	});
	let signal!: () => void;
	const started = new Promise<void>((resolve) => (signal = resolve));
	let release!: () => void;
	const gate = new Promise<void>((resolve) => (release = resolve));
	api.replaceSets.mockImplementationOnce(async (_: number, sets: CreateSetRequest[]) => {
		signal();
		await gate;
		return (rows = sets.map(row));
	});
	const syncing = sync.syncPendingSessions();
	await started;
	const log = page.addSet(exerciseId, 7, 30);
	release();
	await Promise.all([syncing, log]);
	expect(page.card().sets[0]!.id).toBe(1);
	expect(rows.map((s) => s.reps)).toEqual([9, 6, 7]);
});
