import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The one editor for a plan, new or saved, against the server that checks
// every rule for a plan (`docs/decisions.md`, "Plans: the rules already
// settled"). The API is the seam: each test gives the server's answer.

const api = vi.hoisted(() => ({
	createWorkoutTemplate: vi.fn(),
	deleteWorkoutTemplate: vi.fn(),
	getExerciseTypes: vi.fn(),
	getLastExerciseData: vi.fn(),
	getWorkoutTemplate: vi.fn(),
	updateWorkoutTemplate: vi.fn()
}));
const goto = vi.hoisted(() => vi.fn(async () => undefined));
/** What the editor asked to hear about a navigation that starts. */
const navigation = vi.hoisted(() => ({
	starts: [] as Array<(to: { to: { url: URL } | null; willUnload: boolean }) => void>
}));

vi.mock('$lib/api', async (original) => ({
	...(await original<typeof import('$lib/api')>()),
	...api
}));
vi.mock('$app/navigation', () => ({
	goto,
	beforeNavigate: (heard: (typeof navigation.starts)[number]) => navigation.starts.push(heard)
}));

import { ApiError } from '$lib/api';
import PlanEditor from '$lib/components/plans/PlanEditor.svelte';
import {
	blankExercise,
	draftOf,
	newDraft,
	savedPlanOf,
	type PlanDraft,
	type Refusal
} from '$lib/plans/draft';
import { keepDraft, readDraft } from '$lib/plans/draftStore';
import type { WorkoutTemplateDetail } from '$lib/types';

const ME = 7;
const DRAFT_KEY = 'swolemate:u7:plans.draft';

