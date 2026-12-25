import { describe, expect, it } from 'vitest';
import { recordGroupIndex } from '$lib/today/records';
import { groupSets } from '$lib/today/setPills';

const plain = { perSideWeight: false, splitWeight: false };

describe('the record marker of the session now running', () => {
	it('follows the best-set rule where the one-rep estimate disagrees', () => {
		// The one-rep estimate is weight x 36 / (37 - reps).
		// Earlier best: 100 kg x 5, estimate 112,5. Today: 90 kg x 12, estimate
		// 129,6 and no record, then 102,5 kg x 1, estimate 102,5 and a record.
		const toBeat = { weight: 100, reps: 5, duration_seconds: null };

		expect(recordGroupIndex([{ reps: 12, weight: 90 }], toBeat, plain)).toBeNull();

		const sets = [
			{ reps: 12, weight: 90 },
			{ reps: 1, weight: 102.5 }
		];
		expect(recordGroupIndex(sets, toBeat, plain)).toBe(1);
	});

	it('takes more reps at the same weight as a record, and the same set as none', () => {
		const toBeat = { weight: 30, reps: 12, duration_seconds: null };

		expect(recordGroupIndex([{ reps: 12, weight: 30 }], toBeat, plain)).toBeNull();
		expect(recordGroupIndex([{ reps: 13, weight: 30 }], toBeat, plain)).toBe(0);
		expect(recordGroupIndex([{ reps: 20, weight: 27.5 }], toBeat, plain)).toBeNull();
	});

	it('marks the best of several sets that beat it', () => {
		const toBeat = { weight: 30, reps: 12, duration_seconds: null };
		const sets = [
			{ reps: 13, weight: 30 },
			{ reps: 8, weight: 32.5 },
			{ reps: 8, weight: 32.5 },
			{ reps: 6, weight: 32.5 }
		];

		const index = recordGroupIndex(sets, toBeat, plain);

		expect(index).toBe(1);
		expect(groupSets(sets, plain)[index ?? -1].count).toBe(2);
	});

	it('compares a weight per side, and left and right apart, as the weight moved in all', () => {
		const toBeat = { weight: 40, reps: 10, duration_seconds: null };

		expect(
			recordGroupIndex([{ reps: 10, weight: 21 }], toBeat, {
				perSideWeight: true,
				splitWeight: false
			})
		).toBe(0);
		expect(
			recordGroupIndex([{ reps: 10, weight: 0, weightLeft: 20, weightRight: 20 }], toBeat, {
				perSideWeight: true,
				splitWeight: true
			})
		).toBeNull();
	});

	it('judges reps only by reps, whatever stands in the weight', () => {
		const toBeat = { weight: null, reps: 14, duration_seconds: null };

		expect(recordGroupIndex([{ reps: 12, weight: 80 }], toBeat, plain)).toBeNull();
		expect(recordGroupIndex([{ reps: 15, weight: 0 }], toBeat, plain)).toBe(0);
	});

	it('judges a hold by its length', () => {
		const toBeat = { weight: null, reps: null, duration_seconds: 75 };

		expect(
			recordGroupIndex([{ reps: 0, weight: 0, durationSeconds: 75 }], toBeat, plain)
		).toBeNull();
		expect(recordGroupIndex([{ reps: 0, weight: 0, durationSeconds: 80 }], toBeat, plain)).toBe(0);
	});

	it('marks nothing without an earlier session, or before the server answered', () => {
		expect(recordGroupIndex([{ reps: 12, weight: 30 }], null, plain)).toBeNull();
		expect(recordGroupIndex([{ reps: 12, weight: 30 }], undefined, plain)).toBeNull();
	});
});
