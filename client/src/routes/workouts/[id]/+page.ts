import type { PageLoad } from './$types';
import { getWorkout, isApiError } from '$lib/api';
import { logger } from '$lib/logger';
import type { OpenSession } from '$lib/types';

export type SessionPageData = {
	/** The number in the address. */
	id: number;
	session: OpenSession | null;
	/** `unknown`: the account has no such session. `failed`: the server gave no answer. */
	state: 'found' | 'unknown' | 'failed';
	/** For `failed`: when, in milliseconds. */
	failedAt?: number;
};

export const load: PageLoad = async ({ fetch, params }): Promise<SessionPageData> => {
	const id = Number(params.id);
	if (!Number.isSafeInteger(id)) return { id, session: null, state: 'unknown' };
	try {
		const { workout, exercises } = await getWorkout(id, fetch);
		return { id, session: { ...workout, id, exercises }, state: 'found' };
	} catch (error) {
		if (isApiError(error) && error.status === 404) return { id, session: null, state: 'unknown' };
		logger.error('workout', 'Failed to load a session', { error });
		// Returned and never thrown, as on the page of an exercise.
		return { id, session: null, state: 'failed', failedAt: Date.now() };
	}
};