/** "Full body A" as the server holds it: three exercises, each tracked its own way. */
function fullBody(version = 3, name = 'Full body A'): WorkoutTemplateDetail {
	return {
		template: {
			id: 4,
			name,
			version,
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
				notes: null,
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

/** The server's answer to a plan that breaks rules. */
function refused(...refusals: Refusal[]): ApiError {
	const error = refusals.map((refusal) => refusal.message).join(' ');
	return new ApiError(400, error, { error, code: 'plan_refused', refusals });
}

/** The server's answer to an update that started from an older version. */
function changedElsewhere(current: WorkoutTemplateDetail): ApiError {
	const error =
		'This plan was changed somewhere else after you opened it, so nothing was saved. Open it again to see it as it is now.';
	return new ApiError(409, error, { error, code: 'plan_changed', current });
}

const notFound = () =>
	new ApiError(404, 'Template #4 not found', { error: 'Template #4 not found' });
const noConnection = () => new TypeError('Failed to fetch');

async function openSaved(detail: WorkoutTemplateDetail = fullBody()) {
	api.getWorkoutTemplate.mockResolvedValue(detail);
	const view = render(PlanEditor, { props: { target: 4, accountId: ME } });
	await screen.findByDisplayValue(detail.template.name);
	return view;
}

function openNew() {
	return render(PlanEditor, { props: { target: 'new', accountId: ME } });
}

const state = () => screen.getByRole('status', { name: 'Where this plan stands' });
const saveButton = () => screen.getByRole('button', { name: 'Save plan' });
const planName = () => screen.getByPlaceholderText('Leg day, Full body A…') as HTMLInputElement;
const lineButton = (name: string) =>
	screen.getByRole('button', { name: new RegExp(`\\d+\\. ${name}`) });
const line = (name: string) => within(lineButton(name).closest('[data-entry]') as HTMLElement);
const order = () =>
	screen
		.getAllByRole('button', { name: /^\d+\. / })
		.map((button) => button.querySelector('.t')?.textContent);

/** One of the options under "It tracks" of an open line. */
const option = (inLine: ReturnType<typeof within>, label: string) =>
	within(inLine.getByRole('group', { name: 'It tracks' })).getByRole('button', { name: label });

async function openLine(name: string) {
	await fireEvent.click(lineButton(name));
	return line(name);
}

async function type(input: HTMLElement, value: string) {
	await fireEvent.input(input, { target: { value } });
}

async function addExercise(name: string) {
	await type(screen.getByPlaceholderText('Search your exercises, or type a new one…'), name);
	await fireEvent.click(
		await screen.findByRole('button', { name: new RegExp(`^(Add “)?${name}`) })
	);
}

function fromAnotherTab(draft: PlanDraft | null) {
	const newValue = draft ? JSON.stringify(draft) : null;
	if (newValue) localStorage.setItem(DRAFT_KEY, newValue);
	else localStorage.removeItem(DRAFT_KEY);
	window.dispatchEvent(new StorageEvent('storage', { key: DRAFT_KEY, newValue }));
}

/** The person taps a link: the page it names starts to load, and this one stays until it has. */
function navigationStartsTo(path: string) {
	for (const heard of navigation.starts) {
		heard({ to: { url: new URL(path, 'http://localhost') }, willUnload: false });
	}
}

function pending<T>() {
	let resolve: (value: T) => void = () => undefined;
	let reject: (reason: unknown) => void = () => undefined;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	vi.clearAllMocks();
	navigation.starts.length = 0;
	Element.prototype.scrollIntoView = vi.fn();
	api.getExerciseTypes.mockResolvedValue(['Leg press', 'Plank']);
	api.getLastExerciseData.mockResolvedValue(null);
});

describe('A saved plan in the editor', () => {
	it('shows one closed line per exercise, and "No changes"', async () => {
		await openSaved();

		expect(screen.getByRole('heading', { name: 'Edit plan' })).toBeInTheDocument();
		expect(order()).toEqual(['1. Leg press', '2. Dumbbell press', '3. Plank']);
		expect(lineButton('Leg press')).toHaveTextContent('Reps · Weight · Seat 4');
		expect(lineButton('Dumbbell press')).toHaveTextContent('Reps · Weight, left and right apart');
		expect(lineButton('Plank')).toHaveTextContent('Time');
		for (const button of screen.getAllByRole('button', { name: /^\d+\. / })) {
			expect(button).toHaveAttribute('aria-expanded', 'false');
		}
		expect(screen.queryByText('It tracks')).not.toBeInTheDocument();
		expect(screen.getByText('3 of 64')).toBeInTheDocument();
		expect(state()).toHaveTextContent('No changes');
		expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
		// Nothing is kept for a plan as it is saved.
		expect(readDraft(ME)).toBeNull();
	});

	it('opens a line on tap: what it tracks, a note and its settings', async () => {
		await openSaved();

		const legPress = await openLine('Leg press');

		expect(lineButton('Leg press')).toHaveAttribute('aria-expanded', 'true');
		expect(option(legPress, 'Reps')).toHaveAttribute('aria-pressed', 'true');
		expect(option(legPress, 'Time')).toHaveAttribute('aria-pressed', 'false');
		expect(option(legPress, 'Weight')).toHaveAttribute('aria-pressed', 'true');
		expect(legPress.getByPlaceholderText('Cues, tempo…')).toHaveValue('');
		expect(legPress.getByDisplayValue('Seat')).toBeInTheDocument();
		expect(legPress.getByDisplayValue('4')).toBeInTheDocument();
		// Opening a line changes nothing.
		expect(state()).toHaveTextContent('No changes');
	});

	it('an edited plan put back to its saved state shows "No changes"', async () => {
		await openSaved();

		await type(planName(), 'Full body B');
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
		expect(readDraft(ME)?.name).toBe('Full body B');

		await type(planName(), 'Full body A');
		expect(state()).toHaveTextContent('No changes');
		expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();

		// The same through a line: an option switched, then switched back.
		const plank = await openLine('Plank');
		await fireEvent.click(option(plank, 'Reps'));
		expect(state()).toHaveTextContent('Unsaved changes');
		await fireEvent.click(option(plank, 'Reps'));
		expect(state()).toHaveTextContent('No changes');
	});

	it('sends the version of the plan it loaded, then the one each save gives back', async () => {
		api.updateWorkoutTemplate
			.mockResolvedValueOnce(fullBody(4, 'Full body B'))
			.mockResolvedValueOnce(fullBody(5, 'Full body C'));
		await openSaved();

		await type(planName(), 'Full body B');
		await fireEvent.click(saveButton());
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		await type(planName(), 'Full body C');
		await fireEvent.click(saveButton());
		await waitFor(() => expect(api.updateWorkoutTemplate).toHaveBeenCalledTimes(2));

		const [first, second] = api.updateWorkoutTemplate.mock.calls;
		expect(first[0]).toBe(4);
		expect(first[1]).toMatchObject({ name: 'Full body B', version: 3 });
		expect(first[1].exercises).toHaveLength(3);
		expect(second[1]).toMatchObject({ name: 'Full body C', version: 4 });
	});

	it('stays open on the saved plan after a save, its lines as they were', async () => {
		api.updateWorkoutTemplate.mockResolvedValue(fullBody(4, 'Full body B'));
		await openSaved();
		await openLine('Leg press');
		await type(planName(), 'Full body B');

		await fireEvent.click(saveButton());

		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		expect(screen.getByText('Saved Full body B.')).toBeInTheDocument();
		expect(planName()).toHaveValue('Full body B');
		expect(lineButton('Leg press')).toHaveAttribute('aria-expanded', 'true');
		expect(goto).not.toHaveBeenCalled();
		// The save removed the draft.
		expect(readDraft(ME)).toBeNull();
	});

	it('shows the plan the address names when two were opened one after the other', async () => {
		const pullDay = fullBody(1, 'Pull day');
		pullDay.template.id = 5;
		const answers = new Map<number, (detail: WorkoutTemplateDetail) => void>();
		api.getWorkoutTemplate.mockImplementation(
			(id: number) => new Promise((resolve) => answers.set(id, resolve))
		);

		const view = render(PlanEditor, { props: { target: 4, accountId: ME } });
		await waitFor(() => expect(answers.has(4)).toBe(true));
		await view.rerender({ target: 5, accountId: ME });
		await waitFor(() => expect(answers.has(5)).toBe(true));
		answers.get(5)?.(pullDay);
		await screen.findByDisplayValue('Pull day');
		// The answer for the first plan comes last, and is dropped.
		answers.get(4)?.(fullBody());
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(planName()).toHaveValue('Pull day');
	});

	it('says so when the plan no longer exists', async () => {
		api.getWorkoutTemplate.mockRejectedValue(notFound());
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		expect(await screen.findByRole('alert')).toHaveTextContent('This plan no longer exists.');
		expect(screen.queryByRole('button', { name: 'Save plan' })).not.toBeInTheDocument();
	});

	it('says so when the plan cannot be loaded, and tries again on request', async () => {
		api.getWorkoutTemplate.mockRejectedValueOnce(noConnection()).mockResolvedValueOnce(fullBody());
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'This plan could not be loaded. There is no connection.'
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

		expect(await screen.findByDisplayValue('Full body A')).toBeInTheDocument();
	});
});

describe('The rules a draft holds by itself', () => {
	it('what an exercise must track: reps or time, so the last one off switches the other on', async () => {
		await openSaved();
		const plank = await openLine('Plank');

		// Plank tracks time only. Switching time off leaves it tracking reps.
		await fireEvent.click(option(plank, 'Time'));

		expect(option(plank, 'Time')).toHaveAttribute('aria-pressed', 'false');
		expect(option(plank, 'Reps')).toHaveAttribute('aria-pressed', 'true');
		expect(lineButton('Plank')).toHaveTextContent('Reps');
	});

	it('the parent and dependant options: turning a parent off clears what depends on it', async () => {
		api.updateWorkoutTemplate.mockResolvedValue(fullBody(4));
		await openSaved();
		const dumbbell = await openLine('Dumbbell press');
		const its = (label: string) => option(dumbbell, label);
		expect(its('Per side')).toHaveAttribute('aria-pressed', 'true');
		expect(its('Left and right apart')).toHaveAttribute('aria-pressed', 'true');

		// "Per side" off: "Left and right apart" goes with it, and cannot be switched.
		await fireEvent.click(its('Per side'));
		expect(its('Left and right apart')).toHaveAttribute('aria-pressed', 'false');
		expect(its('Left and right apart')).toBeDisabled();

		// Back on, both, then weight off: both go, and neither can be switched.
		await fireEvent.click(its('Per side'));
		await fireEvent.click(its('Left and right apart'));
		expect(lineButton('Dumbbell press')).toHaveTextContent('Weight, left and right apart');
		await fireEvent.click(its('Weight'));
		expect(its('Per side')).toHaveAttribute('aria-pressed', 'false');
		expect(its('Per side')).toBeDisabled();
		expect(its('Left and right apart')).toBeDisabled();

		await fireEvent.click(saveButton());
		await waitFor(() => expect(api.updateWorkoutTemplate).toHaveBeenCalledTimes(1));
		expect(api.updateWorkoutTemplate.mock.calls[0][1].exercises[1]).toMatchObject({
			per_side_weight: false,
			split_weight: false,
			settings: [{ key: '_tracking_fields', value: 'reps' }]
		});
	});

	it('keeps duplicates: the same exercise twice is two lines, and both are sent', async () => {
		api.updateWorkoutTemplate.mockResolvedValue(fullBody(4));
		await openSaved();

		await addExercise('Leg press');

		expect(order()).toEqual(['1. Leg press', '2. Dumbbell press', '3. Plank', '4. Leg press']);
		await fireEvent.click(saveButton());
		await waitFor(() => expect(api.updateWorkoutTemplate).toHaveBeenCalledTimes(1));
		const sent = api.updateWorkoutTemplate.mock.calls[0][1].exercises;
		expect(sent.map((exercise: { exercise_type: string }) => exercise.exercise_type)).toEqual([
			'Leg press',
			'Dumbbell press',
			'Plank',
			'Leg press'
		]);
	});

	it('complete settings: a half-filled setting is sent as typed and never dropped', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(
			refused({
				rule: 'setting_incomplete',
				field: 'settings',
				exercise: 0,
				setting: 2,
				message: 'Leg press: a setting needs a name and a value. Fill it in or remove it.'
			})
		);
		await openSaved();
		const legPress = await openLine('Leg press');
		await fireEvent.click(legPress.getByRole('button', { name: '+ Setting' }));
		await type(legPress.getByRole('textbox', { name: 'Setting 2' }), 'Elbow');

		await fireEvent.click(saveButton());

		await waitFor(() => expect(api.updateWorkoutTemplate).toHaveBeenCalledTimes(1));
		expect(api.updateWorkoutTemplate.mock.calls[0][1].exercises[0].settings).toEqual([
			{ key: '_tracking_fields', value: 'reps,weight' },
			{ key: 'Seat', value: '4' },
			{ key: 'Elbow', value: '' }
		]);
		expect(await legPress.findByDisplayValue('Elbow')).toBeInTheDocument();
	});

	it('1 to 64 exercises: the count shows against 64, and the server says when it does not fit', async () => {
		api.createWorkoutTemplate.mockRejectedValue(
			refused({
				rule: 'exercise_count',
				field: 'exercises',
				exercise: null,
				setting: null,
				message: 'A plan holds 64 exercises at most. Remove 1.'
			})
		);
		const draft = newDraft();
		draft.name = 'Long circuit';
		for (let i = 1; i <= 65; i++) draft.exercises.push(blankExercise(`Station ${i}`));
		keepDraft(ME, draft);
		openNew();

		expect(screen.getByText('65 of 64')).toBeInTheDocument();
		await fireEvent.click(saveButton());

		await waitFor(() => expect(api.createWorkoutTemplate).toHaveBeenCalledTimes(1));
		expect(api.createWorkoutTemplate.mock.calls[0][0].exercises).toHaveLength(65);
		const exercises = screen.getByRole('heading', { name: /Exercises/ }).closest('section');
		expect(
			await within(exercises as HTMLElement).findByText(
				'A plan holds 64 exercises at most. Remove 1.'
			)
		).toBeInTheDocument();
	});
});

describe("The server's refusals, each next to the field it concerns", () => {
	type Case = {
		rule: string;
		refusal: Refusal;
		/** The words next to the field. */
		shown: string;
		/** Where they stand. */
		where: 'name' | 'list' | 'Exercise' | 'It tracks' | 'Note for next time' | 'Settings';
	};
	const about = (
		rule: string,
		field: string,
		exercise: number | null,
		setting: number | null,
		message: string
	): Refusal => ({ rule, field, exercise, setting, message });

	const cases: Case[] = [
		{
			rule: 'plan_name',
			refusal: about('plan_name', 'name', null, null, 'Give the plan a name.'),
			shown: 'Give the plan a name.',
			where: 'name'
		},
		{
			rule: 'exercise_count, none',
			refusal: about('exercise_count', 'exercises', null, null, 'Add at least one exercise.'),
			shown: 'Add at least one exercise.',
			where: 'list'
		},
		{
			rule: 'exercise_count, too many',
			refusal: about(
				'exercise_count',
				'exercises',
				null,
				null,
				'A plan holds 64 exercises at most. Remove 3.'
			),
			shown: 'A plan holds 64 exercises at most. Remove 3.',
			where: 'list'
		},
		{
			rule: 'exercise_name',
			refusal: about('exercise_name', 'exercise_type', 1, null, 'Exercise 2 needs a name.'),
			shown: 'Exercise 2 needs a name.',
			where: 'Exercise'
		},
		{
			rule: 'note_length',
			refusal: about(
				'note_length',
				'notes',
				1,
				null,
				'Dumbbell press: the note is too long, 2000 characters at most.'
			),
			shown: 'The note is too long, 2000 characters at most.',
			where: 'Note for next time'
		},
		{
			rule: 'tracks_reps_or_time',
			refusal: about(
				'tracks_reps_or_time',
				'tracking',
				1,
				0,
				'Dumbbell press: track reps or time, or both.'
			),
			shown: 'Track reps or time, or both.',
			where: 'It tracks'
		},
		{
			rule: 'setting_length, of what it tracks',
			refusal: about(
				'setting_length',
				'tracking',
				1,
				0,
				'Dumbbell press: what it tracks is too long, 500 characters at most.'
			),
			shown: 'What it tracks is too long, 500 characters at most.',
			where: 'It tracks'
		},
		{
			rule: 'per_side_needs_weight',
			refusal: about(
				'per_side_needs_weight',
				'per_side_weight',
				1,
				null,
				'Dumbbell press: "Per side" needs weight.'
			),
			shown: '"Per side" needs weight.',
			where: 'It tracks'
		},
		{
			rule: 'split_needs_per_side',
			refusal: about(
				'split_needs_per_side',
				'split_weight',
				1,
				null,
				'Dumbbell press: "Left and right apart" needs "Per side".'
			),
			shown: '"Left and right apart" needs "Per side".',
			where: 'It tracks'
		},
		{
			rule: 'setting_incomplete',
			refusal: about(
				'setting_incomplete',
				'settings',
				1,
				1,
				'Dumbbell press: a setting needs a name and a value. Fill it in or remove it.'
			),
			shown: 'A setting needs a name and a value. Fill it in or remove it.',
			where: 'Settings'
		},
		{
			rule: 'setting_length',
			refusal: about(
				'setting_length',
				'settings',
				1,
				1,
				'Dumbbell press: the name of a setting is too long, 100 characters at most.'
			),
			shown: 'The name of a setting is too long, 100 characters at most.',
			where: 'Settings'
		},
		{
			rule: 'setting_count',
			refusal: about(
				'setting_count',
				'settings',
				1,
				null,
				'Dumbbell press: an exercise holds 24 settings at most. Remove 2.'
			),
			shown: 'An exercise holds 24 settings at most. Remove 2.',
			where: 'Settings'
		}
	];

	it.each(cases)('$rule', async ({ refusal, shown, where }) => {
		api.updateWorkoutTemplate.mockRejectedValue(refused(refusal));
		await openSaved();
		// One setting on the second exercise, so a refusal can name it.
		const dumbbell = await openLine('Dumbbell press');
		await fireEvent.click(dumbbell.getByRole('button', { name: '+ Setting' }));
		await type(dumbbell.getByRole('textbox', { name: 'Setting 1' }), 'Bench');
		await fireEvent.click(lineButton('Dumbbell press'));
		await type(planName(), 'Full body A, typed');

		await fireEvent.click(saveButton());

		// At the top, in the server's words.
		const top = await screen.findByText('This plan cannot be saved yet.');
		expect(top.closest('[role="alert"]')).toHaveTextContent(refusal.message);
		expect(state()).toHaveTextContent('1 thing to fix before it can be saved');

		// And on the field.
		if (where === 'name') {
			expect(planName()).toHaveAttribute('aria-invalid', 'true');
			expect(planName().closest('section')).toHaveTextContent(shown);
		} else if (where === 'list') {
			const exercises = screen.getByRole('heading', { name: /Exercises/ }).closest('section');
			expect(within(exercises as HTMLElement).getByText(shown)).toBeInTheDocument();
		} else {
			// The line opened by itself: a refusal inside a closed line would not be seen.
			expect(lineButton('Dumbbell press')).toHaveAttribute('aria-expanded', 'true');
			const inLine = line('Dumbbell press');
			const field =
				where === 'It tracks' || where === 'Settings'
					? inLine.getByRole('group', { name: where })
					: (inLine.getByText(where).closest('label') as HTMLElement);
			expect(field).toHaveTextContent(shown);
			// The other exercises are not marked, and stay closed.
			expect(lineButton('Leg press')).toHaveAttribute('aria-expanded', 'false');
		}

		// Nothing typed is lost, and nothing was saved.
		expect(planName()).toHaveValue('Full body A, typed');
		expect(readDraft(ME)?.name).toBe('Full body A, typed');
		expect(readDraft(ME)?.exercises[1].settings[0].key).toBe('Bench');
	});

	it('marks the setting the server names, and its empty half', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(
			refused(
				about(
					'setting_incomplete',
					'settings',
					0,
					2,
					'Leg press: a setting needs a name and a value. Fill it in or remove it.'
				)
			)
		);
		await openSaved();
		const legPress = await openLine('Leg press');
		await fireEvent.click(legPress.getByRole('button', { name: '+ Setting' }));
		await type(legPress.getByRole('textbox', { name: 'Setting 2' }), 'Elbow');

		await fireEvent.click(saveButton());
		await screen.findByText('This plan cannot be saved yet.');

		expect(legPress.getByRole('textbox', { name: 'Value of setting 2' })).toHaveAttribute(
			'aria-invalid',
			'true'
		);
		expect(legPress.getByRole('textbox', { name: 'Setting 2' })).toHaveAttribute(
			'aria-invalid',
			'false'
		);
		expect(legPress.getByRole('textbox', { name: 'Setting 1' })).toHaveAttribute(
			'aria-invalid',
			'false'
		);
	});

	it('shows every problem at once, and brings the list of them into view', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(
			refused(
				about('plan_name', 'name', null, null, 'Give the plan a name.'),
				about('exercise_name', 'exercise_type', 0, null, 'Exercise 1 needs a name.'),
				about(
					'note_length',
					'notes',
					2,
					null,
					'Plank: the note is too long, 2000 characters at most.'
				)
			)
		);
		await openSaved();
		await type(planName(), '');

		await fireEvent.click(saveButton());

		const top = (await screen.findByText('This plan cannot be saved yet.')).closest(
			'[role="alert"]'
		) as HTMLElement;
		expect(top).toHaveTextContent('Give the plan a name.');
		expect(top).toHaveTextContent('Exercise 1 needs a name.');
		expect(top).toHaveTextContent('Plank: the note is too long, 2000 characters at most.');
		expect(state()).toHaveTextContent('3 things to fix before it can be saved');
		expect(lineButton('Leg press')).toHaveAttribute('aria-expanded', 'true');
		expect(lineButton('Plank')).toHaveAttribute('aria-expanded', 'true');
		expect(lineButton('Dumbbell press')).toHaveAttribute('aria-expanded', 'false');
		expect(top.parentElement?.scrollIntoView).toHaveBeenCalledWith(
			expect.objectContaining({ block: 'nearest' })
		);
	});

	it('takes a mark away when its field is changed, and asks the server again at the next save', async () => {
		api.updateWorkoutTemplate
			.mockRejectedValueOnce(
				refused(
					about('plan_name', 'name', null, null, 'Give the plan a name.'),
					about('exercise_name', 'exercise_type', 0, null, 'Exercise 1 needs a name.')
				)
			)
			.mockResolvedValueOnce(fullBody(4, 'Full body B'));
		await openSaved();
		await type(planName(), '');
		await fireEvent.click(saveButton());
		await screen.findByText('This plan cannot be saved yet.');

		await type(planName(), 'Full body B');
		expect(screen.queryByText('Give the plan a name.')).not.toBeInTheDocument();
		expect(state()).toHaveTextContent('1 thing to fix before it can be saved');

		await type(line('Leg press').getByDisplayValue('Leg press'), 'Leg press, wide');
		expect(screen.queryByText('This plan cannot be saved yet.')).not.toBeInTheDocument();
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');

		await fireEvent.click(saveButton());
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
	});
});

