import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { readable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Today's Plans page against the server that checks every rule for a plan and
// refuses an update that started from an older version.

const apiMocks = vi.hoisted(() => ({
	createWorkoutTemplate: vi.fn(),
	deleteWorkoutTemplate: vi.fn(),
	duplicateWorkoutTemplate: vi.fn(),
	getWorkoutTemplate: vi.fn(),
	getWorkoutTemplates: vi.fn(),
	startWorkoutFromTemplate: vi.fn(),
	updateWorkoutTemplate: vi.fn()
}));

vi.mock('$lib/api', () => apiMocks);
vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => undefined) }));
vi.mock('$app/stores', () => ({
	page: readable({ url: new URL('http://localhost/templates') })
}));

import PlansPage from '../routes/templates/+page.svelte';

function pushDay(version: number) {
	return {
		template: {
			id: 4,
			name: 'Push day',
			version,
			exercise_count: 1,
			created_at: '2026-05-01T08:00:00Z',
			updated_at: '2026-05-02T08:00:00Z'
		},
		exercises: [
			{
				id: 40,
				template_id: 4,
				position: 0,
				exercise_type: 'Bench Press',
				notes: null,
				per_side_weight: false,
				split_weight: false,
				settings: []
			}
		]
	};
}

async function openPushDay() {
	render(PlansPage, { data: { templates: [pushDay(3).template] } });
	const save = await screen.findByRole('button', { name: 'Save template' });
	await screen.findByDisplayValue('Push day');
	return save;
}

