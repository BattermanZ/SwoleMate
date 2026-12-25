import type { PageLoad } from './$types';
import { getWorkoutTemplates } from '$lib/api';
import { logger } from '$lib/logger';
import type { WorkoutTemplate } from '$lib/types';

export const load: PageLoad = async ({ fetch }) => {
	try {
		const templates = await getWorkoutTemplates(fetch);
		return { templates, failed: false };
	} catch (error) {
		logger.error('template', 'Failed to load templates', { error });
		// An empty list would read as "you have no plan".
		return { templates: [] as WorkoutTemplate[], failed: true };
	}
};
