import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import SessionExercise from '$lib/components/today/SessionExercise.svelte';
import type { UiExercise } from '$lib/today/types';

const press: UiExercise = {
	id: 10,
	name: 'Dumbbell Press',
	notes: '',
	startedAt: '2026-01-02T10:00:00.000Z',
	endedAt: '2026-01-02T10:00:00.000Z',
	sets: [{ id: 1, reps: 8, weight: 20, weightLeft: 20, weightRight: 20 }],
	settings: [],
	tracksReps: true,
	tracksTime: false,
	tracksWeight: true,
	perSideWeight: false,
	splitWeight: false,
	status: 'active'
};

describe('today weight inputs', () => {
	it.each([
		{ label: 'Weight', exercise: press },
		{ label: 'Per side', exercise: { ...press, perSideWeight: true } },
		{ label: 'Left', exercise: { ...press, perSideWeight: true, splitWeight: true } },
		{ label: 'Right', exercise: { ...press, perSideWeight: true, splitWeight: true } }
	])('move the $label stepper by a whole kilogram', async ({ label, exercise }) => {
		render(SessionExercise, { exercise });
		const value = () => screen.getByRole('button', { name: `Edit ${label}` }).textContent;
		const before = Number(value());

		await fireEvent.click(screen.getByRole('button', { name: `Increase ${label}` }));

		expect(Number(value())).toBe(before + 1);
	});
});
