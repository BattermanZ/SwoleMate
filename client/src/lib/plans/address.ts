import type { PlanDraft } from './draft';

/** The list of plans. */
export const PLANS = '/templates';

/** Where plans are picked for a merge. */
export const MERGE_PLANS = `${PLANS}/merge`;

/** Where the editor of a plan lives: a saved plan by its id, a plan not saved yet at `new`. */
export function planAddress(planId: number | null): string {
	return planId === null ? `${PLANS}/new` : `${PLANS}/${planId}`;
}

/** The editor a draft belongs in. */
export function draftAddress(draft: PlanDraft): string {
	return planAddress(draft.saved?.id ?? null);
}
