import { getWorkoutTemplates, startWorkoutFromTemplate } from '$lib/api';
import { heldPlans, holdPlans } from '$lib/offline/plans';
import type { OfflineSessionRecord } from '$lib/offline/todaySessions';
import type { SessionPlan, Workout, WorkoutTemplate } from '$lib/types';
import { isNetworkFailure, makeLocalNumericId } from './controller/utils';

/**
 * Starting a session from a plan: what Today's picker and the Plans page share.
 */

/**
 * Asks the server to start a session from a plan. Today's picker and the Plans
 * page both start here, so a session started either way is the same: the
 * server takes its copy of the plan and creates no exercise.
 */
export async function startPlanSession(
	planId: number,
	startIso: string,
	idempotencyKey?: string
): Promise<{ id: number }> {
	return startWorkoutFromTemplate(
		planId,
		{
			date: startIso,
			start_time: startIso,
			timezone_offset_minutes: new Date(startIso).getTimezoneOffset()
		},
		fetch,
		idempotencyKey
	);
}

/** One start from a plan: its moment, and the key that makes it the same start when sent again. */
export type PlanStart = { planId: number; startIso: string; key: string };

/** How long a start whose answer never came is still sent again as it was. */
const SAME_START_MS = 2 * 60_000;

/**
 * The start to send for a tap on "Use". A start of the same plan whose answer
 * never came is sent again as it was, moment and key, for two minutes: if the
 * server made the session the first time, this gives that session back in
 * place of a refusal for a session the person cannot see. After that, or for
 * another plan, it is a new start.
 */
export function planStartFor(
	planId: number,
	unanswered: PlanStart | null,
	now: Date = new Date()
): PlanStart {
	if (
		unanswered &&
		unanswered.planId === planId &&
		now.getTime() - Date.parse(unanswered.startIso) < SAME_START_MS
	) {
		return unanswered;
	}
	return { planId, startIso: now.toISOString(), key: `w:${makeLocalNumericId()}` };
}

/**
 * Whether the server's running session is the one this device started itself
 * because the answer of the start never came. The device then began the same
 * session on its own, at the very moment it had sent, so the two are told
 * apart from any other pair by that moment: a session of this device that the
 * server does not know yet, started from a plan at the same instant.
 */
export function serverMadeThisSession(
	record: OfflineSessionRecord,
	server: { workout: Pick<Workout, 'start_time'>; plan?: SessionPlan }
): boolean {
	if (record.session.id > 0 || record.server_workout_id) return false;
	if (!record.session.plan || !server.plan) return false;
	return Date.parse(record.session.startedAt) === Date.parse(server.workout.start_time);
}

/**
 * The plans to start a session from: the server's list while it answers, and
 * the ones this device holds when there is no connection.
 */
export async function plansToPickFrom(): Promise<{
	plans: WorkoutTemplate[];
	fromDevice: boolean;
}> {
	try {
		const plans = await getWorkoutTemplates();
		void holdPlans(plans).catch(() => undefined);
		return { plans, fromDevice: false };
	} catch (e) {
		if (!isNetworkFailure(e)) throw e;
		return { plans: (await heldPlans()).map((plan) => plan.template), fromDevice: true };
	}
}
