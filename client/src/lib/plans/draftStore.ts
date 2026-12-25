/**
 * The draft of a plan, kept on the device.
 *
 * One draft per signed-in person per browser, under the account's id and
 * never its name. It does not expire, and signing out leaves it. Unsaved work
 * goes only by a save or an explicit discard. A draft that holds none is
 * removed or replaced without a word: a saved plan put back as it was, a new
 * plan still empty. This file is the only code that reads or writes it.
 *
 * It lives in `localStorage`, not in the app's IndexedDB store: a write is
 * done before the page can be closed, and every other tab of the browser
 * hears of it.
 */

import { holdsWork, type PlanDraft } from './draft';

function keyOf(accountId: number): string {
	return `swolemate:u${accountId}:plans.draft`;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** The draft a stored text holds, or none when it is not one. */
function parse(text: string | null): PlanDraft | null {
	if (!text) return null;
	try {
		const value: unknown = JSON.parse(text);
		if (!isObject(value)) return null;
		if (typeof value.draftId !== 'string' || typeof value.name !== 'string') return null;
		if (!Array.isArray(value.exercises) || typeof value.changedAt !== 'string') return null;
		if (value.saved !== null) {
			if (!isObject(value.saved) || typeof value.saved.id !== 'number') return null;
			if (typeof value.saved.version !== 'number' || !isObject(value.saved.content)) return null;
		}
		return value as PlanDraft;
	} catch {
		return null;
	}
}

export function readDraft(accountId: number): PlanDraft | null {
	try {
		return parse(localStorage.getItem(keyOf(accountId)));
	} catch {
		return null;
	}
}

export type Kept =
	| { kept: true }
	/** Unsaved work this tab did not load is there: another tab's draft. Nothing was written. */
	| { kept: false; why: 'another'; other: PlanDraft }
	/** The device refused the write: no room, or storage switched off. */
	| { kept: false; why: 'storage' };

/**
 * Keeps the draft. It never replaces another draft that holds unsaved work,
 * unless `over` names that draft: the person said to discard it.
 */
export function keepDraft(accountId: number, draft: PlanDraft, opts: { over?: string } = {}): Kept {
	const stored = readDraft(accountId);
	if (
		stored &&
		stored.draftId !== draft.draftId &&
		stored.draftId !== opts.over &&
		holdsWork(stored)
	) {
		return { kept: false, why: 'another', other: stored };
	}
	try {
		localStorage.setItem(keyOf(accountId), JSON.stringify(draft));
		return { kept: true };
	} catch {
		return { kept: false, why: 'storage' };
	}
}

/**
 * Removes the draft: after a save, or on the person's word. Only the draft
 * named goes, so a tab cannot remove one it does not hold.
 */
export function dropDraft(accountId: number, draftId: string): void {
	try {
		if (readDraft(accountId)?.draftId !== draftId) return;
		localStorage.removeItem(keyOf(accountId));
	} catch {
		// nothing stored, nothing to remove
	}
}

/**
 * Calls `heard` when another tab wrote or removed this account's draft, with
 * the draft as the device holds it now. Not with what the event carries: a
 * tab that was asleep hears every change at once, each with the value of its
 * own moment, and only the last one is still true. A tab's own writes are not
 * reported to it. Returns the way to stop.
 */
export function watchDraft(
	accountId: number,
	heard: (draft: PlanDraft | null) => void
): () => void {
	const key = keyOf(accountId);
	const listener = (event: StorageEvent) => {
		// A `null` key is the whole storage cleared.
		if (event.key === key || event.key === null) heard(readDraft(accountId));
	};
	window.addEventListener('storage', listener);
	return () => window.removeEventListener('storage', listener);
}
