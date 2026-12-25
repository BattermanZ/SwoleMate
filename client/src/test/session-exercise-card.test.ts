import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import SessionExercise from '$lib/components/today/SessionExercise.svelte';
import { __setTimerChimeElementForTesting } from '$lib/audio/timerChime';
import { writeTimerSoundPreference } from '$lib/preferences/timerSound';
import type { UiExercise } from '$lib/today/types';
import type { ExerciseStanding } from '$lib/types';

const row: UiExercise = {
	id: 10,
	name: 'Seated row',
	notes: '',
	startedAt: '2026-12-24T09:20:00.000Z',
	endedAt: '2026-12-24T09:20:00.000Z',
	sets: [],
	settings: [],
	tracksReps: true,
	tracksTime: false,
	tracksWeight: true,
	perSideWeight: false,
	splitWeight: false,
	status: 'active'
};

const plank: UiExercise = {
	...row,
	id: 11,
	name: 'Plank',
	tracksReps: false,
	tracksTime: true,
	tracksWeight: false
};

const lastTime = {
	startedAt: '2026-12-20T09:00:00.000Z',
	notes: 'Elbows close. Could go heavier.',
	sets: [
		{ reps: 12, weight: 30 },
		{ reps: 12, weight: 30 },
		{ reps: 10, weight: 30 }
	],
	perSideWeight: false,
	splitWeight: false
};

function standing(over: Partial<ExerciseStanding>): ExerciseStanding {
	return {
		sessions: 0,
		compared: 0,
		streak: 0,
		tracked: null,
		best: null,
		previous: null,
		change: null,
		to_beat: null,
		...over
	};
}

const atThirty = {
	reps: 12,
	weight: 30,
	weight_left: null,
	weight_right: null,
	duration_seconds: null,
	per_side_weight: false,
	split_weight: false
};

const fiveInARow = standing({
	sessions: 6,
	compared: 6,
	streak: 5,
	tracked: { weight: true, reps: true, time: false },
	best: atThirty,
	previous: { ...atThirty, weight: 27.5 },
	to_beat: { weight: 30, reps: 12, duration_seconds: null }
});

function card(exercise: UiExercise, props: Record<string, unknown> = {}) {
	return render(SessionExercise, { exercise, ...props });
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(new Date('2026-12-24T09:32:00.000Z'));
});

afterEach(() => {
	vi.useRealTimers();
	__setTimerChimeElementForTesting(null);
	localStorage.clear();
});

describe('the card of the exercise in progress', () => {
	it('opens on the exercise: last time, the fields of the next set and "Log set"', () => {
		card(row, { lastTime, standing: fiveInARow });

		expect(screen.getByRole('heading', { name: /Seated row/ })).toBeInTheDocument();
		expect(screen.getByText('In progress')).toBeInTheDocument();
		expect(screen.getByText('No set yet')).toBeInTheDocument();
		expect(screen.getByText('starts from last time')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Edit Reps' })).toHaveTextContent('12');
		expect(screen.getByRole('button', { name: 'Edit Weight' })).toHaveTextContent('30');
		expect(screen.getByRole('button', { name: '▶ Log set 1' })).toBeInTheDocument();
	});

	it('says when last time was, shows its note and how long the person has been at this set', () => {
		card(row, { lastTime, standing: fiveInARow });

		const box = within(screen.getByLabelText('Last time'));
		expect(box.getByText('Sun 20 Dec')).toBeInTheDocument();
		expect(box.getByText('· 4 days ago')).toBeInTheDocument();
		expect(box.getByText('Elbows close. Could go heavier.')).toBeInTheDocument();
		expect(box.getByText('5 sessions in a row')).toBeInTheDocument();
		expect(box.getByTestId('standing-line')).toHaveTextContent('5 sessions in a row at 30 kg × 12');
	});

	it('opens the page of the exercise from "History"', () => {
		card({ ...row, name: 'Row 50% / side' });

		expect(screen.getByRole('link', { name: 'History of Row 50% / side' })).toHaveAttribute(
			'href',
			'/exercise?name=Row%2050%25%20%2F%20side'
		);
	});

	it('keeps "History" from ending a hold that counts down', async () => {
		card(plank, { lastTime });
		await fireEvent.click(screen.getByRole('button', { name: /Start hold 1/ }));

		expect(screen.queryByRole('link', { name: 'History of Plank' })).toBeNull();
		expect(screen.getByText('History')).toHaveAttribute('aria-disabled', 'true');
	});

	it('keeps "History" of another exercise from ending a hold too', async () => {
		const { unmount } = card(plank, { lastTime });
		card(row);
		const link = () => screen.queryByRole('link', { name: 'History of Seated row' });
		expect(link()).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: /Start hold 1/ }));
		expect(link()).toBeNull();

		unmount();
		await tick();
		expect(link()).toBeInTheDocument();
	});

	it('says an exercise is done for the first time', () => {
		card({ ...row, name: 'Farmer carry' }, { standing: standing({}) });

		expect(screen.getByTestId('standing-line')).toHaveTextContent(
			'First time. Nothing to compare with yet.'
		);
	});

	it('shows no line before the server has said where the exercise stands', () => {
		card(row, { lastTime });

		expect(screen.queryByTestId('standing-line')).toBeNull();
		expect(within(screen.getByLabelText('Last time')).getByText('Sun 20 Dec')).toBeInTheDocument();
	});

	it('counts the sets done and hides the hint once a set is logged', () => {
		card({ ...row, sets: [{ id: 1, reps: 12, weight: 30 }] }, { lastTime });

		expect(screen.getByText('1 set done')).toBeInTheDocument();
		expect(screen.queryByText('starts from last time')).toBeNull();
		expect(screen.getByRole('button', { name: '▶ Log set 2' })).toBeInTheDocument();
	});

	it('marks the set that beats the best set of every earlier session', () => {
		const sets = [
			{ id: 1, reps: 12, weight: 30 },
			{ id: 2, reps: 13, weight: 30 }
		];
		const { container } = card({ ...row, sets }, { lastTime, standing: fiveInARow });

		const records = container.querySelectorAll('.this-session .spill.pr');
		expect(records).toHaveLength(1);
		expect(records[0]).toHaveTextContent('13× 30kg');
	});

	it('marks no record when no set beats it', () => {
		const sets = [{ id: 1, reps: 12, weight: 30 }];
		const { container } = card({ ...row, sets }, { lastTime, standing: fiveInARow });

		expect(container.querySelectorAll('.spill.pr')).toHaveLength(0);
	});
});

