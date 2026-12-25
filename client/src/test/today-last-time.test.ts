import { describe, expect, it } from 'vitest';
import { getQuickPicks } from '$lib/today/controller/suggestions';
import { findLastTime } from '$lib/today/lastTime';
import type { UiExercise, UiSession } from '$lib/today/types';

let nextId = 1;

function turn(name: string, sets: Array<[number, number]>, over: Partial<UiExercise> = {}) {
	const exercise: UiExercise = {
		id: nextId++,
		name,
		notes: '',
		startedAt: '2026-12-20T09:00:00.000Z',
		endedAt: '2026-12-20T09:10:00.000Z',
		status: 'done',
		perSideWeight: false,
		splitWeight: false,
		settings: [],
		sets: sets.map(([reps, weight]) => ({ id: nextId++, reps, weight })),
		...over
	};
	return exercise;
}

const session = (startedAt: string, exercises: UiExercise[]): UiSession => ({
	id: nextId++,
	startedAt,
	notes: '',
	exercises
});

describe('the last time of an exercise, from the sessions the phone holds', () => {
	it('passes over a session where the exercise got no set', () => {
		const recent = [
			session('2026-12-22T09:00:00.000Z', [turn('Row', [])]),
			session('2026-12-20T09:00:00.000Z', [turn('row ', [[12, 30]])])
		];

		const found = findLastTime('Row', recent, {});

		expect(found?.startedAt).toBe('2026-12-20T09:00:00.000Z');
		expect(found?.sets.map((set) => set.weight)).toEqual([30]);
	});

	it('reads two turns of the exercise in one session together', () => {
		const recent = [
			session('2026-12-20T09:00:00.000Z', [
				turn('Row', [[10, 20]], { notes: 'warm' }),
				turn('Plank', [[0, 0]]),
				turn('ROW', [
					[8, 25],
					[7, 25]
				]),
				turn('Row', [], { notes: 'skipped' })
			])
		];

		const found = findLastTime('Row', recent, {});

		expect(found?.sets.map((set) => set.weight)).toEqual([20, 25, 25]);
		// Of the last turn that got a set.
		expect(found?.notes).toBe('');
	});

	it('falls back on what was fetched when no session it holds has a set of it', () => {
		const fetched = {
			row: {
				startedAt: '2026-11-01T09:00:00.000Z',
				notes: '',
				sets: [{ id: 1, reps: 12, weight: 27.5 }],
				settings: [],
				perSideWeight: false,
				splitWeight: false
			}
		};

		const found = findLastTime(
			'Row',
			[session('2026-12-22T09:00:00.000Z', [turn('Row', [])])],
			fetched
		);

		expect(found?.startedAt).toBe('2026-11-01T09:00:00.000Z');
	});
});

describe('the exercises of the last sessions', () => {
	it('names each once and cuts none, so that the screen can leave out the ones in use', () => {
		const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
		const recent = [
			session(
				'2026-12-22T09:00:00.000Z',
				names.slice(0, 5).map((name) => turn(name, [[10, 20]]))
			),
			session(
				'2026-12-20T09:00:00.000Z',
				['a ', ...names.slice(5)].map((name) => turn(name, [[10, 20]]))
			)
		];

		expect(getQuickPicks(recent)).toEqual(names);
	});
});
