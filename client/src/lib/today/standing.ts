import { clock, decimal, repsText } from './format';
import { encodeTrackingFields, type TrackingFields } from './tracking';
import { nameKey } from '$lib/exercises/names';
import type { ExerciseStanding, StandingMeasures, StandingSet } from '$lib/types';

/**
 * The line of the "Last time" box: how long the person has been at this best
 * set. The server counts (`ExerciseStanding`); this only words the count.
 */
export type StandingLine = {
	/** The part in bold. */
	strong: string;
	rest: string;
	/** A first session, or nothing to compare with: the quiet look. */
	first: boolean;
};

/** Where the standing of an exercise is kept: per session, name and tracking. */
export function standingKey(
	sessionId: number,
	exercise: { name: string; tracksReps?: boolean; tracksTime?: boolean; tracksWeight?: boolean }
): string {
	return `${sessionId}|${nameKey(exercise.name)}|${tracksOf(exercise)}`;
}

/** What an exercise tracks now, as its tracking setting reads. */
export function tracksOf(exercise: {
	tracksReps?: boolean;
	tracksTime?: boolean;
	tracksWeight?: boolean;
}): string {
	const fields: TrackingFields = {
		reps: exercise.tracksReps ?? true,
		time: exercise.tracksTime ?? false,
		weight: exercise.tracksWeight ?? true
	};
	return encodeTrackingFields(fields);
}

function weightText(set: StandingSet): string | null {
	if (!set.per_side_weight) return set.weight > 0 ? `${decimal(set.weight)} kg` : null;
	if (!set.split_weight) return set.weight > 0 ? `${decimal(set.weight)} kg/side` : null;
	const left = set.weight_left ?? set.weight;
	const right = set.weight_right ?? set.weight;
	if (left + right <= 0) return null;
	return left === right ? `${decimal(left)} kg/side` : `${decimal(left)}/${decimal(right)} kg`;
}

/** A best set, by the measures it was judged by, the way it was logged. */
export function standingSetText(set: StandingSet, tracked: StandingMeasures): string {
	const weight = tracked.weight ? weightText(set) : null;
	const time = tracked.time ? clock(set.duration_seconds ?? 0) : null;
	const parts: string[] = [];
	if (weight && tracked.reps) parts.push(`${weight} × ${set.reps}`);
	else if (weight) parts.push(weight);
	else if (tracked.reps) parts.push(repsText(set.reps));
	if (time) parts.push(time);
	return parts.join(', ');
}

export function standingLine(standing: ExerciseStanding | null | undefined): StandingLine | null {
	if (!standing) return null;
	const { best, tracked } = standing;
	if (standing.sessions === 0 || !best || !tracked) {
		return { strong: 'First time.', rest: ' Nothing to compare with yet.', first: true };
	}

	const at = standingSetText(best, tracked);
	if (standing.streak >= 2) {
		return { strong: `${standing.streak} sessions in a row`, rest: ` at ${at}`, first: false };
	}
	if (standing.previous && standing.change) {
		const before = standingSetText(standing.previous, tracked);
		return {
			strong: '1st session',
			rest: ` at ${at}, ${standing.change} from ${before}`,
			first: true
		};
	}
	if (standing.sessions === 1) {
		return { strong: 'Done once', rest: ` so far, at ${at}`, first: true };
	}
	// Earlier sessions exist, and none tracked what the latest one tracked.
	return { strong: '1st session', rest: ` at ${at}`, first: true };
}
