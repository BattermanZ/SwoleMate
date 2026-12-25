import type { PageLoad } from './$types';
import { getExercisePage, isApiError } from '$lib/api';
import { sameExercise } from '$lib/exercises/names';
import { logger } from '$lib/logger';
import { listOfflineSessions } from '$lib/offline/todaySessions';
import type { ExercisePage } from '$lib/types';

export type ExercisePageData = {
	/** The name in the address. */
	asked: string;
	exercise: ExercisePage | null;
	/**
	 * `unknown`: the account has no exercise of that name. `on-device`: only a
	 * session the server has not got yet holds it. `failed`: the server gave no
	 * answer.
	 */
	state: 'found' | 'unknown' | 'on-device' | 'failed';
	/** For `failed`: when, in milliseconds. */
	failedAt?: number;
	/** For `on-device`: how the exercise is spelled there. */
	name?: string;
};

export const load: PageLoad = async ({ fetch, url }): Promise<ExercisePageData> => {
	const asked = url.searchParams.get('name') ?? '';
	if (!asked.trim()) return { asked, exercise: null, state: 'unknown' };
	try {
		return { asked, exercise: await getExercisePage(asked, fetch), state: 'found' };
	} catch (error) {
		if (isApiError(error) && error.status === 404) {
			const name = await nameOnDevice(asked);
			return { asked, exercise: null, state: name === undefined ? 'unknown' : 'on-device', name };
		}
		logger.error('exercise', 'Failed to load the page of an exercise', { error });
		// Returned and never thrown. SvelteKit answers a thrown failure by asking
		// which version of the app is out, and loads the whole app again when it
		// is another one. Workers up to 3.3.0 can hold an old answer to that, and
		// then the page would load again without end.
		return { asked, exercise: null, state: 'failed', failedAt: Date.now() };
	}
};

/** The exercise in a session on the device that is still to be sent, whole or in part. */
async function nameOnDevice(asked: string): Promise<string | undefined> {
	try {
		const sessions = await listOfflineSessions();
		return sessions
			.filter((record) => !record.cancel_workout)
			.flatMap((record) => record.session.exercises)
			.find((exercise) => sameExercise(exercise.name, asked))?.name;
	} catch (error) {
		logger.warn('exercise', 'Could not read the sessions on the device', { error });
		return undefined;
	}
}

// The exercise is named in the address: nothing to build ahead. The built app
// loads every such page in the browser, where the person is signed in. Without
// the second line the preview and the development server would load it
// themselves, signed out, and show a failure.
export const prerender = false;
export const ssr = false;
