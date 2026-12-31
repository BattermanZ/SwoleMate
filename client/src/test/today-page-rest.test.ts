import * as controllers from '$lib/today/controller';
import { get } from 'svelte/store';
import { createExercise, createWorkout, replaceSets } from '$lib/api';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	cancelExercise,
	chooseRestTime,
	createSet,
	endExercise,
	getExerciseStanding,
	getRestTimes,
	getWorkout,
	getWorkouts
} from '$lib/api';
import { playTimerChime, unlockTimerChime } from '$lib/audio/timerChime';
import { setActiveUserId } from '$lib/auth/scope';
import { restTimer } from '$lib/rest/restTimer.svelte';
import { followRestTimes } from '$lib/rest/restTimes';
import type { Exercise, Workout } from '$lib/types';
import TodayPage from '../routes/+page.svelte';

vi.mock('$lib/api', () => ({
	cancelExercise: vi.fn(),
	cancelWorkout: vi.fn(async () => undefined),
	chooseRestTime: vi.fn(),
	createExercise: vi.fn(),
	createSet: vi.fn(),
	createWorkout: vi.fn(),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	saveWorkoutNotes: vi.fn(),
	getExerciseStanding: vi.fn(),
	getExerciseTypes: vi.fn(async () => []),
	getLastExerciseData: vi.fn(async () => null),
	getRestTimes: vi.fn(),
	getWorkout: vi.fn(),
	getWorkouts: vi.fn(),
	getWorkoutTemplates: vi.fn(async () => []),
	replaceSets: vi.fn()
}));

vi.mock('$lib/audio/timerChime', () => ({
	playTimerChime: vi.fn(),
	unlockTimerChime: vi.fn(async () => undefined)
}));

const START = '2026-12-24T09:18:00.000Z';

function exercise(id: number, name: string, tracks = 'reps,weight') {
	const item: Exercise = {
		id,
		workout_id: 9,
		exercise_type: name,
		start_time: START,
		end_time: START,
		notes: '',
		per_side_weight: false,
		split_weight: false,
		settings: [{ id: id * 10, exercise_id: id, key: '_tracking_fields', value: tracks }] as never
	};
	return { exercise: item, sets: [] };
}

function running(...exercises: ReturnType<typeof exercise>[]) {
	const workout: Workout = {
		id: 9,
		date: START,
		start_time: START,
		end_time: START,
		notes: '',
		running: true,
		counts: false,
		duration_minutes: null
	};
	vi.mocked(getWorkouts).mockResolvedValue([workout]);
	vi.mocked(getWorkout).mockResolvedValue({ workout, exercises });
}

const strip = () => within(screen.getByRole('region', { name: 'Rest' }));
const noRest = () => expect(screen.queryByRole('region', { name: 'Rest' })).toBeNull();
const press = async (name: string | RegExp) =>
	fireEvent.click(await screen.findByRole('button', { name }));