describe('A save the server refuses as stale', () => {
	async function saveOverANewerPlan() {
		const theirs = fullBody(9, 'Full body A, from the laptop');
		theirs.exercises.pop();
		api.updateWorkoutTemplate.mockRejectedValueOnce(changedElsewhere(theirs));
		await openSaved();
		await type(planName(), 'Full body A, from the phone');
		await fireEvent.click(saveButton());
		return theirs;
	}

	it('keeps the draft and says what happened, with the two ways on', async () => {
		await saveOverANewerPlan();

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent(
			'This plan was changed somewhere else after you started editing it. Nothing was saved. Your version is still here, kept on this phone. The saved plan is now “Full body A, from the laptop”, with 2 exercises.'
		);
		expect(within(alert).getByRole('button', { name: 'Save mine over it' })).toBeInTheDocument();
		expect(
			within(alert).getByRole('button', { name: 'Discard mine and show the saved plan' })
		).toBeInTheDocument();
		// The draft is as typed, on the screen and on the device.
		expect(planName()).toHaveValue('Full body A, from the phone');
		expect(order()).toEqual(['1. Leg press', '2. Dumbbell press', '3. Plank']);
		expect(readDraft(ME)?.name).toBe('Full body A, from the phone');
		expect(readDraft(ME)?.exercises).toHaveLength(3);
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
	});

	it('"Save mine over it" saves the draft over the newer plan, on the person\'s word', async () => {
		await saveOverANewerPlan();
		api.updateWorkoutTemplate.mockResolvedValueOnce(fullBody(10, 'Full body A, from the phone'));

		await fireEvent.click(await screen.findByRole('button', { name: 'Save mine over it' }));

		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		const second = api.updateWorkoutTemplate.mock.calls[1];
		expect(second[1]).toMatchObject({ name: 'Full body A, from the phone', version: 9 });
		expect(second[1].exercises).toHaveLength(3);
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(readDraft(ME)).toBeNull();
	});

	it('"Discard mine and show the saved plan" shows the newer plan and removes the draft', async () => {
		await saveOverANewerPlan();

		await fireEvent.click(
			await screen.findByRole('button', { name: 'Discard mine and show the saved plan' })
		);

		expect(planName()).toHaveValue('Full body A, from the laptop');
		expect(order()).toEqual(['1. Leg press', '2. Dumbbell press']);
		expect(state()).toHaveTextContent('No changes');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(readDraft(ME)).toBeNull();
		expect(api.updateWorkoutTemplate).toHaveBeenCalledTimes(1);
	});

	it('is asked again when the plan moved on once more in between', async () => {
		await saveOverANewerPlan();
		api.updateWorkoutTemplate.mockRejectedValueOnce(
			changedElsewhere(fullBody(12, 'Full body A, from the agent'))
		);

		await fireEvent.click(await screen.findByRole('button', { name: 'Save mine over it' }));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('“Full body A, from the agent”')
		);
		expect(readDraft(ME)?.name).toBe('Full body A, from the phone');
	});
});

describe('A plan deleted while its draft was open', () => {
	it('keeps what the person had as a new plan, and says so', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(notFound());
		await openSaved();
		await type(planName(), 'Full body A, kept');

		await fireEvent.click(saveButton());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'This plan was deleted somewhere else. What you had is kept here as a new plan. “Save plan” makes it a plan again.'
		);
		expect(screen.getByRole('heading', { name: 'New plan' })).toBeInTheDocument();
		expect(planName()).toHaveValue('Full body A, kept');
		expect(order()).toEqual(['1. Leg press', '2. Dumbbell press', '3. Plank']);
		expect(state()).toHaveTextContent('Not saved yet, kept on this phone');
		expect(readDraft(ME)).toMatchObject({ name: 'Full body A, kept', saved: null });
		expect(goto).toHaveBeenCalledWith(
			'/templates/new',
			expect.objectContaining({ replace: true, reset: false })
		);
		// Duplicate and Delete belong to a saved plan.
		expect(screen.queryByRole('button', { name: 'Delete plan' })).not.toBeInTheDocument();
	});

	it('then saves it as a new plan', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(notFound());
		const again = fullBody(1, 'Full body A, kept');
		again.template.id = 11;
		api.createWorkoutTemplate.mockResolvedValue(again);
		await openSaved();
		await type(planName(), 'Full body A, kept');
		await fireEvent.click(saveButton());
		await screen.findByRole('alert');

		await fireEvent.click(saveButton());

		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		expect(api.createWorkoutTemplate.mock.calls[0][0]).toMatchObject({ name: 'Full body A, kept' });
		expect(api.createWorkoutTemplate.mock.calls[0][0].exercises).toHaveLength(3);
		expect(goto).toHaveBeenLastCalledWith(
			'/templates/11',
			expect.objectContaining({ replace: true, reset: false })
		);
	});
});

describe('With the network off', () => {
	it('Save says the plan could not be saved and keeps the draft', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(noConnection());
		await openSaved();
		await type(planName(), 'Full body A, offline');

		await fireEvent.click(saveButton());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The plan could not be saved: there is no connection. It is kept on this phone. Save it again when you are back online.'
		);
		expect(planName()).toHaveValue('Full body A, offline');
		expect(readDraft(ME)?.name).toBe('Full body A, offline');
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
		expect(saveButton()).toBeEnabled();
	});

	it('says the same for a new plan', async () => {
		api.createWorkoutTemplate.mockRejectedValue(noConnection());
		openNew();
		await type(planName(), 'Leg day');

		await fireEvent.click(saveButton());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The plan could not be saved: there is no connection.'
		);
		expect(readDraft(ME)?.name).toBe('Leg day');
	});

	it("shows the server's own words for any other failure", async () => {
		api.updateWorkoutTemplate.mockRejectedValue(new ApiError(500, 'Database error', null));
		await openSaved();
		await type(planName(), 'Full body B');

		await fireEvent.click(saveButton());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The plan could not be saved. Database error It is kept on this phone.'
		);
		expect(readDraft(ME)?.name).toBe('Full body B');
	});
});

describe('The draft on the device', () => {
	it('survives a reload: the editor opens on it again, and asks nothing', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, half done');
		const plank = await openLine('Plank');
		await fireEvent.click(plank.getByRole('button', { name: '+ Setting' }));
		await type(plank.getByRole('textbox', { name: 'Setting 1' }), 'Mat');

		view.unmount();
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		expect(await screen.findByDisplayValue('Full body A, half done')).toBeInTheDocument();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
		expect((await openLine('Plank')).getByDisplayValue('Mat')).toBeInTheDocument();
	});

	it('is not shown to another account signed in on the same browser', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, mine');
		view.unmount();

		render(PlanEditor, { props: { target: 4, accountId: 8 } });

		expect(await screen.findByDisplayValue('Full body A')).toBeInTheDocument();
		expect(state()).toHaveTextContent('No changes');
		// And the first account still has it.
		expect(readDraft(ME)?.name).toBe('Full body A, mine');
	});

	it('a new plan is kept from the first letter, and found again at its address', async () => {
		const view = openNew();
		expect(screen.getByRole('heading', { name: 'New plan' })).toBeInTheDocument();
		expect(state()).toHaveTextContent('Not saved yet, kept on this phone');
		expect(screen.getByText('No exercise yet. Add the first one below.')).toBeInTheDocument();
		await type(planName(), 'Leg day');
		await addExercise('Squat');

		view.unmount();
		openNew();

		expect(planName()).toHaveValue('Leg day');
		expect(order()).toEqual(['1. Squat']);
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	it('finds out on opening that the plan was changed somewhere else meanwhile', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, mine');
		view.unmount();

		// The server now holds a newer version.
		api.getWorkoutTemplate.mockResolvedValue(fullBody(8, 'Full body A, theirs'));
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'This plan was changed somewhere else after you started editing it.'
		);
		expect(planName()).toHaveValue('Full body A, mine');
		expect(readDraft(ME)?.name).toBe('Full body A, mine');
	});

	it('drops a draft the server already holds: a save whose answer was lost', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body B');
		view.unmount();

		api.getWorkoutTemplate.mockResolvedValue(fullBody(4, 'Full body B'));
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		await waitFor(() => expect(state()).toHaveTextContent('No changes'));
		expect(planName()).toHaveValue('Full body B');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(readDraft(ME)).toBeNull();
	});

	it('finds out on opening that the plan was deleted meanwhile, and keeps the draft', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, mine');
		view.unmount();

		api.getWorkoutTemplate.mockRejectedValue(notFound());
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'This plan was deleted somewhere else.'
		);
		expect(planName()).toHaveValue('Full body A, mine');
		expect(readDraft(ME)).toMatchObject({ name: 'Full body A, mine', saved: null });
	});

	it('opens on the draft with no connection, and finds out at the save', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, mine');
		view.unmount();

		api.getWorkoutTemplate.mockRejectedValue(noConnection());
		api.updateWorkoutTemplate.mockRejectedValue(noConnection());
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		expect(await screen.findByDisplayValue('Full body A, mine')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();

		await fireEvent.click(saveButton());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The plan could not be saved: there is no connection. It is kept on this phone. Save it again when you are back online.'
		);
		expect(readDraft(ME)?.name).toBe('Full body A, mine');
	});

	it('says so when the device cannot keep it', async () => {
		await openSaved();
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});

		await type(planName(), 'Full body B');

		expect(state()).toHaveTextContent(
			'Unsaved changes. This phone could not keep them: save before you leave'
		);
		full.mockRestore();
	});
});

