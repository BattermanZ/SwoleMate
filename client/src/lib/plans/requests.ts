/** What every request about a plan checks before it leaves, and how a failure is worded. */

import { getActiveUserId } from '$lib/auth/scope';
import { isNetworkFailure } from '$lib/today/controller/utils';

export const ANOTHER_ACCOUNT = 'Another account is signed in on this browser.';

/**
 * Another account signed in from another tab of this browser: a request would
 * be answered for that account, not for the one this page is for.
 */
export function anotherAccountThan(accountId: number): boolean {
	const active = getActiveUserId();
	return active !== null && active !== String(accountId);
}

/** Why a request failed, in words for the person. */
export function whyOf(e: unknown): string {
	if (isNetworkFailure(e)) return 'There is no connection.';
	return e instanceof Error ? e.message : '';
}
