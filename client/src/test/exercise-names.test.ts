import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nameKey, sameExercise } from '$lib/exercises/names';
import { findLastTime } from '$lib/today/lastTime';
import { nextPlanExercises } from '$lib/today/plan';
import { getQuickPicks, getSuggestions } from '$lib/today/controller/suggestions';
import { mergeExerciseLibrary } from '$lib/today/controller/actions/library';
import type { UiExercise, UiSession } from '$lib/today/types';

type Case = { why: string; a: string; b: string; same: boolean };

// The server's test reads the same file.
const cases: Case[] = JSON.parse(
	readFileSync(join(process.cwd(), '../server/src/exercise_names.cases.json'), 'utf8')
);

function exercise(name: string, over: Partial<UiExercise> = {}): UiExercise {
	return {
		id: 1,
		name,
		notes: '',
		startedAt: '2026-01-02T10:00:00.000Z',
		endedAt: '2026-01-02T10:20:00.000Z',
		sets: [{ id: 1, reps: 8, weight: 60 }],
		settings: [],
		perSideWeight: false,
		splitWeight: false,
		status: 'done',
		...over
	};
}

function session(id: number, names: string[]): UiSession {
	return {
		id,
		startedAt: '2026-01-02T10:00:00.000Z',
		endedAt: '2026-01-02T11:00:00.000Z',
		notes: '',
		exercises: names.map((name, index) => exercise(name, { id: id * 10 + index }))
	};
}

describe('two names are the same exercise', () => {
	it('holds the cases the server is tested against', () => {
		expect(cases.length).toBeGreaterThan(5);
	});

	it.each(cases)('$why', ({ a, b, same }) => {
		expect(sameExercise(a, b)).toBe(same);
		expect(sameExercise(b, a)).toBe(same);
		expect(nameKey(a) === nameKey(b)).toBe(same);
	});
});

describe('every comparison of names in Today follows the rule', () => {
	it('finds last time under another spelling, and not under a name with another inner space', () => {
		const recent = [session(1, ['bench PRESS '])];

		expect(findLastTime('Bench press', recent, {})?.sets).toHaveLength(1);
		expect(findLastTime('Bench  press', recent, {})).toBeUndefined();
	});

	it('finds what was fetched for an exercise under another spelling', () => {
		const fetched = {
			[nameKey('Lat pulldown')]: {
				startedAt: '2026-01-02T10:00:00.000Z',
				notes: '',
				sets: [],
				settings: [],
				perSideWeight: false,
				splitWeight: false
			}
		};

		expect(findLastTime(' LAT PULLDOWN', [], fetched)).toBeDefined();
		expect(findLastTime('Lat pull down', [], fetched)).toBeUndefined();
	});

	it('takes an exercise of the plan as done under another spelling', () => {
		const plan = {
			id: 1,
			name: 'Pull day',
			exercises: [
				{ position: 0, exercise_type: 'Seated row' },
				{ position: 1, exercise_type: 'Lat pulldown' }
			]
		};

		const left = nextPlanExercises(plan, [{ name: 'seated ROW ' }, { name: 'Lat pull down' }]);

		expect(left.map((planned) => planned.name)).toEqual(['Lat pulldown']);
	});

	it('offers an exercise once among the quick picks, under its latest spelling', () => {
		const picks = getQuickPicks([
			session(2, ['Bench Press', 'Squat']),
			session(1, ['bench press'])
		]);

		expect(picks).toEqual(['Bench Press', 'Squat']);
	});

	it('does not suggest an exercise the session holds under another spelling', () => {
		const active = { ...session(3, [' bench press']), endedAt: undefined };

		expect(getSuggestions('bench', [], active, ['Bench Press', 'Bench dip'])).toEqual([
			'Bench dip'
		]);
	});

	it('keeps one name per exercise in the library, the one from the history', () => {
		expect(mergeExerciseLibrary(['Bench Press', 'Squat'], ['bench press '])).toEqual([
			'bench press',
			'Squat'
		]);
	});
});
