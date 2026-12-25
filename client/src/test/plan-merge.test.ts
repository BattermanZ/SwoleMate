import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// "Merge plans": pick at least two, put them in order, and go on to the editor
// with an unsaved plan. The API is the seam: each test gives the server's answer.

const api = vi.hoisted(() => ({
	getExerciseTypes: vi.fn(async () => [] as string[]),
	createWorkoutTemplate: vi.fn(),
	deleteWorkoutTemplate: vi.fn(),
	getWorkoutTemplate: vi.fn(),
	updateWorkoutTemplate: vi.fn()
}));
const goto = vi.hoisted(() => vi.fn(async () => undefined));
const navigation = vi.hoisted(() => ({
	starts: [] as Array<(to: { to: { url: URL } | null; willUnload: boolean }) => void>
}));
const authStore = vi.hoisted(() => ({ state: null as unknown }));

vi.mock('$lib/api', async (original) => ({
	...(await original<typeof import('$lib/api')>()),
	...api
}));
vi.mock('$app/navigation', () => ({
	goto,
	beforeNavigate: (heard: (typeof navigation.starts)[number]) => navigation.starts.push(heard)
}));
vi.mock('$lib/auth', async () => {
	const { writable } = await import('svelte/store');
	authStore.state = writable({
		status: 'authenticated',
		user: { id: 7, username: 'ada', role: 'user', must_change_password: false },
		offline: false
	});
	return { auth: authStore };
});

import { ApiError } from '$lib/api';
import PlanEditor from '$lib/components/plans/PlanEditor.svelte';
import { setActiveUserId } from '$lib/auth/scope';
import { blankExercise, newDraft, type PlanDraft } from '$lib/plans/draft';
import { keepDraft, readDraft } from '$lib/plans/draftStore';
import type { WorkoutTemplate, WorkoutTemplateDetail } from '$lib/types';
import MergePage from '../routes/templates/merge/+page.svelte';

const ME = 7;

/** A plan as the server holds it. */
function detail(id: number, name: string, exercises: string[]): WorkoutTemplateDetail {
	return {
		template: {
			id,
			name,
			version: 1,
			exercise_count: exercises.length,
			times_used: 0,
			last_used_at: null,
			created_at: '2026-05-01T08:00:00Z',
			updated_at: '2026-05-02T08:00:00Z'
		},
		exercises: exercises.map((exercise, position) => ({
			id: id * 100 + position,
			template_id: id,
			position,
			exercise_type: exercise,
			notes: null,
			per_side_weight: false,
			split_weight: false,
			settings: []
		}))
	};
}

const circuit = (id: number, name: string, count: number) =>
	detail(
		id,
		name,
		Array.from({ length: count }, (_, n) => `Station ${n + 1}`)
	);

/** What the server holds now. The page is shown the list as it was at the start. */
let server: Map<number, WorkoutTemplateDetail>;

const legDay = () => detail(1, 'Leg day', ['Leg press', 'Plank']);
const pushDay = () => detail(2, 'Push day', ['Dumbbell press', 'Leg press', 'Dips']);
const mobility = () => detail(3, 'Home mobility', ['Hip hinge']);

function show(...plans: WorkoutTemplateDetail[]) {
	server = new Map(plans.map((plan) => [plan.template.id, plan]));
	const templates: WorkoutTemplate[] = plans.map((plan) => plan.template);
	return render(MergePage, { data: { templates, failed: false } });
}

const pick = (name: string) =>
	screen.getByRole('button', { name: new RegExp(`^(\\d+ )?${name} \\d+ exercises?$`) });
const place = (name: string) => pick(name).querySelector('.box')?.textContent;
const go = () => screen.getByRole('button', { name: 'Continue to the editor' });
const state = () => screen.getByRole('status', { name: 'What you picked' });
const order = () =>
	Array.from(document.querySelectorAll('[data-entry] .t')).map((line) => line.textContent);
const names = (draft: PlanDraft | null) => draft?.exercises.map((exercise) => exercise.name);

async function pickAll(...plans: string[]) {
	for (const plan of plans) await fireEvent.click(pick(plan));
}

beforeEach(() => {
	vi.clearAllMocks();
	navigation.starts.length = 0;
	Element.prototype.scrollIntoView = vi.fn();
	setActiveUserId(ME);
	api.getWorkoutTemplate.mockImplementation(async (id: number) => {
		const plan = server.get(id);
		if (!plan) throw new ApiError(404, `Template #${id} not found`);
		return structuredClone(plan);
	});
});

