/**
 * The drafts that start from something already there: a copy of a plan, a
 * merge of several, a plan from a session. Each is a plan not saved yet that
 * holds copies of what it was made from, so a later change to a source never
 * reaches it. `handOver.ts` puts one on the device for the editor.
 */

import { dayAndYearLabel } from '$lib/today/format';
import type { OpenSession } from '$lib/types';
import {
	copyOfLine,
	exerciseFrom,
	newDraft,
	type DraftSource,
	type PlanContent,
	type PlanDraft
} from './draft';

function made(from: DraftSource, content: PlanContent): PlanDraft {
	return { ...newDraft(), ...content, from };
}

/** How many characters the server lets the name of a plan have. */
const LONGEST_NAME = 120;

/**
 * The plan's name and " (copy)". A name with no room left for it is cut to the
 * characters that fit, so that nobody is asked to shorten a name they did not
 * type. Characters are counted as the server counts them, by code point.
 */
function copyName(name: string): string {
	const ending = ' (copy)';
	const room = LONGEST_NAME - ending.length;
	const characters = Array.from(name);
	if (characters.length <= room) return name + ending;
	return characters.slice(0, room).join('').trimEnd() + ending;
}

export function copyOfPlan(plan: PlanContent): PlanDraft {
	return made('copy', {
		name: copyName(plan.name),
		exercises: plan.exercises.map(copyOfLine)
	});
}

/** The exercises of the plans, one plan after the other. One that two plans hold stays twice. */
export function mergeOfPlans(plans: PlanContent[]): PlanDraft {
	return made('merge', {
		name: plans.map((plan) => plan.name).join(' + '),
		exercises: plans.flatMap((plan) => plan.exercises.map(copyOfLine))
	});
}

/** What was done in a session, without its sets: a plan prescribes none. */
export function planOfSession(session: OpenSession): PlanDraft {
	return made('session', {
		name: `${dayAndYearLabel(new Date(session.start_time))} session`,
		exercises: session.exercises.map(({ exercise }) => exerciseFrom(exercise))
	});
}
