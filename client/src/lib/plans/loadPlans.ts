import { getWorkoutTemplates } from '$lib/api';
import { logger } from '$lib/logger';
import type { WorkoutTemplate } from '$lib/types';

/** The plans of the account, for the pages that list them. */
export type ListedPlans = { templates: WorkoutTemplate[]; failed: boolean };

export async function loadPlans(fetcher: typeof fetch): Promise<ListedPlans> {
	try {
		return { templates: await getWorkoutTemplates(fetcher), failed: false };
	} catch (error) {
		logger.error('template', 'Failed to load templates', { error });
		// An empty list would read as "you have no plan".
		return { templates: [], failed: true };
	}
}
