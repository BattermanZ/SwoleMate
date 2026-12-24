import type { SessionPlan, WorkoutTemplateDetail } from '$lib/types';
import type { PlannedTemplateExercise, UiExercise } from './types';
import {
	decodeTrackingFields,
	isTrackingFieldsSetting,
	TRACKING_FIELDS_SETTING_KEY
} from './tracking';

/**
 * A session started from a plan keeps a copy of it (`SessionPlan`). What comes
 * next is worked out here, from that copy and from what the session already
 * holds, and nowhere else: no list of what is left is stored, so a reload and
 * another browser show the same.
 */

/** Whether an exercise of the session is this exercise of the plan. */
function sameExercise(planned: string, logged: string): boolean {
	return planned.trim() === logged.trim();
}

/**
 * The exercises of the plan the session does not hold yet, in the plan's
 * order. Each exercise of the session takes the first one of its name that is
 * still free, so a plan that holds an exercise twice keeps its second turn, and
 * one removed from the session comes back.
 */
export function nextPlanExercises(
	plan: SessionPlan | undefined,
	exercises: Array<Pick<UiExercise, 'name'>>
): PlannedTemplateExercise[] {
	if (!plan) return [];

	const ordered = plan.exercises.slice().sort((a, b) => a.position - b.position);
	const taken = new Set<number>();
	for (const logged of exercises) {
		const match = ordered.find(
			(planned) => !taken.has(planned.position) && sameExercise(planned.exercise_type, logged.name)
		);
		if (match) taken.add(match.position);
	}

	return ordered
		.filter((planned) => !taken.has(planned.position))
		.map((planned) => {
			const settings = planned.settings ?? [];
			const tracking = decodeTrackingFields(
				settings.find((setting) => setting.key === TRACKING_FIELDS_SETTING_KEY)?.value
			);
			return {
				position: planned.position,
				name: planned.exercise_type,
				notes: planned.notes ?? undefined,
				perSideWeight: planned.per_side_weight ?? false,
				splitWeight: planned.split_weight ?? false,
				tracksReps: tracking.reps,
				tracksTime: tracking.time,
				tracksWeight: tracking.weight,
				settings: settings
					.filter((setting) => !isTrackingFieldsSetting(setting))
					.map((setting) => ({ key: setting.key, value: setting.value }))
			};
		});
}

/**
 * The copy a session takes of a plan this device holds, for a session started
 * with no connection. The server takes its own copy for every other start.
 */
export function planOfTemplate(detail: WorkoutTemplateDetail): SessionPlan {
	return {
		id: detail.template.id,
		name: detail.template.name,
		exercises: detail.exercises
			.slice()
			.sort((a, b) => a.position - b.position)
			.map((exercise, index) => ({
				position: index,
				exercise_type: exercise.exercise_type,
				notes: exercise.notes ?? null,
				per_side_weight: exercise.per_side_weight ?? false,
				split_weight: exercise.split_weight ?? false,
				settings: (exercise.settings ?? []).map((setting) => ({
					key: setting.key,
					value: setting.value
				}))
			}))
	};
}
