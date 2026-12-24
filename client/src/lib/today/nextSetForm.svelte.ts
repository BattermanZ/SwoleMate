import type { SetLike } from './setPills';
import type { UiExercise } from './types';

type Fields = {
	reps: number;
	weight: number;
	weightLeft: number;
	weightRight: number;
	minutes: number;
	seconds: number;
};

type Weights = Pick<Fields, 'weight' | 'weightLeft' | 'weightRight'>;

/** How the weights read: one total, one per side, or left and right apart. */
type WeightMode = Pick<UiExercise, 'perSideWeight' | 'splitWeight'>;

type LastTimeSets = WeightMode & { sets: SetLike[] };

const DEFAULT_REPS = 12;
const DEFAULT_SECONDS = 60;

const modeOf = ({ perSideWeight, splitWeight }: WeightMode): WeightMode => ({
	perSideWeight,
	splitWeight
});

function clockOf(total: number) {
	const whole = Math.max(0, Math.round(total));
	return { minutes: Math.floor(whole / 60), seconds: whole % 60 };
}

/** The same load, as another mode reads it. Logged sets are converted by the same rule. */
function convert(weights: Weights, from: WeightMode, to: WeightMode): Weights {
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

function fieldsOf(set: SetLike, from: WeightMode, to: WeightMode): Fields {
	const weights = {
		weight: set.weight,
		weightLeft: set.weightLeft ?? set.weight,
		weightRight: set.weightRight ?? set.weight
	};
	return {
		reps: set.reps,
		...convert(weights, from, to),
		...clockOf(set.durationSeconds ?? DEFAULT_SECONDS)
	};
}

const same = (a: Fields, b: Fields) =>
	(Object.keys(a) as (keyof Fields)[]).every((key) => a[key] === b[key]);

/**
 * The fields under an exercise: the values of the next set, or, while a logged
 * set is being edited, those of that set.
 *
 * The next set starts from the set logged last in this session. Before the
 * first set it starts from the first set of last time, and from the defaults
 * when there is no last time.
 */
export class NextSetForm {
	#next: Fields = $state({
		reps: DEFAULT_REPS,
		weight: 0,
		weightLeft: 0,
		weightRight: 0,
		...clockOf(DEFAULT_SECONDS)
	});
	#edit: { setId: number; fields: Fields } | null = $state(null);

	/** What the next set was last filled with. Different fields are the person's. */
	#offered: Fields;
	#hasLoggedSet: boolean;
	#mode: WeightMode;

	constructor(exercise: UiExercise) {
		this.#mode = modeOf(exercise);
		const latest = exercise.sets.at(-1);
		if (latest) this.#next = this.#startingFrom(latest, this.#mode, exercise);
		this.#hasLoggedSet = latest !== undefined;
		this.#offered = { ...this.#next };
	}

	get fields(): Fields {
		return this.#edit?.fields ?? this.#next;
	}

	get editingSetId(): number | null {
		return this.#edit?.setId ?? null;
	}

	get durationSeconds(): number {
		return this.fields.minutes * 60 + this.fields.seconds;
	}

	set durationSeconds(total: number) {
		Object.assign(this.fields, clockOf(total));
	}

	/** Lend the fields to a logged set. The next set keeps its own values. */
	startEdit(set: SetLike & { id: number }) {
		this.#edit = { setId: set.id, fields: fieldsOf(set, this.#mode, this.#mode) };
	}

	endEdit() {
		this.#edit = null;
	}

	/** The next set is on its way to the server: last time has had its turn. */
	logged() {
		this.#hasLoggedSet = true;
	}

	/** Call this whenever the exercise or its last time changes. */
	follow(exercise: UiExercise, lastTime: LastTimeSets | undefined) {
		this.#followWeightMode(exercise);
		if (exercise.sets.length > 0) this.#hasLoggedSet = true;
		const first = lastTime?.sets[0];
		if (first && !this.#hasLoggedSet) {
			this.#offer(this.#startingFrom(first, modeOf(lastTime), exercise));
		}
	}

	/** An exercise that is only timed stores 0 reps, which says nothing about the next set. */
	#startingFrom(set: SetLike, from: WeightMode, exercise: UiExercise): Fields {
		const fields = fieldsOf(set, from, this.#mode);
		const countsRepsInHolds = exercise.tracksReps && exercise.tracksTime;
		if (!fields.reps && !countsRepsInHolds) fields.reps = DEFAULT_REPS;
		return fields;
	}

	#followWeightMode(exercise: UiExercise) {
		const from = this.#mode;
		const to = modeOf(exercise);
		if (from.perSideWeight === to.perSideWeight && from.splitWeight === to.splitWeight) return;
		this.#mode = to;
		// No longer tracking weight ends the mode too, and converts no logged set.
		if (exercise.tracksWeight === false) return;
		for (const fields of [this.#next, this.#offered, this.#edit?.fields]) {
			if (fields) Object.assign(fields, convert(fields, from, to));
		}
	}

	/** Last time can arrive, or be replaced by a newer one, after the person has typed. */
	#offer(fields: Fields) {
		if (same(fields, this.#offered)) return;
		const untouched = same(this.#next, this.#offered);
		this.#offered = fields;
		if (untouched) this.#next = { ...fields };
	}
}
