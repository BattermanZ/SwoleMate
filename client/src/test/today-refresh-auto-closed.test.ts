import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
	getWorkouts: vi.fn(),
	getWorkout: vi.fn()
}));

vi.mock('$lib/api', () => apiMocks);

vi.mock('$lib/today/controller/offline', () => ({
	findInProgressOffline: vi.fn(async () => null as unknown),
	getRecentSessionsStorageKey: vi.fn(() => 'recent'),
	hydrateOfflineState: vi.fn(async () => undefined),
	refreshPendingSyncCount: vi.fn(async () => 0),
	setOffline: vi.fn()
}));
vi.mock('$lib/offline/storage', () => ({ kvSet: vi.fn(async () => undefined) }));
vi.mock('$lib/offline/todaySessions', () => ({
	deleteOfflineSession: vi.fn(async () => undefined)
}));
vi.mock('$lib/today/controller/actions/plannedTemplate', () => ({
	clearPlannedTemplate: vi.fn(async () => undefined),
	loadPlannedTemplate: vi.fn(async () => [])
}));

import { refreshFromBackend } from '$lib/today/controller/actions/backend';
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

	it('does not offer it as the running session', async () => {
		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.currentSession)).toBeNull();
	});

	it('leaves it out of the past sessions, which are the ones that count', async () => {
		const state = createTodayState();
		await refreshFromBackend(state);

		expect(get(state.recentSessions).map((s) => s.id)).toEqual([ENDED.id]);
		expect(apiMocks.getWorkout).toHaveBeenCalledTimes(1);
		expect(apiMocks.getWorkout).toHaveBeenCalledWith(ENDED.id);
	});
});
