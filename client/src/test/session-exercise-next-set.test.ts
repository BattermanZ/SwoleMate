import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SessionExercise from '$lib/components/today/SessionExercise.svelte';
import type { UiExercise } from '$lib/today/types';

const bench: UiExercise = {
	id: 10,
	name: 'Bench Press',
	notes: '',
	startedAt: '2026-01-02T10:00:00.000Z',
	endedAt: '2026-01-02T10:00:00.000Z',
	sets: [],
	settings: [],
	tracksReps: true,
	tracksTime: false,
	tracksWeight: true,
	perSideWeight: false,
	splitWeight: false,
	status: 'active'
};

const lastTime = {
	startedAt: '2025-12-20T10:00:00.000Z',
	notes: '',
	sets: [
		{ reps: 8, weight: 60 },
		{ reps: 6, weight: 65 }
	],
	perSideWeight: false,
	splitWeight: false
};

/** The card as a page that has just loaded shows it. */
function open(exercise: Partial<UiExercise>, props: Record<string, unknown> = {}) {
	return render(SessionExercise, {
		exercise: { ...bench, ...exercise },
		...props
	});
}

/** The logged sets and their "Edit" stand folded under the card. */
async function showLoggedSets() {
	const toggle = screen.getByRole('button', { name: /Settings and sets/ });
	if (toggle.getAttribute('aria-expanded') !== 'true') await fireEvent.click(toggle);
}

function field(label: string) {
	return screen.getByRole('button', { name: `Edit ${label}` }).textContent;
}

describe('the fields for the next set, on a page that has just loaded', () => {
	it('hold the reps and weight of the set logged last', () => {
		open({
			sets: [
				{ id: 1, reps: 10, weight: 50 },
				{ id: 2, reps: 7, weight: 62.5 }
			]
		});

		expect(field('Reps')).toBe('7');
		expect(field('Weight')).toBe('62,5');
	});

	it('hold the reps of the set logged last, without weight', () => {
		open({ tracksWeight: false, sets: [{ id: 1, reps: 9, weight: 0 }] });

		expect(field('Reps')).toBe('9');
		expect(screen.queryByRole('button', { name: 'Edit Weight' })).toBeNull();
	});

	it('hold the time of the hold logged last', () => {
		open({
			tracksReps: false,
			tracksTime: true,
			tracksWeight: false,
			sets: [{ id: 1, reps: 0, weight: 0, durationSeconds: 95 }]
		});

		expect(field('Hold')).toBe('1:35');
	});

	it('offer the usual reps, never 0, when the exercise stops being timed after a hold', () => {
		open({ sets: [{ id: 1, reps: 0, weight: 0, durationSeconds: 95 }] });

		expect(field('Reps')).toBe('12');
	});

	it('hold the left and right weights of the set logged last', () => {
		open({
			perSideWeight: true,
			splitWeight: true,
			sets: [{ id: 1, reps: 10, weight: 16, weightLeft: 14, weightRight: 16 }]
		});

		expect(field('Reps')).toBe('10');
		expect(field('Left')).toBe('14');
		expect(field('Right')).toBe('16');
	});

	it('follow the set logged last, not last time', () => {
		open({ sets: [{ id: 1, reps: 7, weight: 62.5 }] }, { lastTime });

		expect(field('Reps')).toBe('7');
		expect(field('Weight')).toBe('62,5');
	});

	it('hold the first set of last time before the first set, even when it arrives late', async () => {
		const { rerender } = open({});
		expect(field('Reps')).toBe('12');
		expect(field('Weight')).toBe('0');

		await rerender({ lastTime });

		expect(field('Reps')).toBe('8');
		expect(field('Weight')).toBe('60');
	});

	it('take a newer last time, but never over what the person typed', async () => {
		const newer = {
			...lastTime,
			startedAt: '2025-12-27T10:00:00.000Z',
			sets: [{ reps: 8, weight: 65 }]
		};
		const { rerender } = open({}, { lastTime });

		await rerender({ lastTime: newer });
		expect(field('Weight')).toBe('65');

		await fireEvent.click(screen.getByRole('button', { name: 'Increase Weight' }));
		await rerender({ lastTime });
		expect(field('Weight')).toBe('66');
	});
});

