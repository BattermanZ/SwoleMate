import { EXERCISE_LIBRARY } from '$lib/mocks/today';
import { getExerciseTypes } from '$lib/api';
import { nameKey } from '$lib/exercises/names';
import type { TodayState } from '../state';

/**
 * One name per exercise. A name the person has logged wins over the built-in
 * one, so the list shows their own spelling.
 */
export function mergeExerciseLibrary(baseTypes: string[], historyTypes: string[]): string[] {
	const byKey = new Map<string, string>();

	for (const name of [...baseTypes, ...historyTypes]) {
		const trimmed = name.trim();
		if (!trimmed) continue;
		byKey.set(nameKey(trimmed), trimmed);
	}

	return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
}

export async function hydrateExerciseLibrary(state: TodayState) {
	try {
		const types = await getExerciseTypes();
		state.exerciseLibrary.set(mergeExerciseLibrary(EXERCISE_LIBRARY, types));
	} catch {
		// ignore: local library is good enough
	}
}
