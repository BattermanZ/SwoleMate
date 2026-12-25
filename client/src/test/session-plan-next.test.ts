import { describe, expect, it } from 'vitest';
import { nextPlanExercises, planOfTemplate } from '$lib/today/plan';
import type { SessionPlan } from '$lib/types';
import type { UiExercise } from '$lib/today/types';

const pushDay: SessionPlan = {
	id: 4,
	name: 'Push day',
	exercises: [
		{
			position: 0,
			exercise_type: 'Bench Press',
			notes: 'Touch the chest',
			per_side_weight: false,
			split_weight: false,
			settings: [
				{ key: 'Bench', value: 'Flat' },
				{ key: '_tracking_fields', value: 'reps,weight' }
			]
		},
		{
			position: 1,
			exercise_type: 'Plank',
			notes: null,
			per_side_weight: false,
			split_weight: false,
			settings: [{ key: '_tracking_fields', value: 'time' }]
		},
		{
			position: 2,
			exercise_type: 'Dumbbell Press',
			notes: null,
			per_side_weight: true,
			split_weight: true,
			settings: []
		},
		{
			position: 3,
			exercise_type: 'Bench Press',
			notes: null,
			per_side_weight: false,
			split_weight: false,
			settings: []
		}
	]
};

function logged(name: string): Pick<UiExercise, 'name'> {
	return { name };
}

function names(plan: SessionPlan | undefined, exercises: Array<Pick<UiExercise, 'name'>>) {
	return nextPlanExercises(plan, exercises).map((exercise) => exercise.name);
}

describe('the next exercises of a session started from a plan', () => {
	it('is the whole plan, in its order, before anything is logged', () => {
		expect(nextPlanExercises(pushDay, [])).toEqual([
			{
				position: 0,
				name: 'Bench Press',
				notes: 'Touch the chest',
				perSideWeight: false,
				splitWeight: false,
				tracksReps: true,
				tracksTime: false,
				tracksWeight: true,
				settings: [{ key: 'Bench', value: 'Flat' }]
			},
			{
				position: 1,
				name: 'Plank',
				notes: undefined,
				perSideWeight: false,
				splitWeight: false,
				tracksReps: false,
				tracksTime: true,
				tracksWeight: false,
				settings: []
			},
			{
				position: 2,
				name: 'Dumbbell Press',
				notes: undefined,
				perSideWeight: true,
				splitWeight: true,
				tracksReps: true,
				tracksTime: false,
				tracksWeight: true,
				settings: []
			},
			{
				position: 3,
				name: 'Bench Press',
				notes: undefined,
				perSideWeight: false,
				splitWeight: false,
				tracksReps: true,
				tracksTime: false,
				tracksWeight: true,
				settings: []
			}
		]);
	});

	it('leaves out what the session already holds, whatever the order it was done in', () => {
		expect(names(pushDay, [logged('Dumbbell Press'), logged('Bench Press')])).toEqual([
			'Plank',
			'Bench Press'
		]);
	});

	it('keeps the second turn of an exercise the plan holds twice', () => {
		const next = nextPlanExercises(pushDay, [logged('Bench Press')]);
		expect(next.map((exercise) => exercise.position)).toEqual([1, 2, 3]);
		expect(names(pushDay, [logged('Bench Press'), logged('Bench Press')])).toEqual([
			'Plank',
			'Dumbbell Press'
		]);
	});

	it('ignores an exercise from outside the plan', () => {
		expect(names(pushDay, [logged('Squat'), logged('Plank')])).toEqual([
			'Bench Press',
			'Dumbbell Press',
			'Bench Press'
		]);
	});

	it('brings an exercise back when it is removed from the session', () => {
		const withPlank = names(pushDay, [logged('Bench Press'), logged('Plank')]);
		const withoutPlank = names(pushDay, [logged('Bench Press')]);
		expect(withPlank).toEqual(['Dumbbell Press', 'Bench Press']);
		expect(withoutPlank).toEqual(['Plank', 'Dumbbell Press', 'Bench Press']);
	});

	it('is empty once everything is done, and for a session without a plan', () => {
		const all = pushDay.exercises.map((exercise) => logged(exercise.exercise_type));
		expect(nextPlanExercises(pushDay, all)).toEqual([]);
		expect(nextPlanExercises(undefined, [logged('Squat')])).toEqual([]);
	});

	it('compares names by the one rule: capitals and spaces at the ends make no difference', () => {
		expect(names(pushDay, [logged(' Plank '), logged('bench press')])).toEqual([
			'Dumbbell Press',
			'Bench Press'
		]);
		expect(names(pushDay, [logged('Bench  Press')])).toEqual([
			'Bench Press',
			'Plank',
			'Dumbbell Press',
			'Bench Press'
		]);
	});
});

describe('the copy of a plan a device starts a session from', () => {
	it('holds the id, the name and the exercises in the order of the plan', () => {
		const plan = planOfTemplate({
			template: {
				id: 9,
				name: 'Leg day',
				version: 1,
				exercise_count: 2,
				times_used: 0,
				last_used_at: null,
				created_at: '2026-05-01T08:00:00Z',
				updated_at: '2026-05-02T08:00:00Z'
			},
			exercises: [
				{
					id: 31,
					template_id: 9,
					position: 1,
					exercise_type: 'Leg Curl',
					notes: null,
					per_side_weight: false,
					split_weight: false,
					settings: []
				},
				{
					id: 30,
					template_id: 9,
					position: 0,
					exercise_type: 'Squat',
					notes: 'Below parallel',
					per_side_weight: false,
					split_weight: false,
					settings: [{ id: 5, template_exercise_id: 30, key: 'Bar', value: 'High' }]
				}
			]
		});

		expect(plan).toEqual({
			id: 9,
			name: 'Leg day',
			exercises: [
				{
					position: 0,
					exercise_type: 'Squat',
					notes: 'Below parallel',
					per_side_weight: false,
					split_weight: false,
					settings: [{ key: 'Bar', value: 'High' }]
				},
				{
					position: 1,
					exercise_type: 'Leg Curl',
					notes: null,
					per_side_weight: false,
					split_weight: false,
					settings: []
				}
			]
		});
	});
});
