import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The Plans page: the list of plans, "New plan", Start, and the question
// asked when another plan is started while unsaved work is kept.

const apiMocks = vi.hoisted(() => ({
	createWorkoutTemplate: vi.fn(),
	startWorkoutFromTemplate: vi.fn()
}));
const goto = vi.hoisted(() => vi.fn(async () => undefined));
const authStore = vi.hoisted(() => ({ state: null as unknown }));

vi.mock('$lib/api', () => apiMocks);
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$lib/auth', async () => {
	const { writable } = await import('svelte/store');
	authStore.state = writable({
		status: 'authenticated',
		user: { id: 7, username: 'ada', role: 'user', must_change_password: false },
		offline: false
	});
	return { auth: authStore };
});

import { blankExercise, draftOf, newDraft, savedPlanOf, type PlanDraft } from '$lib/plans/draft';
import { dropDraft, keepDraft, readDraft } from '$lib/plans/draftStore';
import type { WorkoutTemplate } from '$lib/types';
import PlansPage from '../routes/templates/+page.svelte';

function plan(id: number, name: string, more: Partial<WorkoutTemplate> = {}): WorkoutTemplate {
	return {
		id,
		name,
		version: 1,
		exercise_count: 5,
		times_used: 0,
		last_used_at: null,
		created_at: '2026-05-01T08:00:00Z',
		updated_at: '2026-05-02T08:00:00Z',
		...more
	};
}

const pushDay = plan(4, 'Push day', { exercise_count: 1 });

function show(plans: WorkoutTemplate[] = [pushDay], failed = false) {
	render(PlansPage, { data: { templates: plans, failed } });
}

/** An unsaved new plan with two exercises, kept on the device for account 7. */
function keepUnsavedLegDay(): PlanDraft {
	const draft = newDraft(new Date(Date.now() - 12 * 60_000));
	draft.name = 'Leg day';
	draft.exercises.push(blankExercise('Squat'), blankExercise('Lunge'));
	expect(keepDraft(7, draft)).toEqual({ kept: true });
	return draft;
}

