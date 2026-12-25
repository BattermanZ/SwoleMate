import { groupSets, setTotalWeight, type GroupSetsOptions, type SetLike } from './setPills';
import type { ExerciseStanding } from '$lib/types';

/**
 * Which set of the session now running is a record.
 *
 * The server decides what a record has to beat (`to_beat`): the best set of
 * every earlier session, under the rule of `server/src/best_set.rs`, as the
 * numbers to compare in the order of that rule. A set beats it when its own
 * numbers, read in the same order, stand higher. The comparison is made here
 * so that a set logged with no connection is marked too.
 */
type ToBeat = NonNullable<ExerciseStanding['to_beat']>;

/** The numbers of a set that `toBeat` names, in its order. Weight in kilos: `above` compares it in grams. */
function marks(set: SetLike, toBeat: ToBeat, opts: GroupSetsOptions): number[] {
	const all: Array<[number | null, number]> = [
		[toBeat.weight, setTotalWeight(set, opts.perSideWeight ?? false, opts.splitWeight ?? false)],
		[toBeat.reps, set.reps],
		[toBeat.duration_seconds, set.durationSeconds ?? 0]
	];
	return all.filter(([named]) => named !== null).map(([, own]) => own);
}

function toBeatMarks(toBeat: ToBeat): number[] {
	return [toBeat.weight, toBeat.reps, toBeat.duration_seconds].filter(
		(value): value is number => value !== null
	);
}

const grams = (kg: number) => Math.round(kg * 1000);

/** Whether `a` stands above `b`, the first number deciding first. */
function above(a: number[], b: number[], weightFirst: boolean): boolean {
	for (let i = 0; i < a.length; i++) {
		const [x, y] = weightFirst && i === 0 ? [grams(a[i]), grams(b[i])] : [a[i], b[i]];
		if (x !== y) return x > y;
	}
	return false;
}

/**
 * The pill that holds the record of this session: its best set, when that set
 * beats `toBeat`. Null when no set does, when the exercise has no earlier
 * session to beat, and before the server has answered.
 */
export function recordGroupIndex(
	sets: SetLike[],
	toBeat: ExerciseStanding['to_beat'] | undefined,
	opts: GroupSetsOptions = {}
): number | null {
	if (!toBeat) return null;
	const weightFirst = toBeat.weight !== null;

	let bestIndex: number | null = null;
	let best = toBeatMarks(toBeat);
	for (const [index, set] of sets.entries()) {
		const own = marks(set, toBeat, opts);
		if (!above(own, best, weightFirst)) continue;
		best = own;
		bestIndex = index;
	}
	if (bestIndex === null) return null;

	const record = bestIndex;
	const groupIndex = groupSets(sets, opts).findIndex((group) =>
		group.sourceIndexes.includes(record)
	);
	return groupIndex >= 0 ? groupIndex : null;
}
