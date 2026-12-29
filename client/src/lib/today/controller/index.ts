import { cardId } from './actions/exercise/setWrites';
import { keepHistory } from './runningHistory';
import { createTodayActions } from './actions';
import { createTodayState } from './state';

export function createTodayController() {
	const state = createTodayState();
	const actions = createTodayActions(state);
	keepHistory(state);

	return {
		// stores
		currentSession: state.currentSession,
		elapsedClock: state.elapsedClock,
		endModalOpen: state.endModalOpen,
		endMood: state.endMood,
		endNotes: state.endNotes,
		error: state.error,
		exerciseQuery: state.exerciseQuery,
		loading: state.loading,
		notice: state.notice,
		offlineMode: state.offlineMode,
		plannedTemplateExercises: state.plannedTemplateExercises,
		standings: state.standings,
		lastTimeByExercise: state.lastTimeByExercise,
		pendingSyncCount: state.pendingSyncCount,
		quickPicks: state.quickPicks,
		recentSessions: state.recentSessions,
		sessionNotes: state.sessionNotes,
		suggestions: state.suggestions,
		totalSets: state.totalSets,

		cardId: (id: number) => cardId(state, id),
		// actions
		...actions
	};
}
