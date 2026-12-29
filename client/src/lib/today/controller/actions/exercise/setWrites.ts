import type { TodayState } from '../../state';
import { get } from 'svelte/store';
import { persistInProgressSession } from '../../offline';
import { loadOfflineSession, sessionKeyForId } from '$lib/offline/todaySessions';

// A replacement sends every set. Build it only after earlier writes to this exercise finish.
export function inOrder<T>(
	state: TodayState,
	id: number | 'sync',
	write: () => Promise<T>
): Promise<T> {
	const queue = state.setWrites;
	// Replay reads and replaces every exercise, so it waits for all earlier
	// writes and later taps wait for the refreshed session.
	const previous =
		id === 'sync' && queue.size
			? Promise.all(queue.values())
			: (queue.get(id) ?? queue.get('sync'));
	if (id === 'sync') queue.clear();
	const result = previous ? previous.then(write) : write();
	function finish() {
		if (queue.get(id) === tail) queue.delete(id);
	}
	const tail = result.then(finish, finish);
	queue.set(id, tail);
	return result;
}

export function cardId(state: TodayState, id: number) {
	for (const [local, server] of state.syncedExercises) if (server === id) return local;
	return id;
}

// A new offline exercise gets a server number on reconnect. Keep taps
// made on either side of that change in the same queue.
export function writeExercise<T>(
	state: TodayState,
	id: number,
	write: (currentId: number) => Promise<T>
) {
	const key = cardId(state, id);
	return inOrder(state, key, () => write(state.syncedExercises.get(id) ?? id));
}

// Replay replaces the whole list too. Keep an existing offline copy current,
// without creating one for a change the server has already accepted.
export async function updatePending(state: TodayState) {
	const session = get(state.currentSession);
	if (!session || !get(state.pendingSyncCount)) return;
	const record = await loadOfflineSession(sessionKeyForId(session.id));
	if (record?.status === 'in_progress' && get(state.currentSession)?.id === session.id)
		await persistInProgressSession(state);
}