describe('Cancel', () => {
	it('asks before discarding unsaved work, and "Keep editing" keeps it', async () => {
		await openSaved();
		await type(planName(), 'Full body B');

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		const dialog = screen.getByRole('dialog', { name: 'Discard this plan?' });
		expect(dialog).toHaveTextContent('Your changes to Full body B will be gone for good.');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(readDraft(ME)?.name).toBe('Full body B');
		expect(goto).not.toHaveBeenCalled();
	});

	it('"Discard" removes the draft and goes back to the plans', async () => {
		openNew();
		await type(planName(), 'Leg day');
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(screen.getByRole('dialog')).toHaveTextContent(
			'The unsaved plan Leg day will be gone for good.'
		);

		await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));

		expect(readDraft(ME)).toBeNull();
		expect(goto).toHaveBeenCalledWith('/templates');
	});

	it('leaves without asking when there is nothing to lose', async () => {
		await openSaved();
		await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(goto).toHaveBeenCalledWith('/templates');
	});

	it('leaves an empty new plan without asking, and keeps nothing of it', async () => {
		openNew();
		expect(readDraft(ME)).not.toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(readDraft(ME)).toBeNull();
		expect(goto).toHaveBeenCalledWith('/templates');
	});
});

describe('A new plan', () => {
	function legDaySaved(): WorkoutTemplateDetail {
		const saved = fullBody(1, 'Leg day');
		saved.template.id = 9;
		saved.exercises = [{ ...saved.exercises[0], exercise_type: 'Squat', settings: [] }];
		return saved;
	}

	async function writeLegDay() {
		const view = openNew();
		await type(planName(), 'Leg day');
		await addExercise('Squat');
		return view;
	}

	it('is saved whole under a key, then stays open at the address of the saved plan', async () => {
		api.createWorkoutTemplate.mockResolvedValue(legDaySaved());
		const view = await writeLegDay();

		await fireEvent.click(saveButton());

		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		const [body, , key] = api.createWorkoutTemplate.mock.calls[0];
		expect(body).toEqual({
			name: 'Leg day',
			exercises: [
				{
					exercise_type: 'Squat',
					notes: null,
					per_side_weight: false,
					split_weight: false,
					settings: [{ key: '_tracking_fields', value: 'reps,weight' }]
				}
			]
		});
		expect(key).toMatch(/^plan:.+/);
		expect(readDraft(ME)).toBeNull();
		expect(screen.getByRole('heading', { name: 'Edit plan' })).toBeInTheDocument();
		expect(goto).toHaveBeenCalledWith(
			'/templates/9',
			expect.objectContaining({ replace: true, reset: false })
		);

		// The address changes to the saved plan's. The editor already shows it.
		await view.rerender({ target: 9, accountId: ME });
		expect(api.getWorkoutTemplate).not.toHaveBeenCalled();
		expect(state()).toHaveTextContent('Saved.');
		expect(order()).toEqual(['1. Squat']);
	});

	it('sends the same key again when the answer was lost, so one plan is made', async () => {
		api.createWorkoutTemplate
			.mockRejectedValueOnce(noConnection())
			.mockResolvedValueOnce(legDaySaved());
		await writeLegDay();

		await fireEvent.click(saveButton());
		await screen.findByRole('alert');
		await fireEvent.click(saveButton());
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));

		const [first, second] = api.createWorkoutTemplate.mock.calls;
		expect(second[2]).toBe(first[2]);
		expect(second[0]).toEqual(first[0]);
	});

	it('keeps that key through a reload', async () => {
		api.createWorkoutTemplate
			.mockRejectedValueOnce(noConnection())
			.mockResolvedValueOnce(legDaySaved());
		const view = await writeLegDay();
		await fireEvent.click(saveButton());
		await screen.findByRole('alert');

		view.unmount();
		openNew();
		await fireEvent.click(saveButton());
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));

		const [first, second] = api.createWorkoutTemplate.mock.calls;
		expect(second[2]).toBe(first[2]);
	});

	it('sends a new key once the plan was changed, or the change would be dropped', async () => {
		api.createWorkoutTemplate
			.mockRejectedValueOnce(noConnection())
			.mockResolvedValueOnce(legDaySaved());
		await writeLegDay();
		await fireEvent.click(saveButton());
		await screen.findByRole('alert');

		await type(planName(), 'Leg day, longer');
		await fireEvent.click(saveButton());
		await waitFor(() => expect(api.createWorkoutTemplate).toHaveBeenCalledTimes(2));

		const [first, second] = api.createWorkoutTemplate.mock.calls;
		expect(second[2]).not.toBe(first[2]);
		expect(second[0].name).toBe('Leg day, longer');
	});

	it('keeps what was typed while the save was on its way, as unsaved changes', async () => {
		let answer: (detail: WorkoutTemplateDetail) => void = () => undefined;
		api.createWorkoutTemplate.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		await writeLegDay();

		await fireEvent.click(saveButton());
		await type(planName(), 'Leg day, renamed meanwhile');
		answer(legDaySaved());

		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Edit plan' })).toBeInTheDocument()
		);
		expect(planName()).toHaveValue('Leg day, renamed meanwhile');
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
		expect(readDraft(ME)).toMatchObject({
			name: 'Leg day, renamed meanwhile',
			saved: { id: 9, version: 1 }
		});
	});
});

