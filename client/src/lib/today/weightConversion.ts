import type { UiExercise, UiSet } from './types';
type WeightMode = Pick<UiExercise, 'perSideWeight' | 'splitWeight'>;
type Weights = Required<Pick<UiSet, 'weight' | 'weightLeft' | 'weightRight'>>;
/** The same load, as another mode reads it. Logged sets are converted by the same rule. */
export function convert(weights: Weights, from: WeightMode, to: WeightMode): Weights {
	const each = from.perSideWeight ? weights.weight : weights.weight / 2;
	const left = from.splitWeight ? weights.weightLeft : each;
	const right = from.splitWeight ? weights.weightRight : each;
	const total = left + right;
	return {
		weight: to.perSideWeight ? total / 2 : total,
		weightLeft: left,
		weightRight: right
	};
}

export function inMode<T extends Omit<UiSet, 'id'>>(
	set: T,
	from: WeightMode | undefined,
	to: WeightMode | undefined
) {
	if (
		!from ||
		!to ||
		(from.perSideWeight === to.perSideWeight && from.splitWeight === to.splitWeight)
	)
		return set;
	const { weight, weightLeft, weightRight } = convert(
		{
			weight: set.weight,
			weightLeft: set.weightLeft ?? set.weight,
			weightRight: set.weightRight ?? set.weight
		},
		from,
		to
	);
	return {
		...set,
		weight,
		weightLeft: to.splitWeight ? weightLeft : undefined,
		weightRight: to.splitWeight ? weightRight : undefined
	};
}
