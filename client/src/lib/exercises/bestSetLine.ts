import { clock, decimal } from '$lib/today/format';
import type { ExercisePageSession, SessionBest, StandingMeasures } from '$lib/types';

/** How many sessions the chart of an exercise goes back. */
export const CHART_SESSIONS = 12;

export type BestSetLine = {
	/** What the height of the line is. */
	measure: 'weight' | 'reps' | 'time';
	/** What stands beside each point, when the exercise also tracks that. */
	beside: 'reps' | 'time' | null;
	/** Oldest first. */
	points: Array<{ workoutId: number; startTime: string; value: number; beside: string }>;
	/** A weight per side is in the line, where it counts double. */
	bothSides: boolean;
	/** A value of the line as the axis writes it. */
	text: (value: number) => string;
};

/**
 * To the gram, as the server compares weights: 1,1 and 2,2 kg add up to
 * 3.3000000000000003 in the computer.
 */
const inGrams = (kg: number) => Math.round(kg * 1000) / 1000;

/**
 * The best set of each of the last sessions as a line, from the sessions of an
 * exercise, newest first. The server chose each best set; the line follows the
 * first measure it was judged by. An exercise that tracks weight, with none in
 * these sessions, is drawn by its reps or its time.
 */
export function bestSetLine(
	history: ExercisePageSession[],
	tracked: StandingMeasures
): BestSetLine {
	const bests = history
		.filter((session): session is ExercisePageSession & { best: SessionBest } => !!session.best)
		.slice(0, CHART_SESSIONS)
		.reverse();
	const weighted = tracked.weight && bests.some((session) => session.best.total_weight > 0);
	const measure = weighted ? 'weight' : tracked.reps ? 'reps' : 'time';
	const beside =
		measure === 'weight' && tracked.reps
			? 'reps'
			: measure !== 'time' && tracked.time
				? 'time'
				: null;

	return {
		measure,
		beside,
		points: bests.map(({ workout_id, start_time, best }) => ({
			workoutId: workout_id,
			startTime: start_time,
			value:
				measure === 'weight'
					? inGrams(best.total_weight)
					: measure === 'reps'
						? best.reps
						: (best.duration_seconds ?? 0),
			beside:
				beside === 'reps'
					? `×${best.reps}`
					: beside === 'time'
						? clock(best.duration_seconds ?? 0)
						: ''
		})),
		bothSides: measure === 'weight' && bests.some((session) => session.best.per_side_weight),
		text: (value) =>
			measure === 'weight'
				? `${decimal(value)} kg`
				: measure === 'reps'
					? String(value)
					: clock(value)
	};
}
