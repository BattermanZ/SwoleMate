import type { PageLoad } from './$types';
import { getExerciseList, getWorkouts } from '$lib/api';
import { logger } from '$lib/logger';
import type { ExerciseList, Workout } from '$lib/types';

export type ProgressPageData = {
	/** What there is to show, and null when the server gave no answer. */
	progress: { sessions: Workout[]; list: ExerciseList } | null;
	/** When the answer, or the failure, came: in milliseconds. */
	answeredAt: number;
};

export const load: PageLoad = async ({ fetch }): Promise<ProgressPageData> => {
	try {
		const [sessions, list] = await Promise.all([getWorkouts(fetch), getExerciseList(fetch)]);
		return { progress: { sessions, list }, answeredAt: Date.now() };
	} catch (error) {
		logger.error('progress', 'Failed to load Progress', { error });
		// Returned and never thrown, as on the page of an exercise.
		return { progress: null, answeredAt: Date.now() };
	}
};

// Loaded in the browser alone, where the person is signed in, as the page of an
// exercise is.
export const prerender = false;
export const ssr = false;