describe('Adding an exercise', () => {
	it('suggests the known ones, says which were logged, and takes a new name', async () => {
		api.getExerciseTypes.mockResolvedValue(['Leg press', 'Leg curl']);
		openNew();
		await waitFor(() => expect(api.getExerciseTypes).toHaveBeenCalled());

		await type(screen.getByPlaceholderText('Search your exercises, or type a new one…'), 'leg');

		expect(
			await screen.findByRole('button', { name: 'Leg press logged before' })
		).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Leg curl logged before' })).toBeInTheDocument();
		// The built-in list still suggests what was never logged.
		expect(screen.getByRole('button', { name: 'Leg Extension never logged' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Add “leg” new exercise' })).toBeInTheDocument();

		await fireEvent.click(screen.getByRole('button', { name: 'Add “leg” new exercise' }));
		expect(order()).toEqual(['1. leg']);
		expect(screen.getByPlaceholderText('Search your exercises, or type a new one…')).toHaveValue(
			''
		);
	});

	it('offers no new exercise for a name that is a known one in other capitals', async () => {
		api.getExerciseTypes.mockResolvedValue(['Leg press']);
		openNew();
		await waitFor(() => expect(api.getExerciseTypes).toHaveBeenCalled());

		const field = screen.getByPlaceholderText('Search your exercises, or type a new one…');
		await type(field, 'leg PRESS');
		await screen.findByRole('button', { name: 'Leg press logged before' });
		expect(screen.queryByRole('button', { name: /new exercise/ })).not.toBeInTheDocument();

		// Enter adds it under the spelling already known.
		await fireEvent.keyDown(field, { key: 'Enter' });
		expect(order()).toEqual(['1. Leg press']);
	});

	it('sets up an exercise the person has logged as they last did it', async () => {
		api.getExerciseTypes.mockResolvedValue(['Side plank']);
		api.getLastExerciseData.mockResolvedValue(sidePlankLastTime());
		openNew();
		await waitFor(() => expect(api.getExerciseTypes).toHaveBeenCalled());

		await addExercise('Side plank');

		await waitFor(() => expect(lineButton('Side plank')).toHaveTextContent('Time · Mat Thick'));
		expect(api.getLastExerciseData).toHaveBeenCalledWith('Side plank');
		// The note of a past session is not the plan's note.
		expect((await openLine('Side plank')).getByPlaceholderText('Cues, tempo…')).toHaveValue('');
		expect(readDraft(ME)?.exercises[0]).toMatchObject({ time: true, reps: false, weight: false });
	});

	it('removes an exercise from the plan', async () => {
		await openSaved();
		const dumbbell = await openLine('Dumbbell press');

		await fireEvent.click(dumbbell.getByRole('button', { name: 'Remove from plan' }));

		expect(order()).toEqual(['1. Leg press', '2. Plank']);
		expect(screen.getByText('2 of 64')).toBeInTheDocument();
		expect(state()).toHaveTextContent('Unsaved changes');
	});
});

describe('Reordering with the buttons', () => {
	it('moves a line one place, and the keyboard stays on that line', async () => {
		await openSaved();
		const down = line('Leg press').getByRole('button', { name: 'Move Leg press down' });
		down.focus();

		await fireEvent.click(down);
		expect(order()).toEqual(['1. Dumbbell press', '2. Leg press', '3. Plank']);
		await waitFor(() =>
			expect(line('Leg press').getByRole('button', { name: 'Move Leg press down' })).toHaveFocus()
		);

		// At the end its "down" switches off, and "up" takes the keyboard.
		await fireEvent.click(line('Leg press').getByRole('button', { name: 'Move Leg press down' }));
		expect(order()).toEqual(['1. Dumbbell press', '2. Plank', '3. Leg press']);
		expect(line('Leg press').getByRole('button', { name: 'Move Leg press down' })).toBeDisabled();
		await waitFor(() =>
			expect(line('Leg press').getByRole('button', { name: 'Move Leg press up' })).toHaveFocus()
		);
		expect(state()).toHaveTextContent('Unsaved changes');
	});

	it('the first line cannot go up, and the order is what is saved', async () => {
		api.updateWorkoutTemplate.mockResolvedValue(fullBody(4));
		await openSaved();
		expect(line('Leg press').getByRole('button', { name: 'Move Leg press up' })).toBeDisabled();

		await fireEvent.click(line('Plank').getByRole('button', { name: 'Move Plank up' }));
		await fireEvent.click(saveButton());

		await waitFor(() => expect(api.updateWorkoutTemplate).toHaveBeenCalledTimes(1));
		const sent = api.updateWorkoutTemplate.mock.calls[0][1].exercises;
		expect(sent.map((exercise: { exercise_type: string }) => exercise.exercise_type)).toEqual([
			'Leg press',
			'Plank',
			'Dumbbell press'
		]);
	});
});

describe('Opening a plan while unsaved work on another is kept', () => {
	function keepUnsavedLegDay(): PlanDraft {
		const draft = newDraft(new Date(Date.now() - 5 * 60_000));
		draft.name = 'Leg day';
		draft.exercises.push(blankExercise('Squat'));
		keepDraft(ME, draft);
		return draft;
	}

	it('asks before it shows anything, and "Resume it" goes to the unsaved plan', async () => {
		const draft = keepUnsavedLegDay();
		api.getWorkoutTemplate.mockResolvedValue(fullBody());
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		expect(dialog).toHaveTextContent('Leg day, 1 exercise, last changed 5 minutes ago.');
		expect(api.getWorkoutTemplate).not.toHaveBeenCalled();

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Resume it' }));
		expect(goto).toHaveBeenCalledWith('/templates/new');
		expect(readDraft(ME)).toEqual(draft);
	});

	it('"Discard it and open this plan" removes it and opens the plan', async () => {
		keepUnsavedLegDay();
		api.getWorkoutTemplate.mockResolvedValue(fullBody());
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		await fireEvent.click(
			await screen.findByRole('button', { name: 'Discard it and open this plan' })
		);

		expect(await screen.findByDisplayValue('Full body A')).toBeInTheDocument();
		expect(readDraft(ME)).toBeNull();
	});

	it('"Cancel" goes back to the plans and keeps the unsaved one', async () => {
		const draft = keepUnsavedLegDay();
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

		expect(goto).toHaveBeenCalledWith('/templates');
		expect(readDraft(ME)).toEqual(draft);
	});
});

describe('The same account in two tabs', () => {
	it('the same plan open twice is one draft: this tab follows the other', async () => {
		await openSaved();
		await type(planName(), 'Full body A, here');
		const theirs = { ...(readDraft(ME) as PlanDraft), name: 'Full body A, from the other tab' };

		fromAnotherTab(theirs);

		await waitFor(() => expect(planName()).toHaveValue('Full body A, from the other tab'));
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
	});

	it('a tab that had not changed the plan yet follows too', async () => {
		await openSaved();
		const other = { ...(readDraft(ME) ?? newDraft()) };
		expect(readDraft(ME)).toBeNull();
		// The other tab opened the same plan and changed its name.
		const view2 = {
			...other,
			saved: { id: 4, version: 3, content: { name: 'Full body A', exercises: [] } }
		};
		fromAnotherTab({ ...view2, name: 'Full body A, from the other tab', exercises: [] });

		await waitFor(() => expect(planName()).toHaveValue('Full body A, from the other tab'));
	});

	it('shows the saved plan again once the other tab saved or discarded the draft', async () => {
		await openSaved();
		await type(planName(), 'Full body A, here');
		api.getWorkoutTemplate.mockResolvedValue(fullBody(4, 'Full body A, saved there'));

		fromAnotherTab(null);

		expect(await screen.findByDisplayValue('Full body A, saved there')).toBeInTheDocument();
		expect(state()).toHaveTextContent('No changes');
	});

	it('shows the saved plan, and asks nothing, once the other tab put its own plan in the place of the draft', async () => {
		await openSaved();
		await type(planName(), 'Full body A, here');
		const theirs = newDraft();
		theirs.name = 'Leg day';
		theirs.exercises.push(blankExercise('Squat'));

		// "Discard it and keep this one", pressed in the other tab.
		fromAnotherTab(theirs);

		await waitFor(() => expect(planName()).toHaveValue('Full body A'));
		expect(state()).toHaveTextContent('No changes');
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(readDraft(ME)).toEqual(theirs);
	});

	it('goes back to the plans when the new plan it showed was saved or discarded in the other tab', async () => {
		openNew();
		await type(planName(), 'Leg day');

		fromAnotherTab(null);

		await waitFor(() => expect(goto).toHaveBeenCalledWith('/templates'));
	});

	it('never writes over unsaved work the other tab holds: it asks first', async () => {
		await openSaved();
		// Meanwhile another tab started a new plan.
		const theirs = newDraft(new Date(Date.now() - 60_000));
		theirs.name = 'Leg day';
		theirs.exercises.push(blankExercise('Squat'));
		localStorage.setItem(DRAFT_KEY, JSON.stringify(theirs));

		await type(planName(), 'Full body A, here');

		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		expect(dialog).toHaveTextContent('Leg day, 1 exercise');
		expect(readDraft(ME)).toEqual(theirs);

		// On the person's word, this tab's plan takes its place.
		await fireEvent.click(
			within(dialog).getByRole('button', { name: 'Discard it and keep this one' })
		);
		expect(readDraft(ME)?.name).toBe('Full body A, here');
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});
});

describe('"Duplicate"', () => {
	const duplicateButton = () => screen.getByRole('button', { name: 'Duplicate' });
	const nothingIsWritten = () => {
		expect(api.createWorkoutTemplate).not.toHaveBeenCalled();
		expect(api.updateWorkoutTemplate).not.toHaveBeenCalled();
	};

	it('opens the editor on an unsaved copy, and nothing is stored on the server before Save', async () => {
		const view = await openSaved();

		await fireEvent.click(duplicateButton());

		await waitFor(() => expect(goto).toHaveBeenLastCalledWith('/templates/new'));
		await view.rerender({ target: 'new', accountId: ME });
		expect(screen.getByRole('heading', { name: 'New plan from a copy' })).toBeInTheDocument();
		expect(planName()).toHaveValue('Full body A (copy)');
		expect(order()).toEqual(['1. Leg press', '2. Dumbbell press', '3. Plank']);
		expect(lineButton('Dumbbell press')).toHaveTextContent('Weight, left and right apart');
		expect(state()).toHaveTextContent('Not saved yet, kept on this phone');
		nothingIsWritten();

		const copy = fullBody(1, 'Full body A (copy)');
		copy.template.id = 12;
		api.createWorkoutTemplate.mockResolvedValue(copy);
		await fireEvent.click(saveButton());
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		expect(api.createWorkoutTemplate).toHaveBeenCalledTimes(1);
		expect(api.createWorkoutTemplate.mock.calls[0][0]).toMatchObject({
			name: 'Full body A (copy)',
			exercises: [
				{ exercise_type: 'Leg press' },
				{ exercise_type: 'Dumbbell press', per_side_weight: true, split_weight: true },
				{ exercise_type: 'Plank' }
			]
		});
		expect(api.updateWorkoutTemplate).not.toHaveBeenCalled();
		expect(screen.getByRole('heading', { name: 'Edit plan' })).toBeInTheDocument();
	});

	it('the copy stays as it was made when the plan is changed or deleted afterwards', async () => {
		const view = await openSaved();
		await fireEvent.click(duplicateButton());
		await waitFor(() => expect(goto).toHaveBeenLastCalledWith('/templates/new'));
		const made = readDraft(ME);
		view.unmount();

		for (const now of [
			() => api.getWorkoutTemplate.mockResolvedValue(fullBody(9, 'Something else')),
			() => api.getWorkoutTemplate.mockRejectedValue(notFound())
		]) {
			now();
			const again = openNew();
			await settle();
			expect(planName()).toHaveValue('Full body A (copy)');
			expect(order()).toHaveLength(3);
			expect(screen.queryByRole('alert')).not.toBeInTheDocument();
			expect(readDraft(ME)).toEqual(made);
			again.unmount();
		}
	});

	it('asks about unsaved changes to the plan first, then copies the plan as it was last saved', async () => {
		await openSaved();
		await type(planName(), 'Full body B');

		await fireEvent.click(duplicateButton());
		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		expect(dialog).toHaveTextContent('Full body B, 3 exercises');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		expect(readDraft(ME)?.name).toBe('Full body B');
		expect(planName()).toHaveValue('Full body B');
		expect(goto).not.toHaveBeenCalled();

		await fireEvent.click(duplicateButton());
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Discard it and copy the saved plan' })
		);
		expect(goto).toHaveBeenLastCalledWith('/templates/new');
		expect(readDraft(ME)).toMatchObject({ name: 'Full body A (copy)', saved: null });
	});

	it('"Resume it" goes on with the unsaved changes', async () => {
		await openSaved();
		await type(planName(), 'Full body B');
		await fireEvent.click(duplicateButton());

		await fireEvent.click(await screen.findByRole('button', { name: 'Resume it' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(planName()).toHaveValue('Full body B');
		expect(readDraft(ME)?.name).toBe('Full body B');
	});

	it('copies the plan as it is saved now, when it was changed somewhere else meanwhile', async () => {
		await openSaved();
		api.getWorkoutTemplate.mockResolvedValue(fullBody(8, 'Full body, newer'));

		await fireEvent.click(duplicateButton());

		await waitFor(() => expect(goto).toHaveBeenLastCalledWith('/templates/new'));
		expect(readDraft(ME)?.name).toBe('Full body, newer (copy)');
	});

	it('waits for the reading before anything else is answered', async () => {
		api.updateWorkoutTemplate.mockRejectedValueOnce(
			changedElsewhere(fullBody(8, 'Full body, newer'))
		);
		await openSaved();
		await type(planName(), 'Full body B');
		await fireEvent.click(saveButton());
		await screen.findByRole('button', { name: 'Save mine over it' });
		const answer = pending<WorkoutTemplateDetail>();
		api.getWorkoutTemplate.mockReturnValue(answer.promise);

		await fireEvent.click(duplicateButton());

		const waiting = ['Save mine over it', 'Discard mine and show the saved plan', 'Cancel'];
		for (const name of waiting) expect(screen.getByRole('button', { name })).toBeDisabled();

		answer.resolve(fullBody(8, 'Full body, newer'));
		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		for (const name of waiting) expect(screen.getByRole('button', { name })).toBeEnabled();
	});

	it('says so when the plan was deleted, or cannot be read', async () => {
		await openSaved();
		api.getWorkoutTemplate.mockRejectedValueOnce(noConnection());
		await fireEvent.click(duplicateButton());
		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The plan could not be duplicated. There is no connection.'
		);
		expect(readDraft(ME)).toBeNull();

		api.getWorkoutTemplate.mockRejectedValueOnce(notFound());
		await fireEvent.click(duplicateButton());
		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('This plan was deleted somewhere else.')
		);
		expect(readDraft(ME)).toMatchObject({ name: 'Full body A', saved: null });
	});

	it('makes no copy when the person left before the plan was read', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		await openSaved();
		api.getWorkoutTemplate.mockReturnValue(answer.promise);
		await fireEvent.click(duplicateButton());
		expect(saveButton()).toBeDisabled();

		navigationStartsTo('/progress');
		answer.resolve(fullBody());
		await settle();

		expect(readDraft(ME)).toBeNull();
		expect(goto).not.toHaveBeenCalled();
	});

	it("asks about another tab's unsaved plan before the copy takes its place", async () => {
		await openSaved();
		const theirs = newDraft();
		theirs.name = 'Leg day';
		localStorage.setItem(DRAFT_KEY, JSON.stringify(theirs));

		await fireEvent.click(duplicateButton());

		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		expect(dialog).toHaveTextContent('Leg day, 0 exercises');
		expect(readDraft(ME)).toEqual(theirs);
		await fireEvent.click(
			within(dialog).getByRole('button', { name: 'Discard it and copy this plan' })
		);
		expect(readDraft(ME)?.name).toBe('Full body A (copy)');
	});

	it('does not drop changes that are on the screen only', async () => {
		await openSaved();
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});
		try {
			await type(planName(), 'Full body B');
			await fireEvent.click(duplicateButton());

			expect(await screen.findByRole('alert')).toHaveTextContent(
				'Save or discard your changes first. “Duplicate” copies the plan as it was last saved.'
			);
			expect(planName()).toHaveValue('Full body B');
			expect(goto).not.toHaveBeenCalled();
		} finally {
			full.mockRestore();
		}
	});

	it('still opens the copy when the phone cannot keep it, and says so', async () => {
		const view = await openSaved();
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});
		try {
			// As in the app: `goto` is over once the page it leads to is drawn.
			goto.mockImplementationOnce(async () => {
				await view.rerender({ target: 'new', accountId: ME });
			});
			await fireEvent.click(duplicateButton());

			await waitFor(() => expect(planName()).toHaveValue('Full body A (copy)'));
			expect(state()).toHaveTextContent(
				'Not saved yet. This phone could not keep it: save before you leave'
			);
		} finally {
			full.mockRestore();
		}
	});

	it('waits for a save that is on its way', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		api.updateWorkoutTemplate.mockReturnValue(answer.promise);
		await openSaved();
		await type(planName(), 'Full body B');
		await fireEvent.click(saveButton());

		expect(duplicateButton()).toBeDisabled();

		answer.resolve(fullBody(4, 'Full body B'));
		await waitFor(() => expect(duplicateButton()).toBeEnabled());
	});
});

