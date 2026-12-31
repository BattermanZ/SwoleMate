/**
 * How long the person rests after each exercise.
 *
 * The server keeps the choices, so that they show on every device. This one
 * holds a copy, and the choices it has not sent yet: a set can be logged, and
 * a rest time chosen, with no connection. This file is the only code that
 * reads or writes them on the device, and the only one that asks the server.
 *
 * They live in `localStorage`, under the account, because the countdown needs
 * them at the tap that logs a set.
 */

import { get, writable, type Readable } from 'svelte/store';
import { chooseRestTime as sendRestTime, getRestTimes } from '$lib/api';
import { hasActiveUserScope, scopedKey } from '$lib/auth/scope';
import { nameKey, sameExercise } from '$lib/exercises/names';
import { isNetworkFailure } from '$lib/today/controller/utils';
import type { RestTime } from '$lib/types';

/** The times the sheet offers, in seconds. 0 is no rest timer. */
export const REST_CHOICES = [0, 30, 45, 60, 90, 120, 150, 180, 300];

/** What an exercise rests until the person chooses. */
export const DEFAULT_REST_SECONDS = 90;

/** One exercise, under its `nameKey`, and how long it rests. */
type HeldRestTime = { key: string; seconds: number };

const heldFrom = (time: RestTime): HeldRestTime => ({
	key: time.exercise_key,
	seconds: time.rest_seconds
});

type HeldRestTimes = {
	/** As the server last gave them. */
	saved: HeldRestTime[];
	/** Chosen here and not yet taken by the server, one per exercise. */
	unsent: Array<HeldRestTime & { name?: string; chosenAt: string }>;
};

const NONE: HeldRestTimes = { saved: [], unsent: [] };

const storageKey = () => `swolemate:${scopedKey('offline.today.restTimes')}`;

const held = writable<HeldRestTimes>(NONE);

export const restTimes: Readable<HeldRestTimes> = { subscribe: held.subscribe };

/** The seconds this exercise rests, 0 for no rest timer. */
export function restSecondsOf(times: HeldRestTimes, exercise: string): number {
	const chosen = [...times.unsent, ...times.saved].find((time) => sameExercise(time.key, exercise));
	return chosen?.seconds ?? DEFAULT_REST_SECONDS;
}

/** What the device holds for the account now signed in, or null for nothing. */
function stored(): HeldRestTimes | null {
	try {
		if (!hasActiveUserScope()) return null;
		const value = JSON.parse(localStorage.getItem(storageKey()) ?? 'null');
		if (!Array.isArray(value?.saved) || !Array.isArray(value?.unsent)) return null;
		return value;
	} catch {
		return null;
	}
}

/** The last change reached the storage. When it was full, only `held` has it. */
let written = true;

const current = () => (written ? stored() : null) ?? get(held);

/** Shows what the device holds for the account now signed in. */
export function loadRestTimes(): void {
	written = true;
	held.set(stored() ?? NONE);
}

/**
 * Follows the account now signed in, on every page: shows what the device holds
 * for it, and asks the server now, when the connection is back and when the app
 * comes back on screen. Returns what stops it.
 */
export function followRestTimes(): () => void {
	const sync = () => void syncRestTimes();
	const onVisible = () => {
		if (document.visibilityState === 'visible') sync();
	};
	loadRestTimes();
	sync();
	window.addEventListener('online', sync);
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		window.removeEventListener('online', sync);
		document.removeEventListener('visibilitychange', onVisible);
	};
}

/** Changes what the device holds now, which another tab may have added to. */
function change(next: (times: HeldRestTimes) => HeldRestTimes): void {
	const times = next(current());
	held.set(times);
	try {
		if (hasActiveUserScope()) localStorage.setItem(storageKey(), JSON.stringify(times));
		written = true;
	} catch {
		// No room on the device: the choice counts until the app is closed, and
		// still reaches the server.
		written = false;
	}
}

const without = <T extends HeldRestTime>(times: T[], exercise: string) =>
	times.filter((time) => !sameExercise(time.key, exercise));

/** Keeps the choice on this device at once, then sends it. */
export function chooseRestTime(exercise: string, seconds: number): Promise<void> {
	const choice = {
		key: nameKey(exercise),
		name: exercise,
		seconds,
		chosenAt: new Date().toISOString()
	};
	change((times) => ({ ...times, unsent: [...without(times.unsent, exercise), choice] }));
	return syncRestTimes();
}

// One at a time: two choices go in the order they were made, and an older list
// of the server cannot land on top of a choice it did not hold yet.
let inTurn: Promise<void> = Promise.resolve();

/**
 * Sends the choices the server does not have, then takes its list. What cannot
 * be sent now stays on the device for the next time.
 */
export function syncRestTimes(): Promise<void> {
	inTurn = inTurn.then(sync, sync);
	return inTurn;
}

async function sync(): Promise<void> {
	if (!hasActiveUserScope()) return;
	// The answers are for the account that asked. When another one, or none,
	// is signed in by then, they are dropped.
	const account = storageKey();
	const sameAccount = () => hasActiveUserScope() && storageKey() === account;

	for (const choice of current().unsent) {
		try {
			const stands = await sendRestTime({
				// Old queues only kept the key. Undo the expansion of İ for those requests.
				exercise_type: choice.name ?? choice.key.replaceAll('i\u0307', 'İ'),
				rest_seconds: choice.seconds,
				chosen_at: choice.chosenAt
			});
			if (!sameAccount()) return;
			change(({ saved, unsent }) => ({
				saved: [...without(without(saved, choice.key), stands.exercise_key), heldFrom(stands)],
				// One made while this one was on its way is still to be sent.
				unsent: unsent.filter(
					(other) => other.key !== choice.key || other.chosenAt !== choice.chosenAt
				)
			}));
		} catch (e) {
			if (!sameAccount() || isNetworkFailure(e)) return;
		}
	}

	try {
		const list = await getRestTimes();
		if (!sameAccount()) return;
		change(({ unsent }) => ({
			saved: list.map(heldFrom),
			unsent
		}));
	} catch {
		// The copy on the device stands.
	}
}
