import type { PageLoad } from './$types';
import { loadPlans } from '$lib/plans/loadPlans';

export const load: PageLoad = ({ fetch }) => loadPlans(fetch);