describe('A merged plan over the limit', () => {
	it('opens with every exercise, and is saved only once it fits', async () => {
		const long = newDraft();
		long.name = 'Long circuit + Travel circuit';
		long.from = 'merge';
		for (let n = 1; n <= 65; n++) long.exercises.push(blankExercise(`Station ${n}`));
		keepDraft(ME, long);
		openNew();
		expect(screen.getByRole('heading', { name: 'New plan from a merge' })).toBeInTheDocument();
		expect(screen.getByText('65 of 64')).toBeInTheDocument();
		expect(order()).toHaveLength(65);

		// The server's words for a plan over the limit (`plan_rules.rs`).
		const message = 'A plan holds 64 exercises at most. Remove 1.';
		api.createWorkoutTemplate.mockRejectedValueOnce(
			refused({
				rule: 'exercise_count',
				field: 'exercises',
				exercise: null,
				setting: null,
				message
			})
		);
		await fireEvent.click(saveButton());
		expect(await screen.findByRole('alert')).toHaveTextContent(message);
		expect(api.createWorkoutTemplate.mock.calls[0][0].exercises).toHaveLength(65);
		expect(readDraft(ME)?.exercises).toHaveLength(65);

		const last = await openLine('Station 65');
		await fireEvent.click(last.getByRole('button', { name: 'Remove from plan' }));
		expect(screen.getByText('64 of 64')).toBeInTheDocument();
		await fireEvent.click(saveButton());
		expect(api.createWorkoutTemplate.mock.calls[1][0].exercises).toHaveLength(64);
	});
});

describe('A plan from a session', () => {
	it('is called that until it is saved', () => {
		const made = newDraft();
		made.name = 'Sun 20 Dec session';
		made.from = 'session';
		keepDraft(ME, made);
		openNew();
		expect(screen.getByRole('heading', { name: 'New plan from a session' })).toBeInTheDocument();
	});
});

describe('A note of several lines', () => {
	it('keeps its words apart when it is edited in the one-line field', async () => {
		const detail = fullBody();
		detail.exercises[0].notes = 'Feet high\nSlow down';
		await openSaved(detail);
		const legPress = await openLine('Leg press');
		const note = legPress.getByPlaceholderText('Cues, tempo…') as HTMLInputElement;

		expect(note).toHaveValue('Feet high Slow down');
		expect(state()).toHaveTextContent('No changes');

		await type(note, `${note.value}!`);
		expect(readDraft(ME)?.exercises[0].notes).toBe('Feet high Slow down!');

		// Put back, it reads as it did when the plan was opened.
		await type(note, 'Feet high Slow down');
		expect(state()).toHaveTextContent('No changes');
	});
});

describe('"Delete plan"', () => {
	it('asks, then deletes the plan with its draft', async () => {
		api.deleteWorkoutTemplate.mockResolvedValue(undefined);
		await openSaved();
		await type(planName(), 'Full body B');

		await fireEvent.click(screen.getByRole('button', { name: 'Delete plan' }));
		const dialog = screen.getByRole('dialog', { name: 'Delete this plan?' });
		expect(dialog).toHaveTextContent(
			'Full body A will be gone for good, with the changes you have not saved. Sessions started from it keep what they had.'
		);
		expect(api.deleteWorkoutTemplate).not.toHaveBeenCalled();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Delete plan' }));

		await waitFor(() => expect(goto).toHaveBeenCalledWith('/templates'));
		expect(api.deleteWorkoutTemplate).toHaveBeenCalledWith(4);
		expect(readDraft(ME)).toBeNull();
	});
});

/** What the server says of the last time "Side plank" was done: by time, on a thick mat. */
function sidePlankLastTime() {
	return {
		exercise: {
			id: 900,
			workout_id: 90,
			exercise_type: 'Side plank',
			start_time: '2026-12-20T10:00:00Z',
			end_time: '2026-12-20T10:05:00Z',
			notes: 'A note of that day',
			per_side_weight: false,
			split_weight: false,
			settings: [
				{ id: 1, exercise_id: 900, key: '_tracking_fields', value: 'time' },
				{ id: 2, exercise_id: 900, key: 'Mat', value: 'Thick' }
			]
		},
		sets: []
	};
}

// ── Found by the review of #34 ──────────────────────────────────────────────

describe('A change this tab could not keep, because another tab holds unsaved work', () => {
	async function typeUnderAnotherDraft() {
		await openSaved();
		const theirs = newDraft(new Date(Date.now() - 60_000));
		theirs.name = 'Leg day';
		theirs.exercises.push(blankExercise('Squat'));
		localStorage.setItem(DRAFT_KEY, JSON.stringify(theirs));
		await type(planName(), 'Full body A, here');
		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		return { theirs, dialog };
	}

	it('says that "Resume it" leaves the change behind, and puts the keyboard on "Cancel"', async () => {
		const { dialog } = await typeUnderAnotherDraft();

		expect(dialog).toHaveTextContent(
			'What you just changed here is on this screen only. “Resume it” leaves it behind.'
		);
		expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('is not said to be kept on this phone while the question stands', async () => {
		await typeUnderAnotherDraft();

		expect(state()).toHaveTextContent('Unsaved changes, on this screen only');
		expect(state()).not.toHaveTextContent('kept on this phone');
	});

	it('a message that said "on this screen only" goes once the change is kept', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		api.updateWorkoutTemplate.mockReturnValue(answer.promise);
		await openSaved();
		await fireEvent.click(saveButton());
		const theirs = newDraft();
		theirs.name = 'Leg day';
		theirs.exercises.push(blankExercise('Squat'));
		localStorage.setItem(DRAFT_KEY, JSON.stringify(theirs));
		await type(planName(), 'Full body A, here');
		await screen.findByRole('dialog');
		answer.reject(noConnection());
		expect(await screen.findByRole('alert')).toHaveTextContent('It is on this screen only');

		await fireEvent.click(screen.getByRole('button', { name: 'Discard it and keep this one' }));

		expect(state()).toHaveTextContent('kept on this phone');
		expect(screen.queryByText(/on this screen only/)).not.toBeInTheDocument();
	});

	it('stays on the screen while the other tab goes on, and is kept once that tab is done', async () => {
		const { theirs } = await typeUnderAnotherDraft();

		// The other tab types on.
		fromAnotherTab({ ...theirs, name: 'Leg day, longer' });
		await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('Leg day, longer'));
		expect(planName()).toHaveValue('Full body A, here');
		expect(goto).not.toHaveBeenCalled();

		// The other tab saves or discards: nothing stands in the way any more.
		fromAnotherTab(null);
		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		expect(planName()).toHaveValue('Full body A, here');
		expect(readDraft(ME)?.name).toBe('Full body A, here');
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
	});

	it('"Cancel" changes nothing: the change stays on the screen, and the other plan on the phone', async () => {
		const { theirs, dialog } = await typeUnderAnotherDraft();

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(goto).not.toHaveBeenCalled();
		expect(planName()).toHaveValue('Full body A, here');
		expect(state()).toHaveTextContent('Unsaved changes, on this screen only');
		expect(readDraft(ME)).toEqual(theirs);

		// It does not ask again at every letter.
		await type(planName(), 'Full body A, here and longer');
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(readDraft(ME)).toEqual(theirs);
	});

	it('Escape answers as "Cancel" does', async () => {
		await typeUnderAnotherDraft();

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(goto).not.toHaveBeenCalled();
		expect(planName()).toHaveValue('Full body A, here');
	});

	it('can still be saved, and the save leaves the other plan on the phone', async () => {
		api.updateWorkoutTemplate.mockResolvedValue(fullBody(4, 'Full body A, here'));
		const { theirs, dialog } = await typeUnderAnotherDraft();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

		await fireEvent.click(saveButton());

		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		expect(api.updateWorkoutTemplate.mock.calls[0][1]).toMatchObject({ name: 'Full body A, here' });
		expect(readDraft(ME)).toEqual(theirs);
	});

	it('does not say "kept on this phone" when a save fails', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(noConnection());
		const { dialog } = await typeUnderAnotherDraft();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

		await fireEvent.click(saveButton());

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent(
			'The plan could not be saved: there is no connection. It is on this screen only: leave this page open, and save again when you are back online.'
		);
		expect(alert).not.toHaveTextContent('kept on this phone');
	});
});

describe('When the phone cannot keep the draft', () => {
	it('no message claims it is kept', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(noConnection());
		await openSaved();
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});
		await type(planName(), 'Full body B');

		await fireEvent.click(saveButton());

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('It is on this screen only: leave this page open');
		expect(alert).not.toHaveTextContent('kept on this phone');
		full.mockRestore();
	});

	it('nor the message of a plan changed somewhere else', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(changedElsewhere(fullBody(9, 'Theirs')));
		await openSaved();
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});
		await type(planName(), 'Full body B');

		await fireEvent.click(saveButton());

		const alert = await screen.findByRole('alert');
		expect(alert).toHaveTextContent('Your version is still here, on this screen only.');
		expect(alert).not.toHaveTextContent('kept on this phone');
		full.mockRestore();
	});
});

