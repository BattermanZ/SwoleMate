/**
 * The drafts that start from something already there: a copy of a plan, a
 * merge of several, a plan from a session. Each is a plan not saved yet that
 * holds copies of what it was made from, so a later change to a source never
 * reaches it. `startDraft.ts` puts one on the device and opens the editor.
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

export function copyOfPlan(plan: PlanContent): PlanDraft {
	return made('copy', {
		name: `${plan.name} (copy)`,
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
