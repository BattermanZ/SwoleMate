export type FeedbackEmoji = '😊' | '😐' | '😞';

export interface Workout {
	id?: number;
	date: string; // ISO date string
	start_time: string; // ISO date string
	end_time: string; // ISO date string
	notes?: string | null;
	feedback?: FeedbackEmoji | null;
	auto_closed_at?: string | null;
	exercise_count?: number;
	timezone_offset_minutes?: number | null;
	// The server's three facts of a session. Read them through $lib/sessions/facts.
	running: boolean; // not ended, and not closed by the app
	counts: boolean; // ended with a length above zero
	duration_minutes: number | null; // whole minutes, null unless it counts
}

export interface Exercise {
	id?: number;
	workout_id: number;
	exercise_type: string;
	start_time: string; // ISO date string
	end_time: string; // ISO date string
	notes?: string | null;
	per_side_weight?: boolean;
	split_weight?: boolean;
	settings?: ExerciseSetting[];
}

export interface ExerciseSetting {
	id?: number;
	exercise_id: number;
	key: string;
	value: string;
}

export interface CreateWorkoutRequest {
	date: string; // ISO date string
	start_time: string; // ISO date string
	notes?: string | null;
	timezone_offset_minutes?: number | null;
	/** The plan a session started with no connection came from, as this device held it. */
	plan?: SessionPlan;
}

/**
 * The plan a session was started from, as it was at the start: the server's
 * copy, which nothing done to the plan afterwards changes.
 */
export interface SessionPlan {
	/** The plan's id. `null` when the server did not hold that plan under this account. */
	id: number | null;
	name: string;
	exercises: SessionPlanExercise[];
}

export interface SessionPlanExercise {
	position: number;
	exercise_type: string;
	notes?: string | null;
	per_side_weight?: boolean;
	split_weight?: boolean;
	settings?: Array<Pick<ExerciseSetting, 'key' | 'value'>>;
}

export interface UpdateWorkoutRequest {
	end_time: string; // ISO date string
	notes?: string | null;
	feedback?: FeedbackEmoji | null;
}

export interface UpdateWorkoutTimesRequest {
	start_time: string; // ISO date string
	end_time: string; // ISO date string
	notes?: string | null;
	feedback?: FeedbackEmoji | null;
}

export interface CreateExerciseRequest {
	exercise_type: string;
	start_time: string; // ISO date string
	notes?: string | null;
	per_side_weight?: boolean;
	split_weight?: boolean;
	settings?: Array<Pick<ExerciseSetting, 'key' | 'value'>>;
}

export interface UpdateExerciseRequest {
	end_time: string; // ISO date string
	notes?: string | null;
	per_side_weight?: boolean;
	split_weight?: boolean;
	settings?: Array<Pick<ExerciseSetting, 'key' | 'value'>>;
}

export interface Set {
	id?: number;
	exercise_id: number;
	reps: number;
	weight: number;
	weight_left?: number;
	weight_right?: number;
	duration_seconds?: number;
	notes?: string | null;
	/** When the set was logged. Absent for a set from before sets had a time. */
	logged_at?: string | null;
}

export interface CreateSetRequest {
	reps: number;
	weight: number;
	duration_seconds?: number;
	notes?: string | null;
	weight_left?: number;
	weight_right?: number;
	/** When the set was logged, on this device's clock. The server refuses a time in the future. */
	logged_at?: string;
}

export interface WorkoutWithExercises extends Workout {
	exercises: Array<{
		exercise: Exercise;
		sets: Set[];
	}>;
}

export interface WorkoutTemplate {
	id: number;
	name: string;
	/** Changes on every save. An update names the one it started from. */
	version: number;
	exercise_count: number;
	/** How many sessions that count recorded this plan. 0 says nothing about use before the app kept it. */
	times_used: number;
	/** The start of the latest of those sessions. */
	last_used_at: string | null;
	created_at: string;
	updated_at: string;
}

export interface WorkoutTemplateExerciseSetting {
	id: number;
	template_exercise_id: number;
	key: string;
	value: string;
}