/** Unsaved changes to the saved plan `id`, kept on the device for account 7. */
function keepChangesTo(id: number, name: string): PlanDraft {
	const draft = draftOf(
		savedPlanOf({ template: plan(id, name), exercises: [] }),
		new Date(Date.now() - 3 * 60 * 60_000)
	);
	draft.name = `${name}, changed`;
	expect(keepDraft(7, draft)).toEqual({ kept: true });
	return draft;
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('The list of plans', () => {
	it('says how many exercises each plan has, and its use once a session recorded it', () => {
		show([
			plan(1, 'Full body A', {
				times_used: 17,
				// Noon, so the day is the same in every time zone the tests run in.
				last_used_at: '2026-12-20T12:00:00Z'
			}),
			plan(2, 'Home mobility', {
				exercise_count: 1,
				times_used: 1,
				last_used_at: '2026-12-08T12:00:00Z'
			}),
			plan(3, 'Never recorded', { exercise_count: 6 })
		]);

		expect(screen.getByText('5 exercises · used 17 times · last Sun 20 Dec')).toBeInTheDocument();
		expect(screen.getByText('1 exercise · used once · last Tue 8 Dec')).toBeInTheDocument();
		// Nothing about use: the sessions from before this round recorded no plan.
		expect(screen.getByText('6 exercises')).toBeInTheDocument();
		expect(screen.queryByText(/never used/i)).not.toBeInTheDocument();
	});

	it('has a way to "Merge plans"', () => {
		show();
		expect(screen.getByRole('link', { name: 'Merge plans' })).toHaveAttribute(
			'href',
			'/templates/merge'
		);
	});

	it('says so when the plans could not be loaded, in place of an empty list', () => {
		show([], true);
		expect(screen.getByRole('alert')).toHaveTextContent('Your plans could not be loaded.');
		expect(screen.queryByText(/No plan yet/)).not.toBeInTheDocument();
	});

	it('opens the editor on a new plan, and on the plan that is tapped', async () => {
		show();

		await fireEvent.click(screen.getByRole('button', { name: '+ New plan' }));
		expect(goto).toHaveBeenLastCalledWith('/templates/new');

		await fireEvent.click(screen.getByRole('link', { name: /Push day/ }));
		expect(goto).toHaveBeenLastCalledWith('/templates/4');
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});
});

describe('Starting another plan while unsaved work is kept', () => {
	it('asks, and shows the plan, its size and when it was last changed', async () => {
		keepUnsavedLegDay();
		show();

		await fireEvent.click(screen.getByRole('button', { name: '+ New plan' }));

		const dialog = screen.getByRole('dialog', { name: 'You have an unsaved plan' });
		expect(dialog).toHaveTextContent(
			'Leg day, 2 exercises, last changed 12 minutes ago. It is kept on this phone until you save or discard it.'
		);
		expect(goto).not.toHaveBeenCalled();
	});

	it('"Resume it" opens the unsaved plan and keeps it', async () => {
		const draft = keepUnsavedLegDay();
		show();
		await fireEvent.click(screen.getByRole('link', { name: /Push day/ }));

		await fireEvent.click(screen.getByRole('button', { name: 'Resume it' }));

		expect(goto).toHaveBeenLastCalledWith('/templates/new');
		expect(readDraft(7)).toEqual(draft);
	});

	it('"Resume it" opens the plan asked for when the unsaved plan is gone by then', async () => {
		const draft = keepUnsavedLegDay();
		show();
		await fireEvent.click(screen.getByRole('link', { name: /Push day/ }));

		// A save sent before the person came here is answered, and the draft goes.
		dropDraft(7, draft.draftId);
		await fireEvent.click(screen.getByRole('button', { name: 'Resume it' }));

		expect(goto).toHaveBeenLastCalledWith('/templates/4');
	});

	it('"Discard it and start a new plan" removes it, then opens a new plan', async () => {
		keepUnsavedLegDay();
		show();
		await fireEvent.click(screen.getByRole('button', { name: '+ New plan' }));

		await fireEvent.click(screen.getByRole('button', { name: 'Discard it and start a new plan' }));

		expect(readDraft(7)).toBeNull();
		expect(goto).toHaveBeenLastCalledWith('/templates/new');
	});

	it('names the plan it goes on to, and resumes the changes to a saved plan at its address', async () => {
		const draft = keepChangesTo(9, 'Pull day');
		show([pushDay, plan(9, 'Pull day')]);

		await fireEvent.click(screen.getByRole('link', { name: /Push day/ }));
		const dialog = screen.getByRole('dialog');
		expect(dialog).toHaveTextContent('Pull day, changed, 0 exercises, last changed 3 hours ago.');
		expect(
			within(dialog).getByRole('button', { name: 'Discard it and open Push day' })
		).toBeVisible();

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Resume it' }));
		expect(goto).toHaveBeenLastCalledWith('/templates/9');
		expect(readDraft(7)).toEqual(draft);
	});

	it('"Cancel" changes nothing', async () => {
		const draft = keepUnsavedLegDay();
		show();
		await fireEvent.click(screen.getByRole('button', { name: '+ New plan' }));

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(goto).not.toHaveBeenCalled();
		expect(readDraft(7)).toEqual(draft);
	});

	it('does not ask for the plan whose unsaved changes are kept: it is that plan', async () => {
		keepChangesTo(4, 'Push day');
		show();

		await fireEvent.click(screen.getByRole('link', { name: /Push day/ }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(goto).toHaveBeenLastCalledWith('/templates/4');
	});

	it('does not ask about a new plan with nothing in it', async () => {
		keepDraft(7, newDraft());
		show();

		await fireEvent.click(screen.getByRole('link', { name: /Push day/ }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(goto).toHaveBeenLastCalledWith('/templates/4');
	});

	it("does not ask about another account's unsaved plan", async () => {
		const theirs = newDraft();
		theirs.name = 'Not mine';
		keepDraft(8, theirs);
		show();

		await fireEvent.click(screen.getByRole('button', { name: '+ New plan' }));

		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
		expect(goto).toHaveBeenLastCalledWith('/templates/new');
	});
});

describe('"Start" on the Plans page', () => {
	async function startButton() {
		show();
		return screen.getByRole('button', { name: 'Start Push day' });
	}

	it("asks the server for the same start as Today's picker, then opens Today", async () => {
		apiMocks.startWorkoutFromTemplate.mockResolvedValue({ id: 77 });

		await fireEvent.click(await startButton());

		await waitFor(() => expect(goto).toHaveBeenCalledWith('/'));
		expect(apiMocks.startWorkoutFromTemplate).toHaveBeenCalledTimes(1);
		const [planId, payload, , key] = apiMocks.startWorkoutFromTemplate.mock.calls[0];
		expect(planId).toBe(4);
		// The start only: the page sends no exercise and creates none.
		expect(payload).toEqual({
			date: expect.any(String),
			start_time: payload.date,
			timezone_offset_minutes: new Date(payload.date).getTimezoneOffset()
		});
		expect(key).toMatch(/^w:-\d+$/);
		expect(apiMocks.createWorkoutTemplate).not.toHaveBeenCalled();
	});

	it('sends the same start again when its answer was lost, so one session is made', async () => {
		apiMocks.startWorkoutFromTemplate
			.mockRejectedValueOnce(new TypeError('Failed to fetch'))
			.mockResolvedValueOnce({ id: 77 });

		const start = await startButton();
		await fireEvent.click(start);
		await waitFor(() => expect(start).toBeEnabled());
		expect(goto).not.toHaveBeenCalled();
		await fireEvent.click(start);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/'));

		const [first, second] = apiMocks.startWorkoutFromTemplate.mock.calls;
		expect(second[1]).toEqual(first[1]);
		expect(second[3]).toBe(first[3]);
	});

	it('starts afresh after the server answered, with a refusal or a session', async () => {
		apiMocks.startWorkoutFromTemplate
			.mockRejectedValueOnce(new Error('You already have an active session.'))
			.mockResolvedValueOnce({ id: 78 });

		const start = await startButton();
		await fireEvent.click(start);
		expect(await screen.findByText('You already have an active session.')).toBeInTheDocument();
		await waitFor(() => expect(start).toBeEnabled());
		await fireEvent.click(start);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/'));

		const [first, second] = apiMocks.startWorkoutFromTemplate.mock.calls;
		expect(second[3]).not.toBe(first[3]);
	});
});

describe('A plan opened in a new tab', () => {
	it('leaves a click with Ctrl, Cmd or Shift to the browser', async () => {
		keepUnsavedLegDay();
		show();
		const link = screen.getByRole('link', { name: /Push day/ });
		expect(link).toHaveAttribute('href', '/templates/4');

		for (const held of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
			const click = new MouseEvent('click', { bubbles: true, cancelable: true, ...held });
			link.dispatchEvent(click);
			expect(click.defaultPrevented).toBe(false);
		}

		expect(goto).not.toHaveBeenCalled();
		expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
	});
});
