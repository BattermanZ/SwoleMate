import { describe, expect, it } from 'vitest';
import {
	afterSaving,
	exercisesText,
	agoText,
	blankExercise,
	exerciseFrom,
	holdsWork,
	keyFor,
	marksOf,
	newDraft,
	requestOf,
	savedPlanOf,
	summaryOf,
	track,
	draftOf,
	type PlanDraft
} from '$lib/plans/draft';
import type { WorkoutTemplateDetail } from '$lib/types';

// The rules of `docs/decisions.md`, "Plans: the rules already settled", that a
// draft holds by itself. Whether a plan may be saved is the server's to say.

function fullBody(): WorkoutTemplateDetail {
	return {
		template: {
			id: 4,
			name: 'Full body A',
			version: 7,
			exercise_count: 3,
			times_used: 0,
			last_used_at: null,
			created_at: '2026-05-01T08:00:00Z',
			updated_at: '2026-05-02T08:00:00Z'
		},
		exercises: [
			{
				id: 40,
				template_id: 4,
				position: 0,
				exercise_type: 'Leg press',
				notes: 'Feet high',
				per_side_weight: false,
				split_weight: false,
				settings: [
					{ id: 1, template_exercise_id: 40, key: '_tracking_fields', value: 'reps,weight' },
					{ id: 2, template_exercise_id: 40, key: 'Seat', value: '4' }
				]
			},
			{
				id: 41,
				template_id: 4,
				position: 1,
				exercise_type: 'Dumbbell press',
				notes: null,
				per_side_weight: true,
				split_weight: true,
				settings: []
			},
			{
				id: 42,
				template_id: 4,
				position: 2,
				exercise_type: 'Plank',
				notes: null,
				per_side_weight: false,
				split_weight: false,
				settings: [{ id: 3, template_exercise_id: 42, key: '_tracking_fields', value: 'time' }]
			}
		]
	};
}

function editing(): PlanDraft {
	return draftOf(savedPlanOf(fullBody()));
}

describe('what a draft sends', () => {
	it('is the whole plan: its name, then each exercise with what it tracks first', () => {
		expect(requestOf(editing())).toEqual({
			name: 'Full body A',
			exercises: [
				{
					exercise_type: 'Leg press',
					notes: 'Feet high',
					per_side_weight: false,
					split_weight: false,
					settings: [
						{ key: '_tracking_fields', value: 'reps,weight' },
						{ key: 'Seat', value: '4' }
					]
				},
				{
					exercise_type: 'Dumbbell press',
					notes: null,
					per_side_weight: true,
					split_weight: true,
					settings: [{ key: '_tracking_fields', value: 'reps,weight' }]
				},
				{
					exercise_type: 'Plank',
					notes: null,
					per_side_weight: false,
					split_weight: false,
					settings: [{ key: '_tracking_fields', value: 'time' }]
				}
			]
		});
	});

	it('keeps a half-filled setting, so the server can refuse it by name', () => {
		const draft = editing();
		draft.exercises[0].settings.push({ id: 's-new', key: 'Elbow', value: '' });
		expect(requestOf(draft).exercises[0].settings).toContainEqual({ key: 'Elbow', value: '' });
	});

	it('keeps two exercises of the same name', () => {
		const draft = editing();
		draft.exercises.push(blankExercise('Leg press'));
		const names = requestOf(draft).exercises.map((exercise) => exercise.exercise_type);
		expect(names).toEqual(['Leg press', 'Dumbbell press', 'Plank', 'Leg press']);
	});

	it('sends every exercise of a plan over 64, so the server says how many to remove', () => {
		const draft = newDraft();
		for (let i = 0; i < 66; i++) draft.exercises.push(blankExercise(`Exercise ${i}`));
		expect(requestOf(draft).exercises).toHaveLength(66);
	});
});

describe('what an exercise must track', () => {
	it('tracks reps and weight when it is new', () => {
		const exercise = blankExercise('Row');
		expect([exercise.reps, exercise.time, exercise.weight]).toEqual([true, false, true]);
	});

	it('always tracks reps or time: switching the last one off switches the other on', () => {
		const repsOnly = { ...blankExercise('Push-up'), weight: false };
		const timed = track(repsOnly, 'reps', false);
		expect([timed.reps, timed.time]).toEqual([false, true]);
		const back = track(timed, 'time', false);
		expect([back.reps, back.time]).toEqual([true, false]);
	});

	it('may track reps and time together', () => {
		const both = track(blankExercise('Carry'), 'time', true);
		expect([both.reps, both.time]).toEqual([true, true]);
	});
});

