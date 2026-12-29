import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
	getWorkouts: vi.fn(),
	getWorkout: vi.fn(),
	createWorkout: vi.fn()
}));

vi.mock('$lib/api', () => apiMocks);

vi.mock('$lib/today/controller/offline', () => ({
	findInProgressOffline: vi.fn(async () => null as unknown),
	getRecentSessionsStorageKey: vi.fn(() => 'recent'),
	hydrateOfflineState: vi.fn(async () => undefined),
	persistInProgressSession: vi.fn(async () => undefined),
	refreshPendingSyncCount: vi.fn(async () => 0),
	setOffline: vi.fn()
}));
vi.mock('$lib/offline/storage', () => ({ kvSet: vi.fn(async () => undefined) }));
vi.mock('$lib/offline/todaySessions', () => ({
	deleteOfflineSession: vi.fn(async () => undefined),
	loadOfflineSession: vi.fn(async () => null),
	saveOfflineSession: vi.fn(async () => undefined),
	sessionKeyForId: vi.fn((id: number) => `session:${id}`)
}));

import { refreshFromBackend } from '$lib/today/controller/actions/backend';
import { createSessionActions } from '$lib/today/controller/actions/session';
import { createTodayState } from '$lib/today/controller/state';
import type { Workout } from '$lib/types';

// Closed by the app with nothing logged: it ends when it started, which is
// also how a running session looks. Only the server's `running` tells them apart.
const AUTO_CLOSED_EMPTY: Workout = {
	id: 11,
	date: '2026-06-19T10:00:00.000Z',
	start_time: '2026-06-19T10:00:00.000Z',
	end_time: '2026-06-19T10:00:00.000Z',
	auto_closed_at: '2026-06-19T10:30:20.000Z',
	running: false,
	counts: false,
	duration_minutes: null
};
const ENDED: Workout = {
	id: 9,
	date: '2026-06-17T10:00:00.000Z',
	start_time: '2026-06-17T10:00:00.000Z',
	end_time: '2026-06-17T10:45:00.000Z',
	running: false,
	counts: true,
	duration_minutes: 45
};

describe('refreshFromBackend and a session the app closed with nothing logged', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		apiMocks.getWorkouts.mockResolvedValue([AUTO_CLOSED_EMPTY, ENDED]);
		apiMocks.getWorkout.mockImplementation(async (id: number) => ({
			workout: id === ENDED.id ? ENDED : AUTO_CLOSED_EMPTY,
			exercises: []
		}));
	});

	it('offers a session the server says can resume', async () => {
		const recent = { ...ENDED, closed_by_app: true, can_resume: true };
		apiMocks.getWorkouts.mockResolvedValue([recent]);
		apiMocks.getWorkout.mockResolvedValue({ workout: recent, exercises: [] });
		const state = createTodayState();
		await refreshFromBackend(state);
		expect(get(state.currentSession)?.id).toBe(recent.id);
		expect(get(state.notice)).toContain('closed');
	});

	it('does not offer it as the running session', async () => {
		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.currentSession)).toBeNull();
	});

	it('lets a new session start afterwards', async () => {
		apiMocks.createWorkout.mockResolvedValueOnce({ id: 12 });
		const state = createTodayState();
		await refreshFromBackend(state);

		const actions = createSessionActions({
			state,
			addExercise: vi.fn(async () => undefined),
			refreshFromBackend: vi.fn(async () => undefined)
		});
		await actions.startSession('empty');

		expect(apiMocks.createWorkout).toHaveBeenCalledTimes(1);
		expect(get(state.currentSession)?.id).toBe(12);
	});

	it('leaves it out of the past sessions, which are the ones that count', async () => {
		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.recentSessions).map((s) => s.id)).toEqual([ENDED.id]);
		// Its length is the server's figure, not one worked out on this device.
		expect(get(state.recentSessions)[0].minutes).toBe(45);
		expect(apiMocks.getWorkout).toHaveBeenCalledTimes(1);
		expect(apiMocks.getWorkout).toHaveBeenCalledWith(ENDED.id);
	});
});