describe('the fields for the next set, on a page that stays open', () => {
	it('keep the values of the set just logged', async () => {
		const onAddSet = vi.fn();
		const { rerender } = open({}, { lastTime, onAddSet });
		await fireEvent.click(screen.getByRole('button', { name: 'Increase Reps' }));
		await fireEvent.click(screen.getByRole('button', { name: '▶ Log set 1' }));
		expect(onAddSet).toHaveBeenCalledWith({ reps: 9, weight: 60 });

		await rerender({ exercise: { ...bench, sets: [{ id: 1, reps: 9, weight: 60 }] } });

		expect(field('Reps')).toBe('9');
		expect(field('Weight')).toBe('60');
	});

	it('stay on the set just logged when a newer last time arrives before the server answers', async () => {
		const { rerender } = open({}, { lastTime });
		await fireEvent.click(screen.getByRole('button', { name: '▶ Log set 1' }));

		await rerender({ lastTime: { ...lastTime, sets: [{ reps: 6, weight: 90 }] } });

		expect(field('Reps')).toBe('8');
		expect(field('Weight')).toBe('60');
	});
});

describe('switching how the weight is read', () => {
	const perSide = { ...bench, perSideWeight: true };
	const split = { ...perSide, splitWeight: true };

	it('converts the weight of the next set, and keeps what the person changed', async () => {
		const { rerender } = open({ sets: [{ id: 1, reps: 7, weight: 60 }] });
		for (const label of ['Reps', 'Weight', 'Weight'])
			await fireEvent.click(screen.getByRole('button', { name: `Increase ${label}` }));

		await rerender({ exercise: { ...perSide, sets: [{ id: 2, reps: 7, weight: 30 }] } });

		expect(field('Per side')).toBe('31');
		expect(field('Reps')).toBe('8');
	});

	it('converts it before the first set too', async () => {
		const { rerender } = open({}, { lastTime });
		// Moved by the person, so last time no longer fills it.
		for (let i = 0; i < 2; i++)
			await fireEvent.click(screen.getByRole('button', { name: 'Increase Weight' }));

		await rerender({ exercise: perSide });
		expect(field('Per side')).toBe('31');

		await rerender({ exercise: split });
		expect(field('Left')).toBe('31');
		expect(field('Right')).toBe('31');

		await rerender({ exercise: bench });
		expect(field('Weight')).toBe('62');
	});

	it('joins left and right the way the logged sets are joined', async () => {
		const { rerender } = open({
			...split,
			sets: [{ id: 1, reps: 7, weight: 0, weightLeft: 14, weightRight: 16 }]
		});

		await rerender({ exercise: { ...perSide, sets: [{ id: 2, reps: 7, weight: 15 }] } });

		expect(field('Per side')).toBe('15');
	});

	it('reads last time in the way this exercise is tracked now', () => {
		open(
			{},
			{
				lastTime: {
					...lastTime,
					perSideWeight: true,
					splitWeight: true,
					sets: [{ reps: 8, weight: 0, weightLeft: 14, weightRight: 16 }]
				}
			}
		);

		expect(field('Weight')).toBe('30');
	});

	it('keeps total load if the mode changes while weight is hidden', async () => {
		const { rerender } = open({ ...perSide, sets: [{ id: 1, reps: 7, weight: 30 }] });

		await rerender({
			exercise: { ...bench, tracksWeight: false, sets: [{ id: 1, reps: 7, weight: 30 }] }
		});
		await rerender({ exercise: { ...bench, sets: [{ id: 1, reps: 7, weight: 30 }] } });

		expect(field('Weight')).toBe('60');
	});

	it('keeps a correction open, and converts it', async () => {
		const { rerender } = open({ sets: [{ id: 1, reps: 7, weight: 60 }] });
		await showLoggedSets();
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Increase Reps' }));

		await rerender({ exercise: { ...perSide, sets: [{ id: 1, reps: 7, weight: 30 }] } });

		expect(field('Per side')).toBe('30');
		expect(field('Reps')).toBe('8');
		expect(screen.getByRole('button', { name: '✓ Save set' })).toBeInTheDocument();
	});
});