describe('Saving on the Plans page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		Element.prototype.scrollIntoView = vi.fn();
		apiMocks.getWorkoutTemplate.mockResolvedValue(pushDay(3));
		apiMocks.getWorkoutTemplates.mockResolvedValue([pushDay(3).template]);
	});

	it('sends the version of the plan it loaded, then the one each save gives back', async () => {
		apiMocks.updateWorkoutTemplate
			.mockResolvedValueOnce(pushDay(4))
			.mockResolvedValueOnce(pushDay(5));

		const save = await openPushDay();
		await fireEvent.click(save);
		await screen.findByText('Template updated.');
		await fireEvent.click(save);
		await waitFor(() => expect(apiMocks.updateWorkoutTemplate).toHaveBeenCalledTimes(2));

		const [first, second] = apiMocks.updateWorkoutTemplate.mock.calls;
		expect(first[0]).toBe(4);
		expect(first[1]).toMatchObject({ name: 'Push day', version: 3 });
		expect(first[1].exercises).toHaveLength(1);
		expect(second[1]).toMatchObject({ version: 4 });
	});

	it('shows what the server says when it refuses an update, and keeps what was typed', async () => {
		const refusal = 'Bench Press: "Per side" needs weight.';
		apiMocks.updateWorkoutTemplate.mockRejectedValue(new Error(refusal));

		const save = await openPushDay();
		const name = screen.getByDisplayValue('Push day');
		await fireEvent.input(name, { target: { value: 'Push day, heavier' } });
		await fireEvent.click(save);

		const shown = await screen.findByText(refusal);
		expect(screen.getByDisplayValue('Push day, heavier')).toBeInTheDocument();
		expect(screen.queryByText('Template updated.')).not.toBeInTheDocument();
		// The message stands at the top of a long page and the button at its
		// bottom. The page asks the browser to scroll to it, once, and only as
		// far as needed: a message already on screen moves nothing. Whether it
		// can then be read, clear of the bar at the top, only a browser shows.
		const scroll = shown.closest('.page-notices')?.scrollIntoView;
		expect(scroll).toHaveBeenCalledTimes(1);
		expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }));
	});

	it('shows what the server says when the plan was changed somewhere else', async () => {
		const changed =
			'This plan was changed somewhere else after you opened it, so nothing was saved. Open it again to see it as it is now.';
		apiMocks.updateWorkoutTemplate.mockRejectedValue(new Error(changed));

		await fireEvent.click(await openPushDay());

		expect(await screen.findByText(changed)).toBeInTheDocument();
	});

	it('saves the plan it shows when two plans were opened one after the other', async () => {
		// "Pull day" is tapped after "Push day", and the answer for "Push day"
		// comes last. The page must not send one plan's content to the other.
		const pullDay = {
			template: { ...pushDay(1).template, id: 5, name: 'Pull day', version: 1 },
			exercises: [{ ...pushDay(1).exercises[0], id: 50, template_id: 5, exercise_type: 'Row' }]
		};
		const answers = new Map<number, (detail: unknown) => void>();
		apiMocks.getWorkoutTemplate.mockImplementation(
			(id: number) => new Promise((resolve) => answers.set(id, resolve))
		);
		apiMocks.updateWorkoutTemplate.mockResolvedValue(pullDay);

		render(PlansPage, { data: { templates: [pushDay(1).template, pullDay.template] } });
		await waitFor(() => expect(answers.has(4)).toBe(true));
		await fireEvent.click(screen.getByRole('button', { name: /Pull day/ }));
		await waitFor(() => expect(answers.has(5)).toBe(true));
		answers.get(5)?.(pullDay);
		await screen.findByDisplayValue('Pull day');
		answers.get(4)?.(pushDay(1));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(screen.getByDisplayValue('Pull day')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Save template' }));
		await waitFor(() => expect(apiMocks.updateWorkoutTemplate).toHaveBeenCalledTimes(1));
		const [id, sent] = apiMocks.updateWorkoutTemplate.mock.calls[0];
		expect(id).toBe(5);
		expect(sent).toMatchObject({ name: 'Pull day', version: 1 });
	});

	it('switches "Split L/R" off with "Per-side", which hides it', async () => {
		const split = pushDay(3);
		split.exercises[0].per_side_weight = true;
		split.exercises[0].split_weight = true;
		apiMocks.getWorkoutTemplate.mockResolvedValue(split);
		apiMocks.updateWorkoutTemplate.mockResolvedValue(pushDay(4));

		const save = await openPushDay();
		await fireEvent.click(screen.getByRole('switch', { name: 'Per-side' }));
		expect(screen.queryByRole('switch', { name: 'Split L/R' })).not.toBeInTheDocument();
		await fireEvent.click(save);

		await waitFor(() => expect(apiMocks.updateWorkoutTemplate).toHaveBeenCalledTimes(1));
		const sent = apiMocks.updateWorkoutTemplate.mock.calls[0][1];
		expect(sent.exercises[0]).toMatchObject({ per_side_weight: false, split_weight: false });
	});

	it('sends a half-filled setting as typed, so the server can refuse it', async () => {
		apiMocks.updateWorkoutTemplate.mockRejectedValue(
			new Error('Bench Press: a setting needs a name and a value. Fill it in or remove it.')
		);

		const save = await openPushDay();
		await fireEvent.click(screen.getByRole('button', { name: '+ Setting' }));
		await fireEvent.input(screen.getByPlaceholderText('Setting'), { target: { value: 'Grip' } });
		await fireEvent.click(save);

		await waitFor(() => expect(apiMocks.updateWorkoutTemplate).toHaveBeenCalledTimes(1));
		const sent = apiMocks.updateWorkoutTemplate.mock.calls[0][1];
		expect(sent.exercises[0].settings).toContainEqual({ key: 'Grip', value: '' });
		expect(
			await screen.findByText(
				'Bench Press: a setting needs a name and a value. Fill it in or remove it.'
			)
		).toBeInTheDocument();
		expect(screen.getByDisplayValue('Grip')).toBeInTheDocument();
	});

	it('leaves a plan with no name to the server, and shows its words', async () => {
		apiMocks.updateWorkoutTemplate.mockRejectedValue(new Error('Give the plan a name.'));

		const save = await openPushDay();
		await fireEvent.input(screen.getByDisplayValue('Push day'), { target: { value: ' ' } });
		await fireEvent.click(save);

		expect(await screen.findByText('Give the plan a name.')).toBeInTheDocument();
	});

	it('shows what the server says when it refuses a new plan', async () => {
		apiMocks.createWorkoutTemplate.mockRejectedValue(new Error('Add at least one exercise.'));

		await openPushDay();
		await fireEvent.click(screen.getByRole('button', { name: '+ New template' }));
		await fireEvent.input(screen.getByPlaceholderText('Push Day A'), {
			target: { value: 'Empty' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Save template' }));

		expect(await screen.findByText('Add at least one exercise.')).toBeInTheDocument();
		expect(apiMocks.createWorkoutTemplate).toHaveBeenCalledWith({ name: 'Empty', exercises: [] });
		expect(screen.getByDisplayValue('Empty')).toBeInTheDocument();
	});
});