describe('Picking the plans', () => {
	it('refuses to go on with fewer than two', async () => {
		show(legDay(), pushDay());
		expect(state()).toHaveTextContent('Pick at least two plans');
		expect(go()).toBeDisabled();
		expect(screen.getByText('Nothing picked yet.')).toBeInTheDocument();

		await pickAll('Leg day');
		expect(go()).toBeDisabled();

		await pickAll('Push day');
		expect(go()).toBeEnabled();
		expect(state()).toHaveTextContent('2 plans, 5 exercises');

		await pickAll('Leg day');
		expect(go()).toBeDisabled();
		await fireEvent.click(go());
		expect(api.getWorkoutTemplate).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('shows the place of each pick in the order', async () => {
		show(legDay(), pushDay(), mobility());
		await pickAll('Push day', 'Leg day', 'Home mobility');

		expect(['Leg day', 'Push day', 'Home mobility'].map(place)).toEqual(['2', '1', '3']);
		expect(pick('Push day')).toHaveAttribute('aria-pressed', 'true');

		await pickAll('Push day');
		expect(['Leg day', 'Push day', 'Home mobility'].map(place)).toEqual(['1', '', '2']);
		expect(pick('Push day')).toHaveAttribute('aria-pressed', 'false');
	});

	it('says that the plans stay as they are', () => {
		show(legDay(), pushDay());
		expect(screen.getByText(/the ones you pick stay as they are/)).toBeInTheDocument();
	});

	it('says so when there are not two plans to merge, or none could be loaded', () => {
		const none = show();
		expect(
			screen.getByText('You have no plan yet. A merge takes two or more.')
		).toBeInTheDocument();
		none.unmount();
		show(legDay());
		expect(screen.getByText('You have one plan. A merge takes two or more.')).toBeInTheDocument();

		render(MergePage, { data: { templates: [], failed: true } });
		expect(screen.getByRole('alert')).toHaveTextContent('Your plans could not be loaded.');
	});
});

describe('Putting them in order', () => {
	it('moves a plan up and down, and the keyboard stays on it', async () => {
		show(legDay(), pushDay(), mobility());
		await pickAll('Leg day', 'Push day', 'Home mobility');
		expect(order()).toEqual(['1. Leg day', '2. Push day', '3. Home mobility']);
		expect(screen.getByRole('button', { name: 'Move Leg day up' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Move Home mobility down' })).toBeDisabled();

		await fireEvent.click(screen.getByRole('button', { name: 'Move Home mobility up' }));
		expect(order()).toEqual(['1. Leg day', '2. Home mobility', '3. Push day']);
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Move Home mobility up' })).toHaveFocus()
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Move Home mobility up' }));
		expect(place('Home mobility')).toBe('1');
		// At the top that arrow is off: the other one of the line takes over.
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Move Home mobility down' })).toHaveFocus()
		);
	});
});

describe('The count against 64', () => {
	it('says how many exercises the plan will have', async () => {
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		expect(screen.getByText('5 of 64 exercises.')).toBeInTheDocument();
		expect(screen.getByText(/Exercises that appear in two plans are kept twice/)).toBeVisible();
	});

	it('over the limit says by how many, and still goes on to the editor with all of them', async () => {
		show(circuit(1, 'Long circuit', 38), circuit(2, 'Travel circuit', 27));
		await pickAll('Long circuit', 'Travel circuit');
		expect(screen.getByText('65 of 64 exercises.')).toBeInTheDocument();
		expect(
			screen.getByText(
				/That is 1 too many to save\. Unpick a plan, or continue and remove 1 in the editor\./
			)
		).toBeInTheDocument();

		await fireEvent.click(go());
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/templates/new'));
		expect(readDraft(ME)?.exercises).toHaveLength(65);
	});

	it('takes exactly 64', async () => {
		show(circuit(1, 'Long circuit', 37), circuit(2, 'Travel circuit', 27));
		await pickAll('Long circuit', 'Travel circuit');
		expect(screen.getByText('64 of 64 exercises.')).toBeInTheDocument();
		expect(screen.queryByText(/too many/)).not.toBeInTheDocument();
	});
});

describe('Going on to the editor', () => {
	it('opens an unsaved plan with every exercise of both, in the chosen order, and stores nothing on the server', async () => {
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		await fireEvent.click(screen.getByRole('button', { name: 'Move Push day up' }));

		await fireEvent.click(go());

		await waitFor(() => expect(goto).toHaveBeenCalledWith('/templates/new'));
		const draft = readDraft(ME);
		expect(draft).toMatchObject({ name: 'Push day + Leg day', saved: null, from: 'merge' });
		expect(names(draft)).toEqual(['Dumbbell press', 'Leg press', 'Dips', 'Leg press', 'Plank']);
		expect(api.createWorkoutTemplate).not.toHaveBeenCalled();
		expect(api.updateWorkoutTemplate).not.toHaveBeenCalled();
		expect(api.deleteWorkoutTemplate).not.toHaveBeenCalled();
	});

	it('a plan that changed since the page listed it corrects the count first', async () => {
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		server.set(1, detail(1, 'Leg day', ['Leg press', 'Plank', 'Lunge', 'Calf raise']));

		await fireEvent.click(go());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'“Leg day” was changed somewhere else. It has 4 exercises now. Check the count, then continue.'
		);
		expect(screen.getByText('7 of 64 exercises.')).toBeInTheDocument();
		expect(goto).not.toHaveBeenCalled();
		expect(readDraft(ME)).toBeNull();

		await fireEvent.click(go());
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/templates/new'));
		expect(readDraft(ME)?.exercises).toHaveLength(7);
	});

	it('a plan that was deleted meanwhile leaves the list and the picks', async () => {
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		server.delete(1);

		await fireEvent.click(go());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'“Leg day” was deleted somewhere else. It is no longer picked. Check the count, then continue.'
		);
		expect(order()).toEqual(['1. Push day']);
		expect(go()).toBeDisabled();
		expect(readDraft(ME)).toBeNull();
	});

	it('with no connection says so and keeps the picks', async () => {
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		api.getWorkoutTemplate.mockRejectedValue(new TypeError('Failed to fetch'));

		await fireEvent.click(go());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'The plans could not be read. There is no connection.'
		);
		expect(order()).toEqual(['1. Leg day', '2. Push day']);
		expect(go()).toBeEnabled();
	});

	it('asks nothing of the server for another account that signed in on this browser', async () => {
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		setActiveUserId(8);

		await fireEvent.click(go());

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'Another account is signed in on this browser.'
		);
		expect(api.getWorkoutTemplate).not.toHaveBeenCalled();
	});

	it('makes nothing when the person left before the plans were read', async () => {
		const answers: Array<() => void> = [];
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		api.getWorkoutTemplate.mockImplementation(
			(id: number) =>
				new Promise((resolve) => answers.push(() => resolve(structuredClone(server.get(id)))))
		);
		await fireEvent.click(go());
		for (const heard of navigation.starts) {
			heard({ to: { url: new URL('/progress', 'http://localhost') }, willUnload: false });
		}
		answers.forEach((answer) => answer());
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(readDraft(ME)).toBeNull();
		expect(goto).not.toHaveBeenCalled();
	});

	it('a source changed or deleted afterwards leaves the draft as it was made', async () => {
		const page = show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		await fireEvent.click(go());
		await waitFor(() => expect(goto).toHaveBeenCalled());
		page.unmount();

		server.set(1, detail(1, 'Leg day, new', ['Hack squat']));
		server.delete(2);
		render(PlanEditor, { props: { target: 'new', accountId: ME } });
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(screen.getByDisplayValue('Leg day + Push day')).toBeInTheDocument();
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(order()).toEqual([
			'1. Leg press',
			'2. Plank',
			'3. Dumbbell press',
			'4. Leg press',
			'5. Dips'
		]);
		// What the page announced is what the editor shows.
		expect(screen.getByText('5 of 64')).toBeInTheDocument();
	});

	it('"Cancel" goes back to the plans', async () => {
		show(legDay(), pushDay());
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(goto).toHaveBeenCalledWith('/templates');
	});
});