describe('a timed hold', () => {
	const audio = () => {
		const element = {
			play: vi.fn(() => Promise.resolve()),
			pause: vi.fn(),
			addEventListener: vi.fn(),
			muted: false,
			currentTime: 0
		};
		__setTimerChimeElementForTesting(element as unknown as HTMLAudioElement);
		return element;
	};

	it('offers the length to hold for and a start', () => {
		card(plank, {
			lastTime: { ...lastTime, sets: [{ reps: 0, weight: 0, durationSeconds: 75 }] }
		});

		expect(screen.getByText('Hold for')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Edit Hold' })).toHaveTextContent('1:15');
		expect(screen.getByRole('button', { name: '▶ Start hold 1' })).toBeInTheDocument();
	});

	it('logs itself at zero, at the moment it ended, with the chime', async () => {
		const chime = audio();
		const onAddSet = vi.fn();
		card(plank, { onAddSet });

		await fireEvent.click(screen.getByRole('button', { name: '▶ Start hold 1' }));
		await vi.advanceTimersByTimeAsync(0);
		const primed = chime.play.mock.calls.length;
		expect(screen.getByText('Holding · set 1')).toBeInTheDocument();
		expect(screen.getByTestId('hold-clock')).toHaveTextContent('1:00');

		await vi.advanceTimersByTimeAsync(59_000);
		expect(onAddSet).not.toHaveBeenCalled();
		expect(screen.getByTestId('hold-clock')).toHaveTextContent('0:01');

		await vi.advanceTimersByTimeAsync(1_000);
		expect(onAddSet).toHaveBeenCalledTimes(1);
		expect(onAddSet).toHaveBeenCalledWith({
			reps: 0,
			weight: 0,
			durationSeconds: 60,
			loggedAt: '2026-12-24T09:33:00.000Z'
		});
		expect(chime.play.mock.calls.length).toBe(primed + 1);
		expect(screen.getByRole('button', { name: '▶ Start hold 1' })).toBeInTheDocument();
	});

	it('keeps "Mark done" and the correction of a set off while a hold counts down', async () => {
		card({ ...plank, sets: [{ id: 1, reps: 0, weight: 0, durationSeconds: 40 }] });
		await fireEvent.click(screen.getByRole('button', { name: /Settings and sets/ }));
		const markDone = screen.getByRole('button', { name: '✓ Mark done' });
		const edit = screen.getByRole('button', { name: 'Edit' });
		expect(markDone).toBeEnabled();
		expect(edit).toBeEnabled();

		await fireEvent.click(screen.getByRole('button', { name: '▶ Start hold 2' }));
		await vi.advanceTimersByTimeAsync(1_000);
		// Either would end the hold with nothing logged.
		expect(markDone).toBeDisabled();
		expect(edit).toBeDisabled();
		expect(screen.getByRole('switch', { name: 'Time' })).toBeDisabled();

		await fireEvent.click(screen.getByRole('button', { name: 'Stop early and log what I held' }));
		expect(markDone).toBeEnabled();
		expect(edit).toBeEnabled();
	});

	it('keeps the note being typed when the hold logs itself', async () => {
		const onUpdateNotes = vi.fn();
		const { rerender } = card(plank, { onUpdateNotes });
		const note = screen.getByRole('textbox', { name: 'Note for Plank' });

		await fireEvent.click(screen.getByRole('button', { name: '▶ Start hold 1' }));
		await fireEvent.input(note, { target: { value: 'Hips level' } });
		// The set is logged: the page hands the card the exercise again, as a new object.
		await rerender({
			exercise: { ...plank, sets: [{ id: 1, reps: 0, weight: 0, durationSeconds: 60 }] }
		});

		expect(note).toHaveValue('Hips level');
		await fireEvent.blur(note);
		expect(onUpdateNotes).toHaveBeenCalledWith('Hips level');
	});

	it('takes a length typed with the number keys of a phone', async () => {
		card(plank);
		await fireEvent.click(screen.getByRole('button', { name: 'Edit Hold' }));
		const field = screen.getByRole('textbox', { name: 'Hold' });

		await fireEvent.input(field, { target: { value: '1.15' } });
		await fireEvent.keyDown(field, { key: 'Enter' });

		expect(screen.getByRole('button', { name: '▶ Start hold 1' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Edit Hold' })).toHaveTextContent('1:15');
	});

	it('logs itself at zero without the chime when the person turned it off', async () => {
		writeTimerSoundPreference(false);
		const chime = audio();
		const onAddSet = vi.fn();
		card(plank, { onAddSet });

		await fireEvent.click(screen.getByRole('button', { name: '▶ Start hold 1' }));
		await vi.advanceTimersByTimeAsync(0);
		const primed = chime.play.mock.calls.length;
		await vi.advanceTimersByTimeAsync(60_000);

		expect(onAddSet).toHaveBeenCalledTimes(1);
		expect(chime.play.mock.calls.length).toBe(primed);
	});

	it('logs the seconds held when the person stops early, without the chime', async () => {
		const chime = audio();
		const onAddSet = vi.fn();
		card(plank, { onAddSet });

		await fireEvent.click(screen.getByRole('button', { name: '▶ Start hold 1' }));
		await vi.advanceTimersByTimeAsync(0);
		const primed = chime.play.mock.calls.length;
		await vi.advanceTimersByTimeAsync(41_000);
		await fireEvent.click(screen.getByRole('button', { name: 'Stop early and log what I held' }));

		expect(onAddSet).toHaveBeenCalledWith({
			reps: 0,
			weight: 0,
			durationSeconds: 41,
			loggedAt: '2026-12-24T09:32:41.000Z'
		});
		await vi.advanceTimersByTimeAsync(60_000);
		expect(onAddSet).toHaveBeenCalledTimes(1);
		expect(chime.play.mock.calls.length).toBe(primed);
	});

	it('logs a hold the person timed another way, without the countdown', async () => {
		const onAddSet = vi.fn();
		card(plank, { onAddSet });

		await fireEvent.click(screen.getByRole('button', { name: 'Log 1:00 without the countdown' }));

		expect(onAddSet).toHaveBeenCalledWith({ reps: 0, weight: 0, durationSeconds: 60 });
	});
});

describe('an exercise marked done', () => {
	const done: UiExercise = {
		...row,
		status: 'done',
		endedAt: '2026-12-24T09:30:00.000Z',
		sets: [
			{ id: 1, reps: 12, weight: 30 },
			{ id: 2, reps: 12, weight: 30 }
		]
	};

	it('shows its name and its sets, and nothing to log', () => {
		card(done, { lastTime });

		expect(screen.getByText('Done')).toBeInTheDocument();
		expect(screen.getByText('2×')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /Log set/ })).toBeNull();
		expect(screen.queryByLabelText('Last time')).toBeNull();
	});

	it('opens again for a correction', async () => {
		card(done, { lastTime });

		await fireEvent.click(screen.getByRole('button', { name: 'Edit Seated row' }));

		expect(screen.getByRole('button', { name: '▶ Log set 3' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Done editing' })).toBeInTheDocument();
	});
});