describe('the rest timer on Today', () => {
	let stopFollowing = () => {};

	beforeEach(() => {
		vi.clearAllMocks();
		// The clock stands still, so that a busy machine reads the same second.
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T09:30:00.000Z') });
		setActiveUserId(1);
		restTimer.end();
		vi.mocked(getExerciseStanding).mockRejectedValue(new Error('not asked here'));
		vi.mocked(getRestTimes).mockResolvedValue([]);
		vi.mocked(chooseRestTime).mockImplementation(async (choice) => {
			const time = { exercise_key: choice.exercise_type, rest_seconds: choice.rest_seconds };
			vi.mocked(getRestTimes).mockResolvedValue([time]);
			return time;
		});
		vi.mocked(createSet).mockResolvedValue({ id: 5 } as never);
		vi.mocked(endExercise).mockResolvedValue(undefined as never);
	});

	/** Today, under the layout, which follows the rest times on every page. */
	function openToday() {
		stopFollowing = followRestTimes();
		return render(TodayPage);
	}

	afterEach(() => {
		stopFollowing();
		restTimer.end();
		vi.useRealTimers();
	});

	it('starts by itself at 1:30 when a set is logged, inside the tap', async () => {
		running(exercise(91, 'Seated row'));
		openToday();
		await screen.findByRole('button', { name: /^Rest 1:30/ });
		noRest();

		await press('▶ Log set 1');

		expect(strip().getByText('Rest · Seated row')).toBeInTheDocument();
		expect(strip().getByTestId('rest-clock')).toHaveTextContent('1:30');
		expect(unlockTimerChime).toHaveBeenCalledTimes(1);
		await screen.findByRole('button', { name: '▶ Log set 2' });
	});

	it('gets 15 seconds more, and gives the session strip back when skipped', async () => {
		running(exercise(91, 'Seated row'));
		openToday();
		await press('▶ Log set 1');

		await press('+15 s');
		expect(strip().getByTestId('rest-clock')).toHaveTextContent('1:45');
		await press('Skip');
		noRest();
		expect(screen.getByRole('region', { name: 'Session' })).toBeInTheDocument();
	});

	it('uses the time the person chose on another device', async () => {
		vi.mocked(getRestTimes).mockResolvedValue([{ exercise_key: 'seated row', rest_seconds: 180 }]);
		running(exercise(91, 'Seated Row'));
		openToday();
		await screen.findByRole('button', { name: /^Rest 3:00/ });
		await press('▶ Log set 1');
		expect(strip().getByTestId('rest-clock')).toHaveTextContent('3:00');
	});

	it('moves to the time chosen in the sheet, which says what is chosen', async () => {
		running(exercise(91, 'Seated row'));
		openToday();
		await press('▶ Log set 1');
		await press(/^Rest 1:30/);

		const sheet = within(screen.getByRole('dialog', { name: 'Rest after Seated row' }));
		const offered = sheet.getAllByRole('button').map((button) => button.textContent?.trim());
		expect(offered).toEqual([
			'No rest timer',
			...['0:30', '0:45', '1:00', '1:30', '2:00', '2:30', '3:00', '5:00'],
			'Done'
		]);
		expect(sheet.getByRole('button', { pressed: true })).toHaveTextContent('1:30');

		await fireEvent.click(sheet.getByRole('button', { name: '5:00' }));
		expect(sheet.getByRole('button', { pressed: true })).toHaveTextContent('5:00');
		expect(strip().getByTestId('rest-clock')).toHaveTextContent('5:00');
		expect(chooseRestTime).toHaveBeenCalledWith(
			expect.objectContaining({ exercise_type: 'Seated row', rest_seconds: 300 })
		);

		await fireEvent.click(sheet.getByRole('button', { name: 'Done' }));
		expect(screen.queryByRole('dialog')).toBeNull();
		await screen.findByRole('button', { name: /^Rest 5:00/ });
	});

	it('starts for the other exercises when one has no rest timer', async () => {
		vi.mocked(getRestTimes).mockResolvedValue([{ exercise_key: 'plank', rest_seconds: 0 }]);
		running(exercise(91, 'Seated row'), exercise(92, 'Plank'));
		openToday();
		await screen.findByRole('button', { name: /^Rest off/ });
		expect(screen.getByText('no countdown for this exercise')).toBeInTheDocument();
		const [plank, row] = screen.getAllByRole('button', { name: '▶ Log set 1' });

		await fireEvent.click(plank!);
		noRest();
		await waitFor(() => expect(createSet).toHaveBeenCalledTimes(1));
		await screen.findByRole('button', { name: '▶ Log set 2' });
		await fireEvent.click(row!);
		expect(strip().getByText('Rest · Seated row')).toBeInTheDocument();
	});

	it('starts at the end of a hold, and a new hold ends it', async () => {
		running(exercise(91, 'Plank', 'time'));
		openToday();
		await press('▶ Start hold 1');
		noRest();
		await press('Stop early and log what I held');
		expect(strip().getByText('Rest · Plank')).toBeInTheDocument();
		// The tap that started the hold allowed the sound. Doing it again here
		// would cut off the chime of a hold that has just reached zero.
		expect(unlockTimerChime).toHaveBeenCalledTimes(1);

		await press('▶ Start hold 2');
		noRest();
	});

	it('runs for a set logged with no connection', async () => {
		running(exercise(91, 'Seated row'));
		vi.mocked(createSet).mockRejectedValue(new TypeError('Failed to fetch'));
		openToday();
		await press('▶ Log set 1');
		await screen.findByRole('button', { name: '▶ Log set 2' });
		expect(strip().getByTestId('rest-clock')).toHaveTextContent('1:30');
	});

	it('does not stay for a set the server refused', async () => {
		running(exercise(91, 'Seated row'));
		vi.mocked(createSet).mockRejectedValue(new Error('This session has ended.'));
		openToday();
		await press('▶ Log set 1');
		await screen.findByText('This session has ended.');
		noRest();
	});

	it('ends when its exercise is marked done, and not when another one is', async () => {
		running(exercise(91, 'Seated row'), exercise(92, 'Plank'));
		openToday();
		await screen.findAllByRole('button', { name: '▶ Log set 1' });
		await fireEvent.click(screen.getAllByRole('button', { name: '▶ Log set 1' })[1]!);
		await screen.findByRole('button', { name: '▶ Log set 2' });

		await fireEvent.click(screen.getAllByRole('button', { name: '✓ Mark done' })[0]!);
		await screen.findByText('Done this session');
		expect(strip().getByText('Rest · Seated row')).toBeInTheDocument();

		await press('✓ Mark done');
		noRest();
	});

	it('ends with the session', async () => {
		running(exercise(91, 'Seated row'));
		openToday();
		await press('▶ Log set 1');
		await screen.findByRole('button', { name: '▶ Log set 2' });
		vi.mocked(getWorkouts).mockResolvedValue([]);
		await press('Cancel session');
		await screen.findByRole('button', { name: '▶ Start session' });
		expect(restTimer.shown).toBeNull();
	});

	it('says the rest is over, counts up, and goes when dismissed', async () => {
		running(exercise(91, 'Seated row'));
		restTimer.start('Seated row', 90, Date.now() - 98_000);
		openToday();
		await screen.findByText('Rest over');
		expect(strip().getByTestId('rest-clock')).toHaveTextContent('+0:08');
		expect(strip().queryByRole('button', { name: '+15 s' })).toBeNull();
		expect(playTimerChime).not.toHaveBeenCalled();
		await press('Dismiss');
		noRest();
	});

	it('is gone when the session was ended or deleted while Today was not open', async () => {
		vi.mocked(getWorkouts).mockResolvedValue([]);
		restTimer.start('Seated row', 90);
		openToday();
		await screen.findByRole('button', { name: '▶ Start session' });
		await waitFor(() => expect(restTimer.shown).toBeNull());
	});

	it('stays when the page shows a session without its exercise', async () => {
		// The device may hold an older copy of the session (#45). The rest is real.
		running(exercise(92, 'Plank'));
		restTimer.start('Seated row', 90);
		openToday();
		await screen.findByRole('button', { name: '▶ Log set 1' });
		expect(strip().getByText('Rest · Seated row')).toBeInTheDocument();
	});

	it('goes with its exercise, and not with another one', async () => {
		vi.mocked(cancelExercise).mockResolvedValue(undefined as never);
		running(exercise(91, 'Seated row'), exercise(92, 'Plank'));
		restTimer.start('Seated row', 90);
		openToday();
		await screen.findAllByRole('button', { name: '▶ Log set 1' });
		const heading = (name: string) =>
			screen.queryByRole('heading', { level: 3, name: new RegExp(`^${name}`) });
		const remove = async (name: string) => {
			const card = within(heading(name)!.closest('article')!);
			if (!card.queryByRole('button', { name: /Remove this exercise/i }))
				await fireEvent.click(card.getByRole('button', { name: /Settings and sets/i }));
			await fireEvent.click(card.getByRole('button', { name: /Remove this exercise/i }));
			await waitFor(() => expect(heading(name)).toBeNull());
		};
		await remove('Plank');
		expect(restTimer.shown).not.toBeNull();
		await remove('Seated row');
		await waitFor(() => expect(restTimer.shown).toBeNull());
	});
});

