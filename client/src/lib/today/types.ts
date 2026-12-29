import type { SessionPlan } from '$lib/types';

export type UiMood = '😊' | '😐' | '😞';

export type UiSet = {
	id: number;
	reps: number;
	weight: number;
	weightLeft?: number;
	weightRight?: number;
	durationSeconds?: number;
	/** When the set was logged, on this device's clock. Absent for a set from before sets had a time. */
	loggedAt?: string;
};

/** A set as the exercise card hands it over, to be logged or to replace a logged one. */
export type SetEntryPayload = {
	reps: number;
	weight: number;
	weightLeft?: number;
	weightRight?: number;
	durationSeconds?: number;
	/** The end of a hold that logged itself. Absent for a set logged by a tap. */
	loggedAt?: string;
};

export type UiExerciseSetting = {
	id: string;
	key: string;
	value: string;
};

export type UiExercise = {
	id: number;
	name: string;
	notes: string;
	startedAt: string;
	endedAt: string;
	sets: UiSet[];
	settings: UiExerciseSetting[];
	tracksReps?: boolean;
	tracksTime?: boolean;
	tracksWeight?: boolean;
	perSideWeight: boolean;
	splitWeight: boolean;
	status: 'active' | 'done';
};

export type UiSession = {
	id: number;
	startedAt: string;
	timezoneOffsetMinutes?: number;
	endedAt?: string;
	notesEdited?: boolean;
	/** The session's length as the server gives it. Absent for a session this device built. */
	minutes?: number | null;
	notes: string;
	mood?: UiMood;
	exercises: UiExercise[];
	/** The plan the session was started from. Absent for a session started without one. */
	plan?: SessionPlan;
};

/** An exercise of the session's plan that is still to come. */
export type PlannedTemplateExercise = {
	/** Where it stands in the plan. It names the exercise among the next ones. */
	position: number;
	name: string;
	notes?: string;
	perSideWeight?: boolean;
	splitWeight?: boolean;
	tracksReps?: boolean;
	tracksTime?: boolean;
	tracksWeight?: boolean;
	settings?: Array<{ key: string; value: string }>;
};
