import { afterEach, describe, expect, it, vi } from 'vitest';
import { isWithinRange, resolveDateRange } from '$lib/history/dateRange';
import { startOfLastDays } from '$lib/sessions/facts';

describe('history date range', () => {
	it('treats end date as inclusive (endExclusive next day)', () => {
		const range = resolveDateRange('custom', '2026-01-01', '2026-01-01', Date.UTC(2026, 0, 10));
		const start = new Date(2026, 0, 1, 0, 0, 0, 0).toISOString();
		const end = new Date(2026, 0, 1, 23, 59, 59, 999).toISOString();
		const next = new Date(2026, 0, 2, 0, 0, 0, 0).toISOString();
		expect(isWithinRange(start, range)).toBe(true);
		expect(isWithinRange(end, range)).toBe(true);
		expect(isWithinRange(next, range)).toBe(false);
	});

	it('accepts open-ended custom ranges', () => {
		const onlyFrom = resolveDateRange('custom', '2026-01-05', '', Date.UTC(2026, 0, 10));
		const beforeFrom = new Date(2026, 0, 4, 23, 59, 59, 999).toISOString();
		const fromStart = new Date(2026, 0, 5, 0, 0, 0, 0).toISOString();
		expect(isWithinRange(beforeFrom, onlyFrom)).toBe(false);
		expect(isWithinRange(fromStart, onlyFrom)).toBe(true);

		const onlyTo = resolveDateRange('custom', '', '2026-01-05', Date.UTC(2026, 0, 10));
		const toEnd = new Date(2026, 0, 5, 23, 59, 59, 999).toISOString();
		const afterTo = new Date(2026, 0, 6, 0, 0, 0, 0).toISOString();
		expect(isWithinRange(toEnd, onlyTo)).toBe(true);
		expect(isWithinRange(afterTo, onlyTo)).toBe(false);
	});

	it('starts the last 30 days where the figure beside it starts them', () => {
		const now = new Date(2026, 5, 10, 12).getTime();
		const start = resolveDateRange('30d', '', '', now).startInclusiveMs;
		expect(start).toBe(startOfLastDays(30, now));
		expect(start).toBe(new Date(2026, 4, 12).getTime());
	});

	describe('where the clock changes', () => {
		afterEach(() => vi.unstubAllEnvs());

		it('ends a custom range with the last hour of a day of 25 hours', () => {
			vi.stubEnv('TZ', 'Europe/Amsterdam');
			// The clock went back that night: the day began at UTC+2 and ended at UTC+1.
			expect(new Date(2026, 9, 26).getTime() - new Date(2026, 9, 25).getTime()).toBe(
				25 * 3_600_000
			);
			const range = resolveDateRange('custom', '2026-10-25', '2026-10-25');
			expect(isWithinRange(new Date(2026, 9, 25, 23, 30).toISOString(), range)).toBe(true);
			expect(isWithinRange(new Date(2026, 9, 26).toISOString(), range)).toBe(false);
		});
	});
});
