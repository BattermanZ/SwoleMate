import { playTimerChime, unlockTimerChime } from '$lib/audio/timerChime';
import { hasActiveUserScope, scopedKey } from '$lib/auth/scope';
import { sameExercise } from '$lib/exercises/names';

type Rest = {
	/** The exercise the rest follows, as the session names it. */
	exercise: string;
	/** When the set was logged, or the hold ended, in milliseconds. */
	startedAt: number;
	/** How long the rest is. */
	seconds: number;
};

/** The countdown as the strip shows it. */
export type RestShown = {
	exercise: string;
	/** The rest has ended, and `seconds` counts up. */
	over: boolean;
	/** What is left, or the time since the end. */
	seconds: number;
	/** What is left of the whole rest, from 1 to 0. */
	share: number;
};

/** The chime belongs to the end of the rest. Noticed later than this, it stays silent. */
const RING_WITHIN_MS = 2_000;

/** A rest that ended this long ago belongs to a session nobody is in any more. */
const FORGOTTEN_AFTER_MS = 2 * 60 * 60 * 1_000;

/** One function, so that the page listens once however often it resumes. */
const allowSound = () => void unlockTimerChime();

const endOf = (rest: Rest) => rest.startedAt + rest.seconds * 1_000;

/** Where the account now signed in keeps its countdown, or null when nobody is. */
const currentKey = () =>
	hasActiveUserScope() ? `swolemate:${scopedKey('offline.today.restTimer')}` : null;

function readRest(key: string | null): Rest | null {
	try {
		if (key === null) return null;
		const rest = JSON.parse(localStorage.getItem(key) ?? 'null');
		const whole =
			typeof rest?.exercise === 'string' &&
			Number.isFinite(rest.startedAt) &&
			Number.isFinite(rest.seconds) &&
			rest.seconds > 0;
		return whole ? rest : null;
	} catch {
		return null;
	}
}

function writeRest(key: string | null, rest: Rest | null): void {
	try {
		if (key === null) return;
		if (rest) localStorage.setItem(key, JSON.stringify(rest));
		else localStorage.removeItem(key);
	} catch {
		// The countdown runs all the same. It will not survive a reload.
	}
}

/**
 * The countdown between two sets.
 *
 * It holds when the rest started and how long it is, never a count: what is
 * left is worked out from the clock each time, so a phone that was locked, or
 * a page that was reloaded, shows the right time. One countdown runs at a time
 * and it runs on every page of the app.
 *
 * The chime rings when the clock reaches the end with the app on screen. A
 * web app cannot ring through a locked phone, so it does not try.
 */
class RestTimer {
	#rest = $state<Rest | null>(null);
	#now = $state(Date.now());
	/** The end has been reached and dealt with: rung, or missed. */
	#ended = false;
	#interval: ReturnType<typeof setInterval> | undefined;
	/** Where the device keeps this countdown: under the account it was started or resumed for. */
	#key: string | null = null;

	get shown(): RestShown | null {
		const rest = this.#rest;
		if (!rest) return null;
		const left = Math.ceil((endOf(rest) - this.#now) / 1_000);
		return {
			exercise: rest.exercise,
			over: left <= 0,
			seconds: Math.abs(left),
			share: Math.min(1, Math.max(0, left / rest.seconds))
		};
	}

	/**
	 * Starts the rest after a set, in place of the one that ran. An exercise
	 * with no rest timer ends that one and starts none. Returns what ends this
	 * rest and no later one, for a set the server then refuses.
	 */
	start(exercise: string, seconds: number, startedAt = Date.now()): () => void {
		const key = currentKey();
		this.#key = key;
		this.#put(seconds > 0 ? { exercise, startedAt, seconds } : null);
		return () => {
			// The refusal may have signed the person out. The rest is then no
			// longer shown, and still on the device for the next sign-in.
			if (readRest(key)?.startedAt === startedAt) writeRest(key, null);
			if (this.#key === key && this.#rest?.startedAt === startedAt) this.#run(null);
		};
	}

	addSeconds(seconds: number) {
		if (this.#rest) this.#put({ ...this.#rest, seconds: this.#rest.seconds + seconds });
	}

	/** The rest time of an exercise changed: its running countdown moves to the new time. */
	change(exercise: string, seconds: number) {
		if (!this.#rest || !sameExercise(this.#rest.exercise, exercise)) return;
		this.#put(seconds > 0 ? { ...this.#rest, seconds } : null);
	}

	/** Ends the countdown: of any exercise, or only when it is this one's. */
	end(exercise?: string) {
		if (!this.#rest) return;
		if (exercise !== undefined && !sameExercise(this.#rest.exercise, exercise)) return;
		this.#put(null);
	}

	/** Takes up the countdown the device holds for the account now signed in. */
	resume() {
		this.#key = currentKey();
		const rest = readRest(this.#key);
		const forgotten = rest !== null && Date.now() - endOf(rest) > FORGOTTEN_AFTER_MS;
		this.#run(forgotten ? null : rest);
		// A page may play a sound only once it has been tapped, and a reload
		// forgets the tap that logged the set.
		if (this.#rest) window.addEventListener('click', allowSound, { once: true });
		window.addEventListener('storage', this.#followOtherTabs);
	}

	/** Another tab started, moved or ended the countdown: this one shows the same. */
	#followOtherTabs = (event: StorageEvent) => {
		if (this.#key !== null && event.key === this.#key) this.#run(readRest(this.#key));
	};

	#put(rest: Rest | null) {
		this.#run(rest);
		writeRest(this.#key, rest);
	}

	#run(rest: Rest | null) {
		this.#now = Date.now();
		this.#rest = rest;
		this.#ended = rest !== null && endOf(rest) <= this.#now;
		clearInterval(this.#interval);
		this.#interval = rest ? setInterval(() => this.#tick(), 250) : undefined;
	}

	#tick() {
		this.#now = Date.now();
		if (!this.#rest || this.#ended) return;
		const late = this.#now - endOf(this.#rest);
		if (late < 0) return;
		this.#ended = true;
		if (late <= RING_WITHIN_MS && document.visibilityState === 'visible') playTimerChime();
	}
}

export const restTimer = new RestTimer();
