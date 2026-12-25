import type { LayoutLoad } from './$types';
import { getWorkouts } from '$lib/api';
import { logger } from '$lib/logger';
import type { Workout } from '$lib/types';

export type HistoryData = {
	/** Every session, and null when the server gave no answer. */
	sessions: Workout[] | null;
	/** When the answer, or the failure, came: in milliseconds. */
	answeredAt: number;
};

export const load: LayoutLoad = async ({ fetch, params }): Promise<HistoryData> => {
	// Read so that opening or leaving a session asks for the list again: another
	// device may have logged something since.
	void params.id;
	try {
		return { sessions: await getWorkouts(fetch), answeredAt: Date.now() };
	} catch (error) {
		logger.error('workout', 'Failed to load the sessions', { error });
		// Returned and never thrown, as on the page of an exercise.
		return { sessions: null, answeredAt: Date.now() };
	}
};

// Loaded in the browser alone, where the person is signed in, as the page of an
// exercise is.
export const prerender = false;
export const ssr = false;
