import { getWorkoutTemplate, getWorkoutTemplates } from '$lib/api';
import { hasActiveUserScope, scopedKey } from '$lib/auth/scope';
import { kvGet, kvSet } from '$lib/offline/storage';
import type { WorkoutTemplate, WorkoutTemplateDetail } from '$lib/types';

/**
 * The plans this device holds: a copy of every plan of the signed-in account,
 * exercises included, taken whenever Today has a connection. A session can be
 * started from one of them with no connection. The copy is read-only: plans
 * are written on the server.
 */

const BASE_KEY = 'offline.today.plans';

function storageKey(): string {
	return scopedKey(BASE_KEY);
}

export async function heldPlans(): Promise<WorkoutTemplateDetail[]> {
	try {
		return (await kvGet<WorkoutTemplateDetail[]>(storageKey())) ?? [];
	} catch {
		return [];
	}
}

export async function heldPlan(id: number): Promise<WorkoutTemplateDetail | null> {
	return (await heldPlans()).find((plan) => plan.template.id === id) ?? null;
}

/**
 * Brings the copy level with the server's list: a plan that is new or was
 * saved since is fetched, one that is unchanged is kept, one that is gone is
 * dropped. A plan that could not be fetched keeps the copy the device had.
 *
 * The plans are an account's. When another account, or none, is signed in by
 * the time they have loaded, nothing is written: the copy would land with the
 * wrong account, or where no sign-out removes it.
 */
export async function holdPlans(list: WorkoutTemplate[]): Promise<void> {
	const key = storageKey();
	const held = new Map((await heldPlans()).map((plan) => [plan.template.id, plan]));
	const next = await Promise.all(
		list.map(async (listed) => {
			const copy = held.get(listed.id);
			if (copy && copy.template.updated_at === listed.updated_at) return copy;
			try {
				return await getWorkoutTemplate(listed.id);
			} catch {
				return copy ?? null;
			}
		})
	);
	if (!hasActiveUserScope() || storageKey() !== key) return;
	await kvSet(
		key,
		next.filter((plan): plan is WorkoutTemplateDetail => plan !== null)
	);
}

/** Takes a fresh copy when the server answers. Without it the device keeps what it holds. */
export async function refreshHeldPlans(): Promise<void> {
	try {
		await holdPlans(await getWorkoutTemplates());
	} catch {
		// no connection, or no room on the device: the copy stays as it is
	}
}
