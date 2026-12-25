import { describe, expect, it } from 'vitest';
import { newDraft, requestOf, savedPlanOf } from '$lib/plans/draft';
import { copyOfPlan, mergeOfPlans, planOfSession } from '$lib/plans/madeFrom';
import type { OpenSession, WorkoutTemplateDetail } from '$lib/types';

// The drafts that start from something already there: a saved plan, several of
// them, or a session. Each is a copy, taken when the draft is made.

type Line = {
	name: string;
	notes?: string | null;
	tracks?: string;
	perSide?: boolean;
	split?: boolean;
	settings?: Array<[string, string]>;
};

function settingsOf(line: Line) {
	const tracks: Array<[string, string]> = line.tracks ? [['_tracking_fields', line.tracks]] : [];
	return [...tracks, ...(line.settings ?? [])].map(([key, value]) => ({ key, value }));
}

function plan(id: number, name: string, lines: Line[]): WorkoutTemplateDetail {
	return {
		template: {
			id,
			name,
			version: 3,
			exercise_count: lines.length,
			times_used: 0,
			last_used_at: null,
			created_at: '2026-05-01T08:00:00Z',
			updated_at: '2026-05-02T08:00:00Z'
		},
		exercises: lines.map((line, position) => ({
			id: id * 100 + position,
			template_id: id,
			position,
			exercise_type: line.name,
			notes: line.notes ?? null,
			per_side_weight: line.perSide ?? false,
			split_weight: line.split ?? false,
			settings: settingsOf(line).map((setting, at) => ({
				...setting,
				id: at,
				template_exercise_id: id * 100 + position
			}))
		}))
	};
}

function session(startTime: string, lines: Line[]): OpenSession {
	return {
		id: 9,
		date: startTime,
		start_time: startTime,
		end_time: startTime,
		notes: 'A note on the whole session',
		running: false,
		counts: true,
		duration_minutes: 42,
		exercises: lines.map((line, at) => ({
			exercise: {
				id: 900 + at,
				workout_id: 9,
				exercise_type: line.name,
				start_time: startTime,
				end_time: startTime,
				notes: line.notes ?? null,
				per_side_weight: line.perSide ?? false,
				split_weight: line.split ?? false,
				settings: settingsOf(line).map((setting) => ({ ...setting, exercise_id: 900 + at }))
			},
			sets: [{ exercise_id: 900 + at, reps: 12, weight: 30 }]
		}))
	};
}

const legPress: Line = {
	name: 'Leg press',
	notes: 'Feet high',
	tracks: 'reps,weight',
	settings: [['Seat', '4']]
};
const dumbbellPress: Line = {
	name: 'Dumbbell press',
	tracks: 'reps,weight',
	perSide: true,
	split: true
};
const plank: Line = { name: 'Plank', tracks: 'time' };

const legDay = () => plan(4, 'Leg day', [legPress, plank]);
const pushDay = () => plan(5, 'Push day', [dumbbellPress, legPress]);

describe('a copy of a plan', () => {
	it('is a plan not saved yet, named after the plan, with everything it holds', () => {
		const source = savedPlanOf(legDay()).content;

		const draft = copyOfPlan(source);

		expect(draft.name).toBe('Leg day (copy)');
		expect(draft.saved).toBeNull();
		expect(draft.from).toBe('copy');
		expect(requestOf(draft).exercises).toEqual(requestOf(source).exercises);
	});

	it('has a name that fits the 120 characters of a saved one, cut between two characters', () => {
		const copyOf = (name: string) => copyOfPlan({ name, exercises: [] }).name;

		expect(copyOf('ж'.repeat(113))).toBe(`${'ж'.repeat(113)} (copy)`);
		expect(copyOf('ж'.repeat(120))).toBe(`${'ж'.repeat(113)} (copy)`);
		// One character that a string of JavaScript holds as two.
		expect(copyOf('💪'.repeat(113))).toBe(`${'💪'.repeat(113)} (copy)`);
		expect(copyOf('💪'.repeat(120))).toBe(`${'💪'.repeat(113)} (copy)`);
		// Cut right after a space: one space is left before "(copy)".
		expect(copyOf(`${'n'.repeat(112)} ${'m'.repeat(7)}`)).toBe(`${'n'.repeat(112)} (copy)`);
	});

	it('shares nothing with the plan: a change to either leaves the other as it was', () => {
		const source = savedPlanOf(legDay()).content;
		const draft = copyOfPlan(source);
		const before = JSON.stringify(requestOf(draft));

		source.exercises[0].name = 'Hack squat';
		source.exercises[0].settings[0].value = '9';
		source.exercises.pop();

		expect(JSON.stringify(requestOf(draft))).toBe(before);
		const ids = new Set(source.exercises.map((exercise) => exercise.id));
		expect(draft.exercises.some((exercise) => ids.has(exercise.id))).toBe(false);
	});
});

describe('a merge of plans', () => {
	it('joins their exercises in the order given, and keeps an exercise both hold twice', () => {
		const [legs, push] = [legDay(), pushDay()].map((detail) => savedPlanOf(detail).content);

		const draft = mergeOfPlans([push, legs]);

		expect(draft.name).toBe('Push day + Leg day');
		expect(draft.saved).toBeNull();
		expect(draft.from).toBe('merge');
		expect(draft.exercises.map((exercise) => exercise.name)).toEqual([
			'Dumbbell press',
			'Leg press',
			'Leg press',
			'Plank'
		]);
		expect(requestOf(draft).exercises).toEqual([
			...requestOf(push).exercises,
			...requestOf(legs).exercises
		]);
		// Two lines of one exercise are two lines to the editor.
		expect(new Set(draft.exercises.map((exercise) => exercise.id)).size).toBe(4);
	});

	it('keeps every exercise of a merge over the limit', () => {
		const long = (id: number, count: number) =>
			savedPlanOf(plan(id, `Circuit ${id}`, Array(count).fill(plank))).content;
		expect(mergeOfPlans([long(1, 38), long(2, 27)]).exercises).toHaveLength(65);
	});
});

describe('a plan from a session', () => {
	// Noon, so the day is the same in every time zone the tests run in.
	const day = `${new Date().getFullYear()}-06-14T12:00:00Z`;

	it('holds the exercises in order, with what each tracked and its settings', () => {
		const draft = planOfSession(session(day, [plank, dumbbellPress, legPress]));

		expect(draft.saved).toBeNull();
		expect(draft.from).toBe('session');
		expect(requestOf(draft).exercises).toEqual([
			{
				exercise_type: 'Plank',
				notes: null,
				per_side_weight: false,
				split_weight: false,
				settings: [{ key: '_tracking_fields', value: 'time' }]
			},
			{
				exercise_type: 'Dumbbell press',
				notes: null,
				per_side_weight: true,
				split_weight: true,
				settings: [{ key: '_tracking_fields', value: 'reps,weight' }]
			},
			{
				exercise_type: 'Leg press',
				notes: 'Feet high',
				per_side_weight: false,
				split_weight: false,
				settings: [
					{ key: '_tracking_fields', value: 'reps,weight' },
					{ key: 'Seat', value: '4' }
				]
			}
		]);
	});

	it('is named after the day of the session, with the year when it is an earlier one', () => {
		expect(planOfSession(session(day, [plank])).name).toMatch(/^[A-Z][a-z]{2} 14 Jun session$/);
		expect(planOfSession(session('2025-11-03T12:00:00Z', [plank])).name).toBe(
			'Mon 3 Nov 2025 session'
		);
	});
});

describe('a plan started from nothing', () => {
	it('says no source', () => {
		expect(newDraft().from).toBeUndefined();
	});
});
