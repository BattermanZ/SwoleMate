import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { cancelWorkout } from '$lib/api';
import { setActiveUserId } from '$lib/auth/scope';
import { restTimer } from '$lib/rest/restTimer.svelte';
import type { WorkoutWithExercises } from '$lib/types';
import SessionPage from '../routes/workouts/[id]/+page.svelte';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => undefined),
	invalidateAll: vi.fn()
}));
vi.mock('$app/state', () => ({ navigating: { to: null } }));
vi.mock('$lib/api', () => ({
	cancelWorkout: vi.fn(async () => undefined),
	createWorkoutTemplateFromWorkout: vi.fn()
}));
vi.mock('$lib/stores/confirm', () => ({
	openConfirm: vi.fn(async () => true),
	openPrompt: vi.fn()
}));

const START = '2026-12-24T09:18:00.000Z';

function session(running: boolean): WorkoutWithExercises & { id: number } {
	return {
		id: 9,
		date: START,
		start_time: START,
		end_time: running ? START : '2026-12-24T10:00:00.000Z',
		notes: '',
		running,
		counts: !running,
		duration_minutes: running ? null : 42,
		exercises: []
	};
}

async function remove(running: boolean) {
	render(SessionPage, { data: { id: 9, session: session(running), state: 'found' } });
	await fireEvent.click((await screen.findAllByRole('button', { name: /Delete/ }))[0]!);
	// The list is loaded again without the session, and Back does not lead to it.
	await waitFor(() =>
		expect(goto).toHaveBeenCalledWith('/workouts', { replaceState: true, invalidateAll: true })
	);
	expect(cancelWorkout).toHaveBeenCalledWith(9);
}

describe('deleting a session from History during a rest', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		setActiveUserId(1);
		restTimer.start('Seated row', 90);
	});
	afterEach(() => restTimer.end());

	it('ends the rest with the session it belongs to', async () => {
		await remove(true);
		expect(restTimer.shown).toBeNull();
	});

	it('leaves the rest alone when it was another session', async () => {
		await remove(false);
		expect(restTimer.shown).not.toBeNull();
	});
});
