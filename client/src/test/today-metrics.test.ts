import { describe, expect, it } from 'vitest';
import { calculateElapsedClock, calculateTotalSets } from '$lib/today/controller/metrics';
import type { UiSession } from '$lib/today/types';

const START = '2026-01-01T10:00:00.000Z';

function session(setCounts: number[]): UiSession {
	return {
		id: 1,
		startedAt: START,
		notes: '',
		exercises: setCounts.map((count, index) => ({
			id: index + 1,
			name: `Exercise ${index + 1}`,
			notes: '',
			startedAt: START,
			endedAt: START,
			status: 'active' as const,
			perSideWeight: false,
			splitWeight: false,
			settings: [],
			sets: Array.from({ length: count }, (_, set) => ({ id: set + 1, reps: 10, weight: 20 }))
		}))
	};
}

const after = (seconds: number) => new Date(START).getTime() + seconds * 1000;

describe("the strip's figures", () => {
	it('counts the sets of every exercise', () => {
		expect(calculateTotalSets(session([3, 0, 2]))).toBe(5);
		expect(calculateTotalSets(null)).toBe(0);
	});

	it('shows the time since the start in minutes and seconds', () => {
		expect(calculateElapsedClock(after(0), session([]))).toBe('0:00');
		expect(calculateElapsedClock(after(14 * 60), session([]))).toBe('14:00');
		expect(calculateElapsedClock(after(41 * 60 + 7), session([]))).toBe('41:07');
	});

	it('shows the hours from the first hour on', () => {
		expect(calculateElapsedClock(after(3600), session([]))).toBe('1:00:00');
		expect(calculateElapsedClock(after(65 * 60 + 9), session([]))).toBe('1:05:09');
	});

	it('never counts backwards when the start is ahead of this clock', () => {
		expect(calculateElapsedClock(after(-30), session([]))).toBe('0:00');
	});

	it('shows nothing without a session', () => {
		expect(calculateElapsedClock(after(60), null)).toBe('');
	});
});
