import { EXERCISE_LIBRARY } from '$lib/mocks/today';
import { nextPlanExercises } from '$lib/today/plan';
import type { UiMood, UiSession } from '$lib/today/types';
import type { ExerciseStanding } from '$lib/types';
import { derived, writable } from 'svelte/store';
import type { LastTime } from './actions/types';
import { calculateElapsedClock, calculateTotalSets } from './metrics';
import { getQuickPicks, getSuggestions } from './suggestions';

export function createTodayState() {
	const syncedExercises = new Map<number, number>();
	const setWrites = new Map<number | 'sync', Promise<void>>();
	const nowMs = writable(Date.now());

	const currentSession = writable<UiSession | null>(null);
	const recentSessions = writable<UiSession[]>([]);
	// Where each exercise stands before the running session, keyed by `standingKey`.
	const standings = writable<Record<string, ExerciseStanding>>({});
	// Last-session context for exercises that are not in the recent-sessions cache,
	// keyed by `nameKey`. `null` means "fetched, no prior history".
	const lastTimeByExercise = writable<Record<string, LastTime | null>>({});

	currentSession.subscribe((session) => {
		if (!session) lastTimeByExercise.set({});
	});

	const exerciseQuery = writable('');
	const sessionNotes = writable('');
	const endMood = writable<UiMood | null>(null);
	const endModalOpen = writable(false);
	const endNotes = writable('');
	const loading = writable(false);
	const error = writable<string | null>(null);
	const notice = writable<string | null>(null);
	const offlineMode = writable(false);
	const pendingSyncCount = writable(0);

	const exerciseLibrary = writable<string[]>(EXERCISE_LIBRARY);

	const elapsedClock = derived([nowMs, currentSession], ([$nowMs, $currentSession]) =>
		calculateElapsedClock($nowMs, $currentSession)
	);

	const totalSets = derived(currentSession, ($currentSession) =>
		calculateTotalSets($currentSession)
	);

	// What is left of the session's plan. Never stored: it follows the plan the
	// session holds and the exercises in it.
	const plannedTemplateExercises = derived(currentSession, ($currentSession) =>
		nextPlanExercises($currentSession?.plan, $currentSession?.exercises ?? [])
	);

	const quickPicks = derived(recentSessions, ($recentSessions) => getQuickPicks($recentSessions));

	const suggestions = derived(
		[exerciseQuery, recentSessions, currentSession, exerciseLibrary],
		([$exerciseQuery, $recentSessions, $currentSession, $exerciseLibrary]) =>
			getSuggestions($exerciseQuery, $recentSessions, $currentSession, $exerciseLibrary)
	);

	return {
		// internal store
		syncedExercises,
		setWrites,
		nowMs,

		// state stores
		currentSession,
		recentSessions,
		standings,
		lastTimeByExercise,
		exerciseQuery,
		sessionNotes,
		endMood,
		endModalOpen,
		endNotes,
		loading,
		error,
		notice,
		offlineMode,
		pendingSyncCount,
		exerciseLibrary,

		// derived stores
		elapsedClock,
		totalSets,
		plannedTemplateExercises,
		quickPicks,
		suggestions
	};
}

export type TodayState = ReturnType<typeof createTodayState>;