describe('the parent and dependant options', () => {
	it('"Per side" needs weight: without weight it stays off', () => {
		const noWeight = { ...blankExercise('Push-up'), weight: false };
		expect(track(noWeight, 'perSide', true).perSide).toBe(false);
	});

	it('"Left and right apart" needs "Per side": without it, it stays off', () => {
		expect(track(blankExercise('Curl'), 'split', true).split).toBe(false);
		const perSide = track(blankExercise('Curl'), 'perSide', true);
		expect(track(perSide, 'split', true).split).toBe(true);
	});

	it('turning weight off clears "Per side" and "Left and right apart"', () => {
		const apart = track(track(blankExercise('Curl'), 'perSide', true), 'split', true);
		const noWeight = track(apart, 'weight', false);
		expect([noWeight.weight, noWeight.perSide, noWeight.split]).toEqual([false, false, false]);
	});

	it('turning "Per side" off clears "Left and right apart"', () => {
		const apart = track(track(blankExercise('Curl'), 'perSide', true), 'split', true);
		const whole = track(apart, 'perSide', false);
		expect([whole.weight, whole.perSide, whole.split]).toEqual([true, false, false]);
	});

	it('a saved exercise with "Per side" and no weight is read with the option cleared', () => {
		const stored = exerciseFrom({
			exercise_type: 'Side plank',
			per_side_weight: true,
			split_weight: true,
			settings: [{ key: '_tracking_fields', value: 'time' }]
		});
		expect([stored.time, stored.weight, stored.perSide, stored.split]).toEqual([
			true,
			false,
			false,
			false
		]);
	});
});

describe('the line of a closed exercise', () => {
	it('says what the exercise tracks, then its settings', () => {
		const [legPress, dumbbell, plank] = editing().exercises;
		expect(summaryOf(legPress)).toBe('Reps · Weight · Seat 4');
		expect(summaryOf(dumbbell)).toBe('Reps · Weight, left and right apart');
		expect(summaryOf(plank)).toBe('Time');
		expect(summaryOf(track(blankExercise('Curl'), 'perSide', true))).toBe('Reps · Weight per side');
		expect(summaryOf(track(blankExercise('Carry'), 'time', true))).toBe('Reps and time · Weight');
	});

	it('leaves a half-filled setting out of the line', () => {
		const draft = editing();
		draft.exercises[0].settings.push({ id: 's-new', key: 'Elbow', value: ' ' });
		expect(summaryOf(draft.exercises[0])).toBe('Reps · Weight · Seat 4');
	});
});

describe('whether a draft holds unsaved work', () => {
	it('a saved plan as it was opened holds none', () => {
		expect(holdsWork(editing())).toBe(false);
	});

	it('a change does, and putting it back does not', () => {
		const draft = editing();
		draft.name = 'Full body B';
		expect(holdsWork(draft)).toBe(true);
		draft.name = 'Full body A';
		expect(holdsWork(draft)).toBe(false);
	});

	it('the order of the exercises is part of what is saved', () => {
		const draft = editing();
		draft.exercises.reverse();
		expect(holdsWork(draft)).toBe(true);
		draft.exercises.reverse();
		expect(holdsWork(draft)).toBe(false);
	});

	it('a space at the end of a name changes nothing the person sees', () => {
		const draft = editing();
		draft.name = 'Full body A ';
		expect(holdsWork(draft)).toBe(false);
	});

	it('an empty setting row is unsaved work: it never disappears silently', () => {
		const draft = editing();
		draft.exercises[2].settings.push({ id: 's-new', key: '', value: '' });
		expect(holdsWork(draft)).toBe(true);
	});

	it('a new plan holds work once it has a name or an exercise', () => {
		const draft = newDraft();
		expect(holdsWork(draft)).toBe(false);
		draft.name = 'Leg day';
		expect(holdsWork(draft)).toBe(true);
		draft.name = '';
		draft.exercises.push(blankExercise('Squat'));
		expect(holdsWork(draft)).toBe(true);
	});
});

