import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createWorkout,
	getWorkout,
	getWorkouts,
	getWorkoutTemplate,
	getWorkoutTemplates,
	startWorkoutFromTemplate
} from '$lib/api';
import { kvGet, kvListKeys, kvSet } from '$lib/offline/storage';
import type { OfflineSessionRecord } from '$lib/offline/todaySessions';
import type { WorkoutTemplateDetail } from '$lib/types';
import TodayPage from '../routes/+page.svelte';

vi.mock('$lib/api', () => ({
	cancelExercise: vi.fn(),
	cancelWorkout: vi.fn(),
	createExercise: vi.fn(),
	createSet: vi.fn(),
	createWorkout: vi.fn(),
	endExercise: vi.fn(),
	endWorkout: vi.fn(),
	getExerciseTypes: vi.fn(async () => []),
	getLastExerciseData: vi.fn(async () => null),
	getVolumeStats: vi.fn(async () => ({ personal_records: { estimated_max_1rm: null } })),
	getWorkout: vi.fn(),
	getWorkouts: vi.fn(),
	getWorkoutTemplate: vi.fn(),
	getWorkoutTemplates: vi.fn(),
	replaceSets: vi.fn(),
	startWorkoutFromTemplate: vi.fn()
}));

const pushDay: WorkoutTemplateDetail = {
	template: {
		id: 4,
		name: 'Push day',
		exercise_count: 2,
		created_at: '2026-05-01T08:00:00Z',
		updated_at: '2026-05-02T08:00:00Z'
	},
	exercises: [
		{
			id: 40,
			template_id: 4,
			position: 0,
			exercise_type: 'Bench Press',
			notes: 'Touch the chest',
			per_side_weight: false,
			split_weight: false,
			settings: []
		},
		{
			id: 41,
			template_id: 4,
			position: 1,
			exercise_type: 'Dips',
			notes: null,
			per_side_weight: false,
			split_weight: false,
			settings: []
		}
	]
};

const noConnection = () => Promise.reject(new TypeError('Failed to fetch'));

const plannedPicks = () =>
	within(screen.getByText('▸ Template plan').closest('.template-plan') as HTMLElement)
		.getAllByRole('button')
		.map((button) => button.textContent?.trim());

describe('Today with no connection', () => {
	beforeEach(() => {
		localStorage.setItem('auth.activeUserId', '1');
		for (const call of [
			getWorkouts,
			getWorkout,
			getWorkoutTemplates,
			getWorkoutTemplate,
			startWorkoutFromTemplate,
			createWorkout
		]) {
			vi.mocked(call).mockImplementation(noConnection as never);
		}
	});

	it('starts a session from a plan this device holds, and keeps the plan with it', async () => {
		await kvSet('u1:offline.today.plans', [pushDay]);

		render(TodayPage);
		const useTemplate = await screen.findByRole('button', { name: 'Use template' });
		await waitFor(() => expect(useTemplate).toBeEnabled());
		await fireEvent.click(useTemplate);
		await fireEvent.click(await screen.findByRole('button', { name: /Push day/ }));

		await waitFor(() => expect(plannedPicks()).toEqual(['Bench Press', 'Dips']));
		expect(screen.getByText('2 left')).toBeInTheDocument();

		// Kept on the device with its plan, to be sent with the session.
		const sessionKeys = () => kvListKeys('u1:offline.today.session.');
		await waitFor(async () => expect(await sessionKeys()).toHaveLength(1));
		const record = await kvGet<OfflineSessionRecord>((await sessionKeys())[0]);
		expect(record?.session.id).toBeLessThan(0);
		expect(record?.session.plan?.name).toBe('Push day');
		expect(record?.session.plan?.exercises.map((e) => e.exercise_type)).toEqual([
			'Bench Press',
			'Dips'
		]);
		expect(record?.session.exercises).toEqual([]);
	}, 15_000);

	it('says so when this device holds no plan', async () => {
		render(TodayPage);
		const useTemplate = await screen.findByRole('button', { name: 'Use template' });
		await waitFor(() => expect(useTemplate).toBeEnabled());
		await fireEvent.click(useTemplate);

		expect(
			await screen.findByText(
				'No templates on this device yet. They load the next time Today opens with a connection.'
			)
		).toBeInTheDocument();
	}, 15_000);
});