describe('An answer that comes after the person moved on', () => {
	function legDaySaved(name = 'Leg day'): WorkoutTemplateDetail {
		const saved = fullBody(1, name);
		saved.template.id = 9;
		saved.exercises = [{ ...saved.exercises[0], exercise_type: 'Squat', settings: [] }];
		return saved;
	}

	it('"Cancel" waits for a save that is on its way', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		api.updateWorkoutTemplate.mockReturnValue(answer.promise);
		await openSaved();
		await type(planName(), 'Full body B');

		await fireEvent.click(saveButton());

		expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
		answer.resolve(fullBody(4, 'Full body B'));
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
	});

	it('the save of a new plan does not pull the person back, and its draft goes', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		api.createWorkoutTemplate.mockReturnValue(answer.promise);
		const view = openNew();
		await type(planName(), 'Leg day');
		await addExercise('Squat');
		await fireEvent.click(saveButton());

		// The person taps "Today" before the answer.
		view.unmount();
		answer.resolve(legDaySaved());
		await settle();

		expect(goto).not.toHaveBeenCalled();
		// It is saved: nothing unsaved is left to ask about.
		expect(readDraft(ME)).toBeNull();
	});

	it('the save of a new plan reaches the editor that was opened on the draft again', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		api.createWorkoutTemplate.mockReturnValue(answer.promise);
		const first = openNew();
		await type(planName(), 'Leg day');
		await addExercise('Squat');
		await fireEvent.click(saveButton());
		first.unmount();

		// Back in the editor, on the same draft, and typing on.
		openNew();
		await type(planName(), 'Leg day, typed after coming back');
		answer.resolve(legDaySaved());

		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Edit plan' })).toBeInTheDocument()
		);
		expect(planName()).toHaveValue('Leg day, typed after coming back');
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
		expect(readDraft(ME)).toMatchObject({
			name: 'Leg day, typed after coming back',
			saved: { id: 9, version: 1 }
		});
		expect(goto).toHaveBeenLastCalledWith(
			'/templates/9',
			expect.objectContaining({ replace: true, reset: false })
		);
	});

	it('the save of one plan never lands on another plan the editor shows by then', async () => {
		const pullDay = fullBody(1, 'Pull day');
		pullDay.template.id = 5;
		api.getWorkoutTemplate.mockImplementation(async (id: number) =>
			id === 5 ? pullDay : fullBody()
		);
		const answer = pending<WorkoutTemplateDetail>();
		api.updateWorkoutTemplate.mockReturnValue(answer.promise);
		const view = render(PlanEditor, { props: { target: 4, accountId: ME } });
		await screen.findByDisplayValue('Full body A');
		await type(planName(), 'Full body B');
		await fireEvent.click(saveButton());

		// Back to the other plan, and its question answered, before the save is answered.
		await view.rerender({ target: 5, accountId: ME });
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Discard it and open this plan' })
		);
		await screen.findByDisplayValue('Pull day');
		answer.resolve(fullBody(4, 'Full body B'));
		await settle();

		expect(planName()).toHaveValue('Pull day');
		expect(state()).toHaveTextContent('No changes');
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(readDraft(ME)).toBeNull();
	});

	it('a refusal that comes late says nothing on the plan shown by then', async () => {
		const pullDay = fullBody(1, 'Pull day');
		pullDay.template.id = 5;
		api.getWorkoutTemplate.mockImplementation(async (id: number) =>
			id === 5 ? pullDay : fullBody()
		);
		const answer = pending<WorkoutTemplateDetail>();
		api.updateWorkoutTemplate.mockReturnValue(answer.promise);
		const view = render(PlanEditor, { props: { target: 4, accountId: ME } });
		await screen.findByDisplayValue('Full body A');
		await type(planName(), 'Full body B');
		await fireEvent.click(saveButton());
		await view.rerender({ target: 5, accountId: ME });
		await fireEvent.click(
			await screen.findByRole('button', { name: 'Discard it and open this plan' })
		);
		await screen.findByDisplayValue('Pull day');

		answer.reject(changedElsewhere(fullBody(9, 'Theirs')));
		await settle();

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(planName()).toHaveValue('Pull day');
	});

	it('a discarded plan does not come back when "as last time" answers late', async () => {
		api.getExerciseTypes.mockResolvedValue(['Side plank']);
		const last = pending<ReturnType<typeof sidePlankLastTime>>();
		api.getLastExerciseData.mockReturnValue(last.promise);
		openNew();
		await waitFor(() => expect(api.getExerciseTypes).toHaveBeenCalled());
		await type(planName(), 'Core');
		await addExercise('Side plank');

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
		last.resolve(sidePlankLastTime());
		await settle();

		expect(readDraft(ME)).toBeNull();
	});

	it('the check on opening does not call an older reading "changed somewhere else"', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body B');
		view.unmount();

		// The check reads version 3, and its answer comes after the save made version 4.
		const check = pending<WorkoutTemplateDetail>();
		api.getWorkoutTemplate.mockReturnValue(check.promise);
		api.updateWorkoutTemplate.mockResolvedValue(fullBody(4, 'Full body B'));
		render(PlanEditor, { props: { target: 4, accountId: ME } });
		await screen.findByDisplayValue('Full body B');
		await fireEvent.click(saveButton());
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		check.resolve(fullBody(3));
		await settle();

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(planName()).toHaveValue('Full body B');
		expect(state()).toHaveTextContent('Saved.');
	});

	it('a new plan sent again does not say "Saved" over another version of it', async () => {
		// The first answer was lost, the plan it made was changed on another
		// device, and the same key now answers with that other version.
		api.createWorkoutTemplate
			.mockRejectedValueOnce(noConnection())
			.mockResolvedValueOnce({ ...legDaySaved('Leg day, edited on the laptop') });
		openNew();
		await type(planName(), 'Leg day');
		await addExercise('Squat');
		await fireEvent.click(saveButton());
		await screen.findByRole('alert');

		await fireEvent.click(saveButton());

		await waitFor(() =>
			expect(screen.getByRole('heading', { name: 'Edit plan' })).toBeInTheDocument()
		);
		expect(screen.getByRole('alert')).toHaveTextContent(
			'This plan was already saved, then changed somewhere else. Your version is still here as unsaved changes. “Save plan” puts it in the place of the other one.'
		);
		expect(planName()).toHaveValue('Leg day');
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
		expect(readDraft(ME)).toMatchObject({ name: 'Leg day', saved: { id: 9 } });
	});
});

describe('More of what the review found', () => {
	it('counts the things to fix as the list at the top shows them', async () => {
		const twice: Refusal = {
			rule: 'setting_incomplete',
			field: 'settings',
			exercise: 0,
			setting: 2,
			message: 'Leg press: a setting needs a name and a value. Fill it in or remove it.'
		};
		api.updateWorkoutTemplate.mockRejectedValue(refused(twice, { ...twice, setting: 3 }));
		await openSaved();
		const legPress = await openLine('Leg press');
		await fireEvent.click(legPress.getByRole('button', { name: '+ Setting' }));
		await fireEvent.click(legPress.getByRole('button', { name: '+ Setting' }));
		await type(legPress.getByRole('textbox', { name: 'Setting 2' }), 'Elbow');
		await type(legPress.getByRole('textbox', { name: 'Setting 3' }), 'Grip');

		await fireEvent.click(saveButton());

		await screen.findByText('This plan cannot be saved yet.');
		expect(state()).toHaveTextContent('1 thing to fix before it can be saved');
		// Both settings are marked all the same.
		expect(legPress.getByRole('textbox', { name: 'Value of setting 2' })).toHaveAttribute(
			'aria-invalid',
			'true'
		);
		expect(legPress.getByRole('textbox', { name: 'Value of setting 3' })).toHaveAttribute(
			'aria-invalid',
			'true'
		);
	});

	it('duplicate names allowed: a plan may take the name another plan has', async () => {
		// Two plans may share a name. The editor has no list of names to check
		// against and no rule of its own: it sends the name, and the server takes it.
		const taken = fullBody(4, 'Push day');
		api.updateWorkoutTemplate.mockResolvedValue(taken);
		await openSaved();

		await type(planName(), 'Push day');
		await fireEvent.click(saveButton());

		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));
		expect(api.updateWorkoutTemplate.mock.calls[0][1]).toMatchObject({ name: 'Push day' });
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('suggests the exercises the person has logged before the built-in ones', async () => {
		api.getExerciseTypes.mockResolvedValue(['Shoulder press', 'Wide chest press']);
		openNew();
		await waitFor(() => expect(api.getExerciseTypes).toHaveBeenCalled());

		await type(screen.getByPlaceholderText('Search your exercises, or type a new one…'), 'press');

		await screen.findByRole('button', { name: 'Shoulder press logged before' });
		const offered = screen
			.getAllByRole('button', { name: /logged before$|never logged$/ })
			.map((button) => button.textContent?.replace(/\s+/g, ' ').trim());
		expect(offered).toHaveLength(5);
		expect(offered.slice(0, 2)).toEqual([
			'Shoulder press logged before',
			'Wide chest press logged before'
		]);
		expect(offered.slice(2).every((text) => text?.endsWith('never logged'))).toBe(true);
	});

	it('with no connection the plan is shown and cannot be changed or saved', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, half done');
		view.unmount();

		render(PlanEditor, { props: { target: 4, accountId: ME, offline: true } });

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'No connection. A plan is written and saved online. What you had is kept on this phone and waits for you.'
		);
		expect(planName()).toHaveValue('Full body A, half done');
		expect(planName()).toBeDisabled();
		expect(saveButton()).toBeDisabled();
		expect(screen.getByPlaceholderText('Search your exercises, or type a new one…')).toBeDisabled();
		expect(line('Leg press').getByRole('button', { name: 'Move Leg press down' })).toBeDisabled();
		// A line still opens, to be read.
		const legPress = await openLine('Leg press');
		expect(legPress.getByDisplayValue('Seat')).toBeDisabled();
		expect(option(legPress, 'Time')).toBeDisabled();
		expect(readDraft(ME)?.name).toBe('Full body A, half done');
	});

	it('does not save for another account that signed in on this browser meanwhile', async () => {
		await openSaved();
		await type(planName(), 'Full body B');
		// What the sign-in of account 8 in another tab leaves in this browser.
		localStorage.setItem('auth.activeUserId', '8');

		await fireEvent.click(saveButton());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Another account is signed in on this browser. Nothing was saved. Your plan is kept on this phone: sign in again as yourself, then save it.'
		);
		expect(api.updateWorkoutTemplate).not.toHaveBeenCalled();
		expect(readDraft(ME)?.name).toBe('Full body B');
	});
});

// ── Found by the second review of #34 ───────────────────────────────────────