describe('While unsaved work on another plan is kept', () => {
	function keepUnsavedWork(): PlanDraft {
		const draft = newDraft();
		draft.name = 'Pull day';
		draft.exercises.push(blankExercise('Row'));
		keepDraft(ME, draft);
		return draft;
	}

	async function continueOverIt() {
		const kept = keepUnsavedWork();
		show(legDay(), pushDay());
		await pickAll('Leg day', 'Push day');
		await fireEvent.click(go());
		const dialog = await screen.findByRole('dialog', { name: 'You have an unsaved plan' });
		return { kept, dialog };
	}

	it('asks before the merge takes its place, and "Cancel" keeps the picks', async () => {
		const { kept, dialog } = await continueOverIt();
		expect(dialog).toHaveTextContent('Pull day, 1 exercise');
		expect(readDraft(ME)).toEqual(kept);

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		expect(readDraft(ME)).toEqual(kept);
		expect(order()).toEqual(['1. Leg day', '2. Push day']);
		expect(goto).not.toHaveBeenCalled();
	});

	it('"Resume it" opens the unsaved plan', async () => {
		const { kept, dialog } = await continueOverIt();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Resume it' }));
		expect(goto).toHaveBeenCalledWith('/templates/new');
		expect(readDraft(ME)).toEqual(kept);
	});

	it('"Discard it and merge these plans" goes on', async () => {
		const { dialog } = await continueOverIt();
		await fireEvent.click(
			within(dialog).getByRole('button', { name: 'Discard it and merge these plans' })
		);
		expect(goto).toHaveBeenCalledWith('/templates/new');
		expect(readDraft(ME)?.name).toBe('Leg day + Push day');
	});
});