it.each([9, -9, 10])('keeps a hold and note through reconnect for session %i', async (id) => {
	vi.clearAllMocks();
	setActiveUserId(id + 50);
	vi.useFakeTimers({ toFake: ['Date'], now: new Date(START) });
	const c = controllers.createTodayController();
	const spy = vi.spyOn(controllers, 'createTodayController').mockReturnValue(c);
	try {
		c.currentSession.set({ id, startedAt: START, notes: '', exercises: [] });
		c.offlineMode.set(true);
		await c.addExercise('Plank', { tracksTime: true, tracksReps: false, tracksWeight: false });
		await c.addExercise('Row');

		vi.mocked(getWorkouts).mockRejectedValue(new TypeError('Failed to fetch'));
		vi.mocked(createExercise).mockImplementation(
			async (_, ex) => ({ id: ex.exercise_type === 'Plank' ? 91 : 92 }) as never
		);
		vi.mocked(createWorkout).mockResolvedValue({ id: 9 } as never);
		vi.mocked(replaceSets).mockResolvedValue([]);
		vi.mocked(createSet).mockResolvedValue({ id: 55 } as never);
		vi.mocked(getRestTimes).mockResolvedValue([]);
		render(TodayPage);
		await press('Increase Reps');
		await press(/Start hold 1/);
		const note = screen.getByRole('textbox', { name: 'Note for Plank' });
		await fireEvent.input(note, { target: { value: 'Hips level' } });
		running(exercise(91, 'Plank', 'time'), exercise(92, 'Row'));
		if (id === 10)
			vi.mocked(replaceSets).mockImplementationOnce(async () => {
				await fireEvent.blur(note);
				return [];
			});
		await c.syncPendingSessions();
		expect(screen.getByRole('button', { name: 'Edit Reps' })).toHaveTextContent('13');
		expect(get(c.error)).toBeNull();
		expect(screen.queryByRole('button', { name: /Stop early/ })).toBeInTheDocument();
		expect(note).toBeInTheDocument();
		expect(note).toHaveValue('Hips level');
		expect(get(c.currentSession)?.exercises[0].id).toBe(91);
		if (id !== 10) await fireEvent.blur(note);
		else expect(get(c.currentSession)?.exercises[0].notes).toBe('Hips level');
		vi.setSystemTime(Date.now() + 120000);
		await waitFor(() => expect(createSet).toHaveBeenCalledTimes(1));
		expect(vi.mocked(createSet).mock.calls[0][0]).toBe(91);
		await waitFor(() =>
			expect(endExercise).toHaveBeenCalledWith(91, expect.objectContaining({ notes: 'Hips level' }))
		);
	} finally {
		spy.mockRestore();
		vi.useRealTimers();
		restTimer.end();
	}
});

import { hydrateOfflineState } from '$lib/today/controller/offline';
it('resumes a checkpointed start on reconnect after reload', async () => {
	setActiveUserId(61);
	const c = controllers.createTodayController();
	c.currentSession.set({ id: -10, startedAt: START, notes: '', exercises: [] });
	c.offlineMode.set(true);
	await c.addExercise('Row');
	vi.mocked(createWorkout)
		.mockClear()
		.mockResolvedValue({ id: 9 } as never);
	vi.mocked(createExercise)
		.mockRejectedValueOnce(new TypeError('Failed to fetch'))
		.mockResolvedValue({ id: 92 } as never);
	vi.mocked(replaceSets).mockResolvedValue([]);
	await c.syncPendingSessions();
	const fresh = controllers.createTodayController();
	fresh.offlineMode.set(true);
	await hydrateOfflineState(fresh);
	expect(get(fresh.pendingSyncCount)).toBe(1);
	running(exercise(92, 'Row'));
	await fresh.syncPendingSessions();
	expect(get(fresh.currentSession)?.exercises[0].id).toBe(92);
	expect(createWorkout).toHaveBeenCalledTimes(1);
});