describe('An answer that comes while another page is loading', () => {
	function legDaySaved(): WorkoutTemplateDetail {
		const saved = fullBody(1, 'Leg day');
		saved.template.id = 9;
		saved.exercises = [{ ...saved.exercises[0], exercise_type: 'Squat', settings: [] }];
		return saved;
	}

	it('the save of a new plan does not replace the page the person asked for', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		api.createWorkoutTemplate.mockReturnValue(answer.promise);
		openNew();
		await type(planName(), 'Leg day');
		await addExercise('Squat');
		await fireEvent.click(saveButton());

		// "History" is tapped. Its page loads, and the editor is still there.
		navigationStartsTo('/workouts');
		answer.resolve(legDaySaved());
		await settle();

		expect(goto).not.toHaveBeenCalled();
		expect(readDraft(ME)).toBeNull();
	});

	it('a plan found deleted after "Discard" does not bring the discarded plan back', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, mine');
		view.unmount();
		const check = pending<WorkoutTemplateDetail>();
		api.getWorkoutTemplate.mockReturnValue(check.promise);
		render(PlanEditor, { props: { target: 4, accountId: ME } });
		await screen.findByDisplayValue('Full body A, mine');

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
		check.reject(notFound());
		await settle();

		expect(goto).toHaveBeenCalledTimes(1);
		expect(goto).toHaveBeenCalledWith('/templates');
		expect(screen.queryByText('This plan was deleted somewhere else.')).not.toBeInTheDocument();
		expect(readDraft(ME)).toBeNull();
	});

	it('"Delete plan" answered late leaves the plan shown by then, and its unsaved work, alone', async () => {
		const deleted = pending<void>();
		api.deleteWorkoutTemplate.mockReturnValue(deleted.promise);
		const view = await openSaved();
		await fireEvent.click(screen.getByRole('button', { name: 'Delete plan' }));
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete plan' })
		);

		// Back to another plan, and a change to it, before the delete answers.
		const other = fullBody(1, 'Full body B');
		other.template.id = 12;
		api.getWorkoutTemplate.mockResolvedValue(other);
		await view.rerender({ target: 12 });
		await screen.findByDisplayValue('Full body B');
		await type(planName(), 'Full body B, changed');
		deleted.resolve();
		await settle();

		expect(readDraft(ME)).toMatchObject({ name: 'Full body B, changed', saved: { id: 12 } });
		expect(goto).not.toHaveBeenCalledWith('/templates');
		expect(planName()).toHaveValue('Full body B, changed');
	});
});

describe('What another tab did, heard late or all at once', () => {
	it('a change that was on the screen only is not dropped by the news of what the other tab did before', async () => {
		await openSaved();
		const theirs = newDraft();
		theirs.name = 'Leg day';
		theirs.exercises.push(blankExercise('Squat'));
		localStorage.setItem(DRAFT_KEY, JSON.stringify(theirs));
		await type(planName(), 'Full body A, here');
		await fireEvent.click(
			within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' })
		);

		// The other tab typed twice, then saved. This tab was asleep and hears
		// all of it together, when the storage is already empty.
		localStorage.removeItem(DRAFT_KEY);
		const typed = JSON.stringify(theirs);
		for (const newValue of [typed, typed, null]) {
			window.dispatchEvent(new StorageEvent('storage', { key: DRAFT_KEY, newValue }));
		}
		await settle();

		expect(planName()).toHaveValue('Full body A, here');
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
		expect(readDraft(ME)?.name).toBe('Full body A, here');
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});

	it('a draft another tab kept while this plan was loading is the one shown', async () => {
		const loading = pending<WorkoutTemplateDetail>();
		api.getWorkoutTemplate.mockReturnValue(loading.promise);
		render(PlanEditor, { props: { target: 4, accountId: ME } });

		const theirs = draftOf(savedPlanOf(fullBody()));
		theirs.name = 'Full body A, from the other tab';
		fromAnotherTab(theirs);
		loading.resolve(fullBody());

		expect(await screen.findByDisplayValue('Full body A, from the other tab')).toBeInTheDocument();
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
	});

	it('"Resume it" on a question about a draft that is gone by then opens the plan asked for', async () => {
		const theirs = newDraft();
		theirs.name = 'Leg day';
		theirs.exercises.push(blankExercise('Squat'));
		localStorage.setItem(DRAFT_KEY, JSON.stringify(theirs));
		api.getWorkoutTemplate.mockResolvedValue(fullBody());
		render(PlanEditor, { props: { target: 4, accountId: ME } });
		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });

		// A save sent earlier from this tab is answered, and the draft goes.
		localStorage.removeItem(DRAFT_KEY);
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Resume it' }));

		expect(await screen.findByDisplayValue('Full body A')).toBeInTheDocument();
		expect(goto).not.toHaveBeenCalled();
	});
});

describe('Another account signed in on this browser', () => {
	it('the check on opening is not made as that account, and the draft stays as it is', async () => {
		const view = await openSaved();
		await type(planName(), 'Full body A, mine');
		view.unmount();
		localStorage.setItem('auth.activeUserId', '8');
		api.getWorkoutTemplate.mockClear();
		// What the server answers the other account about this plan.
		api.getWorkoutTemplate.mockRejectedValue(notFound());

		render(PlanEditor, { props: { target: 4, accountId: ME } });
		await screen.findByDisplayValue('Full body A, mine');
		await settle();

		expect(api.getWorkoutTemplate).not.toHaveBeenCalled();
		expect(screen.queryByText('This plan was deleted somewhere else.')).not.toBeInTheDocument();
		expect(readDraft(ME)).toMatchObject({ name: 'Full body A, mine', saved: { id: 4 } });
	});

	it('"Delete plan" deletes nothing and says so', async () => {
		api.deleteWorkoutTemplate.mockRejectedValue(notFound());
		await openSaved();
		localStorage.setItem('auth.activeUserId', '8');

		await fireEvent.click(screen.getByRole('button', { name: 'Delete plan' }));
		await fireEvent.click(
			within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete plan' })
		);

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Another account is signed in on this browser. Nothing was deleted.'
		);
		expect(api.deleteWorkoutTemplate).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('a plan is not loaded as that account', async () => {
		localStorage.setItem('auth.activeUserId', '8');
		api.getWorkoutTemplate.mockRejectedValue(notFound());

		render(PlanEditor, { props: { target: 4, accountId: ME } });

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'This plan could not be loaded. Another account is signed in on this browser.'
		);
		expect(api.getWorkoutTemplate).not.toHaveBeenCalled();
	});
});

describe('Smaller things the second review found', () => {
	function legDaySaved(name: string): WorkoutTemplateDetail {
		const saved = fullBody(1, name);
		saved.template.id = 9;
		saved.exercises = [{ ...saved.exercises[0], exercise_type: 'Squat', settings: [] }];
		return saved;
	}

	it('a new plan sent again says it was changed somewhere else, also when the person typed on meanwhile', async () => {
		const again = pending<WorkoutTemplateDetail>();
		api.createWorkoutTemplate
			.mockRejectedValueOnce(noConnection())
			.mockReturnValueOnce(again.promise);
		openNew();
		await type(planName(), 'Leg day');
		await addExercise('Squat');
		await fireEvent.click(saveButton());
		await screen.findByRole('alert');

		await fireEvent.click(saveButton());
		await type(planName(), 'Leg day!');
		again.resolve(legDaySaved('Leg day, edited on the laptop'));

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'This plan was already saved, then changed somewhere else.'
			)
		);
		expect(planName()).toHaveValue('Leg day!');
	});

	it('a refusal that names an exercise by its place goes when the places change', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(
			refused({
				rule: 'exercise_name',
				field: 'exercise_type',
				exercise: 1,
				setting: null,
				message: 'Exercise 2 needs a name.'
			})
		);
		await openSaved();
		const second = await openLine('Dumbbell press');
		await type(second.getByRole('textbox', { name: 'Exercise' }), '');
		await fireEvent.click(saveButton());
		expect(await screen.findByText('This plan cannot be saved yet.')).toBeInTheDocument();

		await fireEvent.click(line('Plank').getByRole('button', { name: 'Move Plank up' }));

		expect(screen.queryByText('Exercise 2 needs a name.')).not.toBeInTheDocument();
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
	});

	it('a refusal about an exercise removed while the save was on its way marks nothing', async () => {
		const answer = pending<WorkoutTemplateDetail>();
		api.updateWorkoutTemplate.mockReturnValue(answer.promise);
		await openSaved();
		const plank = await openLine('Plank');
		await fireEvent.click(option(plank, 'Time'));
		await fireEvent.click(saveButton());

		await fireEvent.click(plank.getByRole('button', { name: 'Remove from plan' }));
		answer.reject(
			refused({
				rule: 'tracking',
				field: 'tracking',
				exercise: 2,
				setting: null,
				message: 'Plank: track reps or time, or both.'
			})
		);
		await settle();

		expect(screen.queryByText('This plan cannot be saved yet.')).not.toBeInTheDocument();
		expect(state()).toHaveTextContent('Unsaved changes, kept on this phone');
	});

	it('a message that says "kept on this phone" goes once the phone can no longer keep the plan', async () => {
		api.updateWorkoutTemplate.mockRejectedValue(noConnection());
		await openSaved();
		await type(planName(), 'Full body B');
		await fireEvent.click(saveButton());
		expect(await screen.findByRole('alert')).toHaveTextContent('It is kept on this phone.');

		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});
		await type(planName(), 'Full body C');

		expect(screen.queryByText(/It is kept on this phone/)).not.toBeInTheDocument();
		expect(state()).toHaveTextContent('This phone could not keep them');
		full.mockRestore();
	});

	it('an exercise does not change under "Saved." when "as last time" answers after the save', async () => {
		api.getExerciseTypes.mockResolvedValue(['Side plank']);
		const last = pending<ReturnType<typeof sidePlankLastTime>>();
		api.getLastExerciseData.mockReturnValue(last.promise);
		const saved = fullBody(4);
		saved.exercises.push({
			...saved.exercises[0],
			id: 43,
			position: 3,
			exercise_type: 'Side plank',
			settings: []
		});
		api.updateWorkoutTemplate.mockResolvedValue(saved);
		await openSaved();
		await waitFor(() => expect(api.getExerciseTypes).toHaveBeenCalled());
		await addExercise('Side plank');
		await fireEvent.click(saveButton());
		await waitFor(() => expect(state()).toHaveTextContent('Saved.'));

		last.resolve(sidePlankLastTime());
		await settle();

		expect(state()).toHaveTextContent('Saved.');
		expect(readDraft(ME)).toBeNull();
	});

	it('an arrow that raises the question about another plan leaves the keyboard on "Cancel"', async () => {
		await openSaved();
		const theirs = newDraft();
		theirs.name = 'Leg day';
		theirs.exercises.push(blankExercise('Squat'));
		localStorage.setItem(DRAFT_KEY, JSON.stringify(theirs));

		await fireEvent.click(line('Plank').getByRole('button', { name: 'Move Plank up' }));
		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		await settle();

		expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});
});