describe("where each of the server's refusals belongs", () => {
	const refusal = (
		rule: string,
		field: string,
		exercise: number | null,
		setting: number | null,
		message: string
	) => ({ rule, field, exercise, setting, message });

	it('a rule about the plan goes to its name or to the list', () => {
		const draft = editing();
		const marks = marksOf(
			[
				refusal('plan_name', 'name', null, null, 'Give the plan a name.'),
				refusal('exercise_count', 'exercises', null, null, 'Add at least one exercise.')
			],
			draft
		);
		expect(marks).toEqual([
			{
				message: 'Give the plan a name.',
				text: 'Give the plan a name.',
				field: 'name',
				exerciseId: null,
				settingId: null
			},
			{
				message: 'Add at least one exercise.',
				text: 'Add at least one exercise.',
				field: 'list',
				exerciseId: null,
				settingId: null
			}
		]);
	});

	it('a rule about an exercise goes to that exercise, by its place when it was sent', () => {
		const draft = editing();
		const [, dumbbell, plank] = draft.exercises;
		const marks = marksOf(
			[
				refusal('exercise_name', 'exercise_type', 1, null, 'Exercise 2 needs a name.'),
				refusal(
					'note_length',
					'notes',
					2,
					null,
					'Plank: the note is too long, 2000 characters at most.'
				),
				refusal('tracks_reps_or_time', 'tracking', 2, 0, 'Plank: track reps or time, or both.'),
				refusal(
					'per_side_needs_weight',
					'per_side_weight',
					2,
					null,
					'Plank: "Per side" needs weight.'
				),
				refusal(
					'split_needs_per_side',
					'split_weight',
					1,
					null,
					'Dumbbell press: "Left and right apart" needs "Per side".'
				)
			],
			draft
		);
		expect(marks.map((mark) => [mark.exerciseId, mark.field, mark.text])).toEqual([
			[dumbbell.id, 'exercise', 'Exercise 2 needs a name.'],
			[plank.id, 'notes', 'The note is too long, 2000 characters at most.'],
			[plank.id, 'tracks', 'Track reps or time, or both.'],
			[plank.id, 'tracks', '"Per side" needs weight.'],
			[dumbbell.id, 'tracks', '"Left and right apart" needs "Per side".']
		]);
		// The message at the top keeps the exercise's name.
		expect(marks[1].message).toBe('Plank: the note is too long, 2000 characters at most.');
	});

	it('a rule about a setting goes to that setting: what the exercise tracks is sent first', () => {
		const draft = editing();
		const legPress = draft.exercises[0];
		legPress.settings.push({ id: 's-new', key: 'Elbow', value: '' });
		const marks = marksOf(
			[
				refusal(
					'setting_incomplete',
					'settings',
					0,
					2,
					'Leg press: a setting needs a name and a value. Fill it in or remove it.'
				),
				refusal(
					'setting_count',
					'settings',
					0,
					null,
					'Leg press: an exercise holds 24 settings at most. Remove 1.'
				)
			],
			draft
		);
		expect(marks.map((mark) => [mark.exerciseId, mark.field, mark.settingId, mark.text])).toEqual([
			[
				legPress.id,
				'settings',
				's-new',
				'A setting needs a name and a value. Fill it in or remove it.'
			],
			[legPress.id, 'settings', null, 'An exercise holds 24 settings at most. Remove 1.']
		]);
	});

	it('a rule this version does not know still shows, at the top and on its exercise', () => {
		const draft = editing();
		const marks = marksOf(
			[
				refusal('rest_time', 'rest_seconds', 0, null, 'Leg press: the rest is too long.'),
				refusal('plan_colour', 'colour', null, null, 'Pick a colour.')
			],
			draft
		);
		expect(marks.map((mark) => [mark.exerciseId, mark.field])).toEqual([
			[draft.exercises[0].id, 'other'],
			[null, 'other']
		]);
	});
});

describe('a refusal about an exercise whose name holds a colon', () => {
	it('takes the whole name off the message, not what stands before the first colon', () => {
		const draft = newDraft();
		draft.name = 'Arms';
		draft.exercises.push(blankExercise('Superset: curls'));

		const [mark] = marksOf(
			[
				{
					rule: 'note_length',
					field: 'notes',
					exercise: 0,
					setting: null,
					message: 'Superset: curls: the note is too long, 2000 characters at most.'
				}
			],
			draft
		);

		expect(mark.text).toBe('The note is too long, 2000 characters at most.');
		expect(mark.message).toBe('Superset: curls: the note is too long, 2000 characters at most.');
	});
});