export interface WorkoutTemplateExercise {
	id: number;
	template_id: number;
	position: number;
	exercise_type: string;
	notes?: string | null;
	per_side_weight?: boolean;
	split_weight?: boolean;
	settings?: WorkoutTemplateExerciseSetting[];
}

export interface WorkoutTemplateDetail {
	template: WorkoutTemplate;
	exercises: WorkoutTemplateExercise[];
}

export interface WorkoutTemplateExerciseInput {
	exercise_type: string;
	notes?: string | null;
	per_side_weight?: boolean;
	split_weight?: boolean;
	settings?: Array<Pick<WorkoutTemplateExerciseSetting, 'key' | 'value'>>;
}

export interface CreateWorkoutTemplateRequest {
	name: string;
	exercises: WorkoutTemplateExerciseInput[];
}

export interface UpdateWorkoutTemplateRequest {
	name: string;
	exercises: WorkoutTemplateExerciseInput[];
	/** The version of the plan the update started from. The server refuses an older one. */
	version: number;
}

export interface DuplicateWorkoutTemplateRequest {
	name?: string | null;
}

export interface CreateWorkoutTemplateFromWorkoutRequest {
	name: string;
}

export interface StartWorkoutFromTemplateRequest {
	date: string;
	start_time: string;
	timezone_offset_minutes?: number | null;
}

export interface WorkoutStats {
	total_workouts: number;
	average_duration_minutes: number; // whole minutes, over the sessions that count
	feedback_distribution: {
		good: number;
		neutral: number;
		bad: number;
	};
	workout_frequency: {
		average_per_week: number;
		trend?: number; // Change from last 4 weeks
	};
	duration_trend?: number; // Change from last 4 weeks
	popular_hours: Array<{
		hour: string;
		count: number;
	}>;
	duration_distribution: Array<{
		range: string;
		count: number;
	}>;
	sessions_per_month?: Array<{
		month: string; // YYYY-MM
		count: number;
	}>;
	avg_exercise_duration_series?: Array<{
		start_time: string;
		end_time: string;
		duration_minutes: number;
		exercise_count: number;
		avg_minutes: number;
	}>;
	session_start_times?: string[];
	session_start_samples?: Array<{
		start_time: string;
		timezone_offset_minutes?: number | null;
		exercise_count?: number;
	}>;
}

/** A set as the server holds it, with how its exercise reads the weight. */
export interface StandingSet {
	reps: number;
	weight: number;
	weight_left: number | null;
	weight_right: number | null;
	duration_seconds: number | null;
	per_side_weight: boolean;
	split_weight: boolean;
}

/** What an exercise is judged by. */
export interface StandingMeasures {
	weight: boolean;
	reps: boolean;
	time: boolean;
}

/** The rest a person chose for an exercise, 0 for no rest timer. */
export interface RestTime {
	/** What every spelling of the exercise's name has in common. Never shown. */
	exercise_key: string;
	rest_seconds: number;
}

/**
 * Where an exercise stands before the session now running, as
 * `GET /api/exercises/standing/{name}` gives it. The server works all of it
 * out (`server/src/exercise_standing.rs`).
 */
export interface ExerciseStanding {
	/** Earlier sessions in which the exercise got at least one set. */
	sessions: number;
	/** Of those, the ones that tracked what the latest one tracked. */
	compared: number;
	/** How many of them in a row, counted back from the latest, ended on the same best set. */
	streak: number;
	/** What the latest session tracked. */
	tracked: StandingMeasures | null;
	/** The best set of the latest session, as it was logged. */
	best: StandingSet | null;
	/** The best set of the session before that row. */
	previous: StandingSet | null;
	change: 'up' | 'down' | null;
	/**
	 * The best set of every earlier session, as numbers in the order of the
	 * rule: the weight moved in all, the reps, the seconds. A measure the
	 * exercise does not track now is null.
	 */
	to_beat: {
		weight: number | null;
		reps: number | null;
		duration_seconds: number | null;
	} | null;
}

