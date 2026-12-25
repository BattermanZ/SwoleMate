import { waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkoutTemplate, WorkoutTemplateDetail } from '$lib/types';

const apiMocks = vi.hoisted(() => ({
	getWorkoutTemplates: vi.fn(),
	getWorkoutTemplate: vi.fn()
}));

vi.mock('$lib/api', () => apiMocks);

import { setActiveUserId } from '$lib/auth/scope';
import { heldPlan, heldPlans, refreshHeldPlans } from '$lib/offline/plans';
import { plansToPickFrom } from '$lib/today/planStart';

function listed(id: number, name: string, updatedAt: string): WorkoutTemplate {
	return {
		id,
		name,
		version: 1,
		exercise_count: 1,
		times_used: 0,
		last_used_at: null,
		created_at: '2026-05-01T08:00:00Z',
		updated_at: updatedAt
	};
}

function detail(template: WorkoutTemplate, exercise: string): WorkoutTemplateDetail {
	return {
		template,
		exercises: [
			{
				id: template.id * 10,
				template_id: template.id,
				position: 0,
				exercise_type: exercise,
				notes: null,
				per_side_weight: false,
				split_weight: false,
				settings: []
			}
		]
	};
}

const offline = () => new TypeError('Failed to fetch');

describe('the plans this device holds', () => {
	const push = listed(1, 'Push day', '2026-05-02T08:00:00Z');
	const pull = listed(2, 'Pull day', '2026-05-03T08:00:00Z');

	beforeEach(() => {
		localStorage.clear();
		vi.stubGlobal('indexedDB', undefined);
		setActiveUserId(1);
		apiMocks.getWorkoutTemplates.mockReset();
		apiMocks.getWorkoutTemplate.mockReset();
	});

	it('writes nothing when the account signed out while the plans were loading', async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push]);
		let arrive: (plan: WorkoutTemplateDetail) => void = () => {};
		apiMocks.getWorkoutTemplate.mockReturnValue(
			new Promise<WorkoutTemplateDetail>((resolve) => (arrive = resolve))
		);

		const refresh = refreshHeldPlans();
		await waitFor(() => expect(apiMocks.getWorkoutTemplate).toHaveBeenCalled());
		setActiveUserId(null);
		arrive(detail(push, 'Bench Press'));
		await refresh;

		expect(Object.keys(localStorage).filter((key) => key.includes('offline.today.plans'))).toEqual(
			[]
		);
	});

	it('gives nothing of one account to the next one on the same device', async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push]);
		let arrive: (plan: WorkoutTemplateDetail) => void = () => {};
		apiMocks.getWorkoutTemplate.mockReturnValue(
			new Promise<WorkoutTemplateDetail>((resolve) => (arrive = resolve))
		);

		const refresh = refreshHeldPlans();
		await waitFor(() => expect(apiMocks.getWorkoutTemplate).toHaveBeenCalled());
		setActiveUserId(2);
		arrive(detail(push, 'Bench Press'));
		await refresh;

		expect(await heldPlans()).toEqual([]);
	});

	it('takes a copy of every plan, exercises included, while there is a connection', async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push, pull]);
		apiMocks.getWorkoutTemplate.mockImplementation(async (id: number) =>
			id === 1 ? detail(push, 'Bench Press') : detail(pull, 'Barbell Row')
		);

		await refreshHeldPlans();

		expect(await heldPlans()).toEqual([detail(push, 'Bench Press'), detail(pull, 'Barbell Row')]);
		expect(await heldPlan(2)).toEqual(detail(pull, 'Barbell Row'));
		expect(await heldPlan(3)).toBeNull();
	});

	it('fetches again only the plans that changed, and drops the ones that are gone', async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push, pull]);
		apiMocks.getWorkoutTemplate.mockImplementation(async (id: number) =>
			id === 1 ? detail(push, 'Bench Press') : detail(pull, 'Barbell Row')
		);
		await refreshHeldPlans();
		apiMocks.getWorkoutTemplate.mockClear();

		const pushEdited = listed(1, 'Push day', '2026-06-01T08:00:00Z');
		const legs = listed(3, 'Leg day', '2026-06-02T08:00:00Z');
		apiMocks.getWorkoutTemplates.mockResolvedValue([legs, pushEdited]);
		apiMocks.getWorkoutTemplate.mockImplementation(async (id: number) =>
			id === 1 ? detail(pushEdited, 'Incline Press') : detail(legs, 'Squat')
		);

		await refreshHeldPlans();

		expect(apiMocks.getWorkoutTemplate.mock.calls.map(([id]) => id).sort()).toEqual([1, 3]);
		expect(await heldPlans()).toEqual([detail(legs, 'Squat'), detail(pushEdited, 'Incline Press')]);

		apiMocks.getWorkoutTemplate.mockClear();
		await refreshHeldPlans();
		expect(apiMocks.getWorkoutTemplate).not.toHaveBeenCalled();
	});

	it('keeps what it holds when there is no connection', async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push]);
		apiMocks.getWorkoutTemplate.mockResolvedValue(detail(push, 'Bench Press'));
		await refreshHeldPlans();

		apiMocks.getWorkoutTemplates.mockRejectedValue(offline());
		await refreshHeldPlans();
		expect(await heldPlans()).toEqual([detail(push, 'Bench Press')]);

		// A plan whose exercises could not be fetched keeps the copy it had.
		const pushEdited = listed(1, 'Push day', '2026-06-01T08:00:00Z');
		apiMocks.getWorkoutTemplates.mockResolvedValue([pushEdited]);
		apiMocks.getWorkoutTemplate.mockRejectedValue(offline());
		await refreshHeldPlans();
		expect(await heldPlans()).toEqual([detail(push, 'Bench Press')]);
	});

	it('is kept per account', async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push]);
		apiMocks.getWorkoutTemplate.mockResolvedValue(detail(push, 'Bench Press'));
		await refreshHeldPlans();

		setActiveUserId(2);
		expect(await heldPlans()).toEqual([]);
		expect(await heldPlan(1)).toBeNull();
	});
});

describe('the plans Today offers to start from', () => {
	const push = listed(1, 'Push day', '2026-05-02T08:00:00Z');

	beforeEach(() => {
		localStorage.clear();
		vi.stubGlobal('indexedDB', undefined);
		setActiveUserId(1);
		apiMocks.getWorkoutTemplates.mockReset();
		apiMocks.getWorkoutTemplate.mockReset();
	});

	it("are the server's while it answers, and the device takes its copy of them", async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push]);
		apiMocks.getWorkoutTemplate.mockResolvedValue(detail(push, 'Bench Press'));

		expect(await plansToPickFrom()).toEqual({ plans: [push], fromDevice: false });
		await waitFor(async () => expect(await heldPlan(1)).toEqual(detail(push, 'Bench Press')));
	});

	it('are the ones this device holds when there is no connection', async () => {
		apiMocks.getWorkoutTemplates.mockResolvedValue([push]);
		apiMocks.getWorkoutTemplate.mockResolvedValue(detail(push, 'Bench Press'));
		await refreshHeldPlans();

		apiMocks.getWorkoutTemplates.mockRejectedValue(offline());
		expect(await plansToPickFrom()).toEqual({ plans: [push], fromDevice: true });
	});

	it('passes on an answer that is a refusal, not a lost connection', async () => {
		apiMocks.getWorkoutTemplates.mockRejectedValue(new Error('HTTP error! status: 500'));
		await expect(plansToPickFrom()).rejects.toThrow('status: 500');
	});
});