describe('editing a logged set', () => {
	const sets = [
		{ id: 1, reps: 10, weight: 50 },
		{ id: 2, reps: 7, weight: 62.5 }
	];

	const editSet = async (index: number) => {
		await showLoggedSets();
		await fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[index]!);
	};

	it('leaves the fields for the next set as they were', async () => {
		const onUpdateSet = vi.fn();
		const { rerender } = open({ sets }, { onUpdateSet, lastTime });
		// The person has already moved the next set away from the last one.
		await fireEvent.click(screen.getByRole('button', { name: 'Increase Weight' }));

		await editSet(0);
		expect(field('Reps')).toBe('10');
		expect(field('Weight')).toBe('50');
		await fireEvent.click(screen.getByRole('button', { name: 'Increase Reps' }));
		await fireEvent.click(screen.getByRole('button', { name: '✓ Save set' }));
		// The server stores the sets again, under new numbers.
		await rerender({
			exercise: {
				...bench,
				sets: [
					{ id: 3, reps: 11, weight: 50 },
					{ id: 4, reps: 7, weight: 62.5 }
				]
			}
		});

		expect(onUpdateSet).toHaveBeenCalledWith(1, { reps: 11, weight: 50 });
		expect(field('Reps')).toBe('7');
		expect(field('Weight')).toBe('63,5');
		expect(screen.getByRole('button', { name: '▶ Log set 3' })).toBeInTheDocument();
	});

	it('gives the fields back when the edit is cancelled, after a second set was opened too', async () => {
		open({ sets });

		await editSet(0);
		await editSet(1);
		await editSet(0);
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel edit' }));

		expect(field('Reps')).toBe('7');
		expect(field('Weight')).toBe('62,5');
	});

	it('leaves the time of the next hold as it was', async () => {
		open({
			tracksReps: false,
			tracksTime: true,
			tracksWeight: false,
			sets: [
				{ id: 1, reps: 0, weight: 0, durationSeconds: 40 },
				{ id: 2, reps: 0, weight: 0, durationSeconds: 95 }
			]
		});

		await editSet(0);
		expect(field('Hold')).toBe('0:40');
		await fireEvent.click(screen.getByRole('button', { name: '✓ Save set' }));

		expect(field('Hold')).toBe('1:35');
	});

	it('leaves the left and right weights of the next set as they were', async () => {
		open({
			perSideWeight: true,
			splitWeight: true,
			sets: [
				{ id: 1, reps: 10, weight: 0, weightLeft: 10, weightRight: 12 },
				{ id: 2, reps: 10, weight: 0, weightLeft: 14, weightRight: 16 }
			]
		});

		await editSet(0);
		expect(field('Left')).toBe('10');
		await fireEvent.click(screen.getByRole('button', { name: '✓ Save set' }));

		expect(field('Left')).toBe('14');
		expect(field('Right')).toBe('16');
	});

	it('shows a hold as it was logged, with no reps made up', async () => {
		open({ sets: [{ id: 1, reps: 0, weight: 0, durationSeconds: 95 }] });
		expect(field('Reps')).toBe('12');

		await editSet(0);

		expect(field('Reps')).toBe('0');
	});
});

it('keeps the next weight before logging the first set when Weight is hidden and shown', async () => {
	const { rerender } = open({}, { lastTime });
	expect(field('Weight')).toBe('60');
	await rerender({ exercise: { ...bench, tracksWeight: false } });
	await rerender({ exercise: bench });
	expect(field('Weight')).toBe('60');
});
