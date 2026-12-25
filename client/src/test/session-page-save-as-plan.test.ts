import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// "Save as plan" on a session of History: an unsaved plan in the editor.

const requests = vi.hoisted(() => vi.fn());
const goto = vi.hoisted(() => vi.fn(async () => undefined));
const authStore = vi.hoisted(() => ({ state: null as unknown }));

// No request may leave: a call of any function that sends one is counted.
vi.mock('$lib/api', async (original) => {
	const real = await original<typeof import('$lib/api')>();
	return Object.fromEntries(
		Object.entries(real).map(([name, value]) => [
			name,
			typeof value === 'function' && !/^(is|set|Api)/.test(name) ? requests : value
		])
	);
});
vi.mock('$app/navigation', () => ({ goto, invalidateAll: vi.fn() }));
vi.mock('$app/state', () => ({ navigating: { to: null } }));
vi.mock('$lib/auth', async () => {
	const { writable } = await import('svelte/store');
	authStore.state = writable(null);
	return { auth: authStore };
});

import type { Writable } from 'svelte/store';
import { newDraft } from '$lib/plans/draft';
import { keepDraft, readDraft } from '$lib/plans/draftStore';
import { takeHandedDraft } from '$lib/plans/handOver';
import type { OpenSession } from '$lib/types';
import SessionPage from '../routes/workouts/[id]/+page.svelte';

const ME = 7;
const signedIn = (offline: boolean) =>
	(authStore.state as Writable<unknown>).set({
		status: 'authenticated',
		user: { id: ME, username: 'ada', role: 'user', must_change_password: false },
		offline
	});

function session(running = false): OpenSession {
	// Noon, so the day is the same in every time zone the tests run in.
	const start = '2025-11-03T12:00:00Z';
	const exercise = (id: number, name: string, tracks: string, perSide = false) => ({
		exercise: {
			id,
			workout_id: 9,
			exercise_type: name,
			start_time: start,
			end_time: start,
			notes: null,
			per_side_weight: perSide,
			split_weight: perSide,
			settings: [
				{ exercise_id: id, key: '_tracking_fields', value: tracks },
				{ exercise_id: id, key: 'Mat', value: 'Thick' }
			]
		},
		sets: []
	});
	return {
		id: 9,
		date: start,
		start_time: start,
		end_time: '2025-11-03T12:42:00Z',
		notes: '',
		running,
		counts: !running,
		duration_minutes: 42,
		exercises: [
			exercise(1, 'Plank', 'time'),
			exercise(2, 'Dumbbell press', 'reps,weight', true),
			exercise(3, 'Plank', 'time')
		]
	};
}

async function saveAsPlan() {
	render(SessionPage, { data: { id: 9, session: session(), state: 'found' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Save as plan' }));
}

beforeEach(() => {
	vi.clearAllMocks();
	signedIn(false);
});

describe('"Save as plan" on a session', () => {
	it('opens the editor on an unsaved plan with its exercises, and sends nothing', async () => {
		await saveAsPlan();

		expect(goto).toHaveBeenCalledWith('/templates/new');
		const draft = readDraft(ME);
		expect(draft).toMatchObject({
			name: 'Mon 3 Nov 2025 session',
			saved: null,
			from: 'session',
			exercises: [
				{ name: 'Plank', reps: false, time: true, weight: false },
				{ name: 'Dumbbell press', reps: true, weight: true, perSide: true, split: true },
				{ name: 'Plank', time: true }
			]
		});
		expect(draft?.exercises[0].settings).toMatchObject([{ key: 'Mat', value: 'Thick' }]);
		expect(requests).not.toHaveBeenCalled();
	});

	it('asks about unsaved work on another plan first', async () => {
		const kept = newDraft();
		kept.name = 'Pull day';
		keepDraft(ME, kept);

		await saveAsPlan();
		const dialog = screen.getByRole('dialog', { name: 'You have an unsaved plan' });
		expect(readDraft(ME)).toEqual(kept);
		expect(goto).not.toHaveBeenCalled();

		await fireEvent.click(
			within(dialog).getByRole('button', { name: 'Discard it and use this session' })
		);
		expect(goto).toHaveBeenCalledWith('/templates/new');
		expect(readDraft(ME)?.from).toBe('session');
	});

	it('is not offered while the session still runs', () => {
		render(SessionPage, { data: { id: 9, session: session(true), state: 'found' } });
		expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Save as plan' })).not.toBeInTheDocument();
	});

	it('a second tap while the editor loads asks nothing about the plan just made', async () => {
		let arrived: () => void = () => undefined;
		goto.mockReturnValueOnce(new Promise<undefined>((done) => (arrived = () => done(undefined))));
		await saveAsPlan();
		const made = readDraft(ME);

		await fireEvent.click(screen.getByRole('button', { name: 'Save as plan' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(readDraft(ME)).toEqual(made);
		expect(goto).toHaveBeenCalledTimes(1);
		arrived();
	});

	it('with no room on the phone, a plan the person walked away from is not shown later', async () => {
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});
		try {
			// The way to the editor is given up: the editor never opens.
			await saveAsPlan();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(takeHandedDraft(ME)).toBeNull();
		} finally {
			full.mockRestore();
		}
	});

	it('with no connection says so and makes nothing', async () => {
		signedIn(true);
		await saveAsPlan();
		expect(screen.getByRole('alert')).toHaveTextContent(
			'There is no connection: a plan is written and saved online.'
		);
		expect(readDraft(ME)).toBeNull();
	});
});
