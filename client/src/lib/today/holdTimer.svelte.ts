import { playTimerChime, unlockTimerChime } from '$lib/audio/timerChime';

/** What a hold hands back: the seconds held and the moment it ended. */
type Held = (seconds: number, endedAt: Date) => void;

/**
 * How many holds count down on the page, whatever the exercise. What leaves
 * the page would drop them without a word, so it waits while there is one.
 */
export const holds = $state({ running: 0 });

/**
 * The countdown of a timed hold.
 *
 * At zero it rings the chime, when the person's setting allows one, and hands
 * the whole hold back by itself. "Stop early" hands back the seconds held so
 * far, without the chime. The time it gives is the end of the hold, not the
 * moment the page noticed: a phone that slept through the end still logs the
 * set at the right time.
 */
export class HoldTimer {
	running = $state(false);
	/** Seconds left, rounded up, as the clock shows them. */
	remaining = $state(0);

	#target = 0;
	#endsAt = 0;
	#interval: ReturnType<typeof setInterval> | undefined;
	#held: Held = () => {};

	start(seconds: number, held: Held) {
		if (this.running || typeof window === 'undefined') return;
		const target = Math.max(1, Math.round(seconds));
		// Inside the tap, so that the chime may ring later without one.
		void unlockTimerChime();
		this.#target = target;
		this.#held = held;
		this.#endsAt = Date.now() + target * 1000;
		this.remaining = target;
		this.running = true;
		holds.running += 1;
		this.#interval = setInterval(() => this.#tick(), 250);
	}

	/** Ends the hold now and hands back what was held, one second at least. */
	stopEarly() {
		if (!this.running) return;
		const left = Math.max(0, Math.ceil((this.#endsAt - Date.now()) / 1000));
		const held = this.#held;
		const seconds = Math.max(1, this.#target - left);
		this.cancel();
		held(seconds, new Date());
	}

	/** Ends the hold and hands nothing back. */
	cancel() {
		if (this.#interval !== undefined) clearInterval(this.#interval);
		this.#interval = undefined;
		if (this.running) holds.running -= 1;
		this.running = false;
		this.remaining = 0;
	}

	#tick() {
		this.remaining = Math.max(0, Math.ceil((this.#endsAt - Date.now()) / 1000));
		if (this.remaining > 0) return;
		const held = this.#held;
		const [seconds, endedAt] = [this.#target, new Date(this.#endsAt)];
		this.cancel();
		playTimerChime();
		held(seconds, endedAt);
	}
}
