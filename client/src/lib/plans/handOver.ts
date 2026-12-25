/**
 * Hands a draft made from something else (`madeFrom.ts`) to the editor. The
 * draft goes to the device and the editor finds it there, as it finds any
 * draft kept from before. Nothing is sent to the server.
 */

import type { PlanDraft } from './draft';
import { keepDraft } from './draftStore';

/** A draft the device could not take, on its way to the editor. */
let handed: { accountId: number; draft: PlanDraft } | null = null;

/**
 * Puts `draft` where the editor of a new plan finds it. When unsaved work on
 * another plan is kept, nothing happens and that work is the answer: the
 * person is asked first. `StartDraft.svelte` asks, and opens the editor.
 */
export function handOver(accountId: number, draft: PlanDraft): PlanDraft | null {
	const result = keepDraft(accountId, draft);
	if (!result.kept && result.why === 'another') return result.other;
	handed = result.kept ? null : { accountId, draft };
	return null;
}

/**
 * The way to the editor is over. A draft nobody took was left behind: the
 * person went to another page before the editor opened.
 */
export function forgetHandedDraft(draft: PlanDraft) {
	if (handed?.draft === draft) handed = null;
}

/** The draft the device could not take, for the editor that opens now. Given once. */
export function takeHandedDraft(accountId: number): PlanDraft | null {
	const waiting = handed;
	handed = null;
	return waiting?.accountId === accountId ? waiting.draft : null;
}