describe('what is left of a draft after a save', () => {
	const legDay = () => {
		const draft = newDraft();
		draft.name = 'Leg day';
		draft.exercises.push(blankExercise('Squat'));
		return draft;
	};
	const savedAs = (draft: ReturnType<typeof legDay>, name = draft.name) => ({
		id: 9,
		version: 1,
		content: { name, exercises: draft.exercises.map((exercise) => ({ ...exercise, id: 'x' })) }
	});

	it('nothing, when nothing was typed since it was sent', () => {
		const sent = legDay();
		expect(afterSaving(structuredClone(sent), sent, savedAs(sent))).toBeNull();
	});

	it('no source: the plan is a saved one from then on, also when it is deleted later', () => {
		const sent = { ...newDraft(), name: 'Full body A (copy)', from: 'copy' as const };
		const typedOn = { ...sent, name: 'Full body C' };
		expect(afterSaving(typedOn, sent, savedPlanOf(fullBody()))?.from).toBeUndefined();
	});

	it('the newer text, as unsaved changes to the plan that was saved', () => {
		const sent = legDay();
		const draft = { ...structuredClone(sent), name: 'Leg day, longer' };

		const left = afterSaving(draft, sent, savedAs(sent));

		expect(left).toMatchObject({
			name: 'Leg day, longer',
			saved: { id: 9, version: 1 },
			sent: null
		});
		// The lines keep their ids, so the open ones stay open.
		expect(left?.saved?.content.exercises[0].id).toBe(sent.exercises[0].id);
		expect(left && holdsWork(left)).toBe(true);
	});

	it('the draft, when a key used before answers with another version of the plan', () => {
		const sent = legDay();
		sent.sent = keyFor(sent, JSON.stringify(requestOf(sent)));

		const left = afterSaving(
			structuredClone(sent),
			sent,
			savedAs(sent, 'Leg day, edited elsewhere')
		);

		expect(left).toMatchObject({ name: 'Leg day', saved: { id: 9 }, sent: null });
		expect(left && holdsWork(left)).toBe(true);
	});

	it('nothing, when a key used before answers with the plan as sent', () => {
		const sent = legDay();
		sent.sent = keyFor(sent, JSON.stringify(requestOf(sent)));
		expect(afterSaving(structuredClone(sent), sent, savedAs(sent))).toBeNull();
	});
});

describe('how many exercises', () => {
	it('says one exercise, and several', () => {
		expect(exercisesText(0)).toBe('0 exercises');
		expect(exercisesText(1)).toBe('1 exercise');
		expect(exercisesText(8)).toBe('8 exercises');
	});
});

describe('the key of a new plan', () => {
	it('is the same for the same plan sent again, and new once the plan changed', () => {
		const draft = newDraft();
		draft.name = 'Leg day';
		draft.exercises.push(blankExercise('Squat'));

		const first = keyFor(draft, JSON.stringify(requestOf(draft)));
		draft.sent = first;
		expect(keyFor(draft, JSON.stringify(requestOf(draft))).key).toBe(first.key);

		draft.exercises.push(blankExercise('Lunge'));
		expect(keyFor(draft, JSON.stringify(requestOf(draft))).key).not.toBe(first.key);
	});
});

describe('when a draft was last changed', () => {
	const now = new Date('2026-12-25T12:00:00Z');
	const before = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

	it('counts in minutes, hours and days', () => {
		expect(agoText(before(0), now)).toBe('just now');
		expect(agoText(before(1), now)).toBe('1 minute ago');
		expect(agoText(before(12), now)).toBe('12 minutes ago');
		expect(agoText(before(60), now)).toBe('1 hour ago');
		expect(agoText(before(5 * 60), now)).toBe('5 hours ago');
		expect(agoText(before(24 * 60), now)).toBe('1 day ago');
		expect(agoText(before(9 * 24 * 60), now)).toBe('9 days ago');
	});

	it('a clock set back since then reads as just now', () => {
		expect(agoText(before(-30), now)).toBe('just now');
	});
});
