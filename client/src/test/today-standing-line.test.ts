import { describe, expect, it } from 'vitest';
import { standingLine } from '$lib/today/standing';
import type { ExerciseStanding, StandingMeasures, StandingSet } from '$lib/types';

const WEIGHT: StandingMeasures = { weight: true, reps: true, time: false };
const REPS: StandingMeasures = { weight: false, reps: true, time: false };
const HOLD: StandingMeasures = { weight: false, reps: false, time: true };

function set(over: Partial<StandingSet>): StandingSet {
	return {
		reps: 0,
		weight: 0,
		weight_left: null,
		weight_right: null,
		duration_seconds: null,
		per_side_weight: false,
		split_weight: false,
		...over
	};
}

function standing(over: Partial<ExerciseStanding>): ExerciseStanding {
	return {
		sessions: 0,
		compared: 0,
		streak: 0,
		tracked: null,
		best: null,
		previous: null,
		change: null,
		to_beat: null,
		...over
	};
}

/** The line as the box shows it: the strong part, then the rest. */
function text(found: ExerciseStanding | null | undefined): string | null {
	const line = standingLine(found);
	return line ? `${line.strong}${line.rest}` : null;
}

describe('the line of the "Last time" box', () => {
	const kinds = [
		{
			kind: 'with weight',
			tracked: WEIGHT,
			best: set({ weight: 30, reps: 12 }),
			previous: set({ weight: 27.5, reps: 12 }),
			shown: '30 kg × 12',
			before: '27,5 kg × 12'
		},
		{
			kind: 'with reps only',
			tracked: REPS,
			best: set({ reps: 14 }),
			previous: set({ reps: 12 }),
			shown: '14 reps',
			before: '12 reps'
		},
		{
			kind: 'for a hold',
			tracked: HOLD,
			best: set({ duration_seconds: 75 }),
			previous: set({ duration_seconds: 70 }),
			shown: '1:15',
			before: '1:10'
		}
	];

	describe.each(kinds)('$kind', ({ tracked, best, previous, shown, before }) => {
		it('counts the sessions in a row on the same best set', () => {
			const found = standing({ sessions: 6, compared: 6, streak: 5, tracked, best, previous });

			expect(text(found)).toBe(`5 sessions in a row at ${shown}`);
			expect(standingLine(found)?.first).toBe(false);
		});

		it('says a first session at a best set is up from the one before', () => {
			const found = standing({
				sessions: 4,
				compared: 4,
				streak: 1,
				tracked,
				best,
				previous,
				change: 'up'
			});

			expect(text(found)).toBe(`1st session at ${shown}, up from ${before}`);
			expect(standingLine(found)?.first).toBe(true);
		});

		it('says a first session at a best set is down from the one before', () => {
			const found = standing({
				sessions: 4,
				compared: 4,
				streak: 1,
				tracked,
				best: previous,
				previous: best,
				change: 'down'
			});

			expect(text(found)).toBe(`1st session at ${before}, down from ${shown}`);
		});

		it('says an exercise was done once', () => {
			const found = standing({ sessions: 1, compared: 1, streak: 1, tracked, best });

			expect(text(found)).toBe(`Done once so far, at ${shown}`);
		});
	});

	it('says an exercise is done for the first time', () => {
		expect(text(standing({}))).toBe('First time. Nothing to compare with yet.');
	});

	it('says nothing while the server has not answered', () => {
		expect(text(undefined)).toBeNull();
		expect(text(null)).toBeNull();
	});

	it('shows a weight per side, and left and right apart, the way they were logged', () => {
		const perSide = set({ weight: 12.5, reps: 10, per_side_weight: true });
		const apart = set({
			reps: 10,
			weight_left: 10,
			weight_right: 12.5,
			per_side_weight: true,
			split_weight: true
		});

		expect(
			text(standing({ sessions: 2, compared: 2, streak: 2, tracked: WEIGHT, best: perSide }))
		).toBe('2 sessions in a row at 12,5 kg/side × 10');
		expect(
			text(standing({ sessions: 2, compared: 2, streak: 2, tracked: WEIGHT, best: apart }))
		).toBe('2 sessions in a row at 10/12,5 kg × 10');
	});

	it('leaves out a weight of zero', () => {
		const found = standing({
			sessions: 3,
			compared: 3,
			streak: 3,
			tracked: WEIGHT,
			best: set({ reps: 15 })
		});

		expect(text(found)).toBe('3 sessions in a row at 15 reps');
	});

	it('shows weight, reps and time together in the order they are judged', () => {
		const all = { weight: true, reps: true, time: true };
		const found = standing({
			sessions: 2,
			compared: 2,
			streak: 2,
			tracked: all,
			best: set({ weight: 10, reps: 8, duration_seconds: 45 })
		});

		expect(text(found)).toBe('2 sessions in a row at 10 kg × 8, 0:45');
	});

	it('names no earlier best set when the earlier sessions tracked something else', () => {
		const found = standing({
			sessions: 5,
			compared: 1,
			streak: 1,
			tracked: WEIGHT,
			best: set({ weight: 5, reps: 10 })
		});

		expect(text(found)).toBe('1st session at 5 kg × 10');
	});
});
