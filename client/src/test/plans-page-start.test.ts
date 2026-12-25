import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { readable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
	createWorkoutTemplate: vi.fn(),
	deleteWorkoutTemplate: vi.fn(),
	duplicateWorkoutTemplate: vi.fn(),
	getWorkoutTemplate: vi.fn(),
	startWorkoutFromTemplate: vi.fn(),
	updateWorkoutTemplate: vi.fn()
}));
const goto = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('$lib/api', () => apiMocks);
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$app/stores', () => ({
	page: readable({ url: new URL('http://localhost/templates') })
}));

import PlansPage from '../routes/templates/+page.svelte';

const pushDay = {
	id: 4,
	name: 'Push day',
	version: 1,
	exercise_count: 1,
	created_at: '2026-05-01T08:00:00Z',
	updated_at: '2026-05-02T08:00:00Z'
};

async function openPushDay() {
	render(PlansPage, { data: { templates: [pushDay] } });
	const use = await screen.findByRole('button', { name: 'Use →' });
	await waitFor(() => expect(use).toBeEnabled());
	return use;
}

describe('"Use" on the Plans page', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		apiMocks.getWorkoutTemplate.mockResolvedValue({
			template: pushDay,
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
		});
	});

	it("asks the server for the same start as Today's picker, then opens Today", async () => {
		apiMocks.startWorkoutFromTemplate.mockResolvedValue({ id: 77 });

		await fireEvent.click(await openPushDay());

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

		const use = await openPushDay();
		await fireEvent.click(use);
		await waitFor(() => expect(use).toBeEnabled());
		expect(goto).not.toHaveBeenCalled();
		await fireEvent.click(use);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/'));

		const [first, second] = apiMocks.startWorkoutFromTemplate.mock.calls;
		expect(second[1]).toEqual(first[1]);
		expect(second[3]).toBe(first[3]);
	});

	it('starts afresh after the server answered, with a refusal or a session', async () => {
		apiMocks.startWorkoutFromTemplate
			.mockRejectedValueOnce(new Error('You already have an active session.'))
			.mockResolvedValueOnce({ id: 78 });

		const use = await openPushDay();
		await fireEvent.click(use);
		expect(await screen.findByText('You already have an active session.')).toBeInTheDocument();
		await waitFor(() => expect(use).toBeEnabled());
		await fireEvent.click(use);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/'));

		const [first, second] = apiMocks.startWorkoutFromTemplate.mock.calls;
		expect(second[3]).not.toBe(first[3]);
	});
});
