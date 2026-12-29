import { hasActiveUserScope, scopedKey } from '$lib/auth/scope';
import { nameKey } from '$lib/exercises/names';
import { kvDelete, kvGet, kvSet } from '$lib/offline/storage';
import { derived } from 'svelte/store';
import type { UiSession } from '../types';
import type { LastTime } from './actions/types';
import type { TodayState } from './state';

export type History = Record<string, LastTime | null>;
const key = () => scopedKey('offline.today.history');

export function readHistory() {
	return kvGet<{ session: UiSession; history: History }>(key()).catch(() => null);
}

// Keep a read-only copy separate from pending writes. Opening Today offline
// after closing it online must not put an unchanged workout in the sync queue.
export function keepHistory(state: TodayState) {
	let stored: string | undefined;
	derived([state.currentSession, state.lastTimeByExercise], ([session, answers]) => {
		if (!session) return null;
		const history: History = Object.create(null);
		for (const exercise of session.exercises) {
			const name = nameKey(exercise.name);
			if (Object.hasOwn(answers, name)) history[name] = answers[name];
		}
		return { session, history };
	}).subscribe((snapshot) => {
		if (!hasActiveUserScope()) return;
		const account = key();
		if (stored && stored !== account) return;
		if (snapshot) {
			stored = account;
			void kvSet(account, snapshot).catch(() => undefined);
		} else if (stored) {
			void kvDelete(stored).catch(() => undefined);
			stored = undefined;
		}
	});
}
