import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
	startWorkoutFromTemplate: vi.fn(async (...args: unknown[]) => ({ id: 77, sent: args.length }))
}));

vi.mock('$lib/api', () => apiMocks);

import { planStartFor, startPlanSession } from '$lib/today/planStart';

describe('asking the server to start from a plan', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('asks the server to start from the plan at the moment given', async () => {
		const startIso = '2026-06-19T17:30:00.000Z';

		await expect(startPlanSession(12, startIso)).resolves.toMatchObject({ id: 77 });

		expect(apiMocks.startWorkoutFromTemplate).toHaveBeenCalledWith(
			12,
			{
				date: startIso,
				start_time: startIso,
				timezone_offset_minutes: new Date(startIso).getTimezoneOffset()
			},
			fetch,
			undefined
		);
	});

	it('passes on the key of a start that may be sent again', async () => {
		await startPlanSession(12, '2026-06-19T17:30:00.000Z', 'w:-1700000000000');

		expect(apiMocks.startWorkoutFromTemplate.mock.calls[0][3]).toBe('w:-1700000000000');
	});
});

describe('the start to send for a tap on "Use"', () => {
	const tap = new Date('2026-06-19T17:30:00.000Z');
	const unanswered = planStartFor(12, null, tap);

	it('is a new start, at this moment, under a key of its own', () => {
		expect(unanswered).toEqual({
			planId: 12,
			startIso: '2026-06-19T17:30:00.000Z',
			key: expect.stringMatching(/^w:-\d+$/)
		});
		expect(planStartFor(12, null, tap).key).not.toBe(unanswered.key);
	});

	it('is the unanswered start again, moment and key, within two minutes', () => {
		const again = new Date('2026-06-19T17:31:59.000Z');

		expect(planStartFor(12, unanswered, again)).toBe(unanswered);
	});

	it('is a new start once two minutes have passed, so no session begins in the past', () => {
		const later = new Date('2026-06-19T17:32:00.000Z');

		const start = planStartFor(12, unanswered, later);

		expect(start.startIso).toBe('2026-06-19T17:32:00.000Z');
		expect(start.key).not.toBe(unanswered.key);
	});

	it('is a new start for another plan', () => {
		const start = planStartFor(13, unanswered, new Date('2026-06-19T17:30:30.000Z'));

		expect(start.planId).toBe(13);
		expect(start.key).not.toBe(unanswered.key);
	});
});