/**
 * The figures of an exercise over all its sessions. The server works them out
 * (`server/src/exercise_figures.rs`); the client words them.
 */
export interface ExerciseFigures {
	/** Sessions that count, in which the exercise got at least one set. */
	sessions: number;
	/** Of those, the ones that tracked what the latest one tracked. The figures read only these. */
	compared: number;
	/** What the latest session tracked. */
	tracked: StandingMeasures | null;
	/** The best set ever, as it was logged. */
	best: StandingSet | null;
	/** The best set of the latest session. */
	latest: StandingSet | null;
	/** How many sessions in a row, counted back from the latest, ended on the same best set. */
	streak: number;
	/** The last three sessions against the three before; `new` is too new to tell. */
	trend: { direction: 'up' | 'holding' | 'down' | 'new'; before: StandingSet | null };
	/** Null unless the exercise has weight and its best set is 20 kg or more. */
	one_rep_max_kg: number | null;
}

/** The best set of a session, with the weight it is compared by: both sides together. */
export type SessionBest = StandingSet & { total_weight: number };

/** One session of an exercise, on its page. */
export interface ExercisePageSession {
	workout_id: number;
	start_time: string;
	/** Null when the session did not track what the exercise is judged by. */
	best: SessionBest | null;
	/** Each time the exercise stands in the session: once, as a rule. */
	turns: Array<{ notes: string | null; sets: StandingSet[] }>;
}

/** Everything about one exercise, as `GET /api/exercises/page` gives it. */
export interface ExercisePage extends ExerciseFigures {
	/** The spelling used most recently. */
	name: string;
	/** How many plans hold the exercise. */
	plans: number;
	/** When its first session started. */
	since: string | null;
	/** Newest first. */
	history: ExercisePageSession[];
}

export interface VolumeStats {
	weekly_volume: Array<{
		week: string;
		total_volume: number;
		max_weight: number;
		total_reps: number;
		total_sets: number;
		max_estimated_1rm: number;
		set_schemes?: string[];
	}>;
	monthly_volume: Array<{
		month: string;
		total_volume: number;
		max_weight: number;
		total_reps: number;
		total_sets: number;
	}>;
	personal_records: {
		all_time_max_weight: number;
		max_volume: number;
		estimated_max_1rm: number;
		rep_prs?: Array<{
			reps: number;
			weight: number;
		}>;
	};
	timed_records?: TimedRecords | null;
}

export interface ExerciseProgress {
	exercise: Exercise;
	sets: Set[];
}

export interface TimedRecords {
	longest_set_seconds: number;
	best_session_duration_seconds: number;
	lifetime_duration_seconds: number;
	average_set_duration_seconds: number;
}

export interface ProgressPeriodComparison {
	workouts_delta: number;
	total_training_minutes_delta: number;
	exercises_delta: number;
	sets_delta: number;
	reps_delta: number;
	total_volume_delta: number;
	timed_sets_delta: number;
	total_timed_duration_seconds_delta: number;
	pr_count_delta: number;
	recent_best_count_delta: number;
}

export interface ProgressPeriodSummary {
	label: string;
	start_date: string;
	end_date: string;
	workouts: number;
	total_training_minutes: number;
	exercises: number;
	sets: number;
	reps: number;
	total_volume: number;
	timed_sets: number;
	total_timed_duration_seconds: number;
	pr_count: number;
	recent_best_count: number;
	comparison: ProgressPeriodComparison;
}

export type ProgressPrType =
	| 'max_weight'
	| 'estimated_1rm'
	| 'rep_pr'
	| 'timed_duration'
	| 'single_set_volume';

export interface RecentPr {
	exercise_type: string;
	pr_type: ProgressPrType;
	new_value: number;
	previous_value: number;
	date: string;
	set_id: number;
	set_details: {
		reps: number;
		weight: number;
		duration_seconds?: number | null;
	};
}

export interface ProgressOverview {
	last_7_days: ProgressPeriodSummary;
	last_30_days: ProgressPeriodSummary;
	recent_prs: RecentPr[];
	recent_bests: RecentPr[];
}
