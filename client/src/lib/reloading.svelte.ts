import { invalidateAll } from '$app/navigation';
import { navigating } from '$app/state';

const OLD_MS = 2000;
const MOMENT_MS = 50;

/**
 * The round that is out. A page and the layout around it join in one: a second
 * `invalidateAll` takes the place of the first, which then ends with no answer.
 */
let asking: Promise<void> | null = null;

/**
 * For a page that asks again: "Try again" after a failure its `load` returned
 * instead of throwing it, and once by itself when its answer is old.
 *
 * SvelteKit loads a page when the pointer rests on its link, and hands that
 * answer to the tap that comes later, whatever happened in between: the
 * connection may be back, or a session may have ended. Such an answer is asked
 * about again a moment after the page has come: SvelteKit drops the end of its
 * own work, such as the scroll to the top, when it is asked during it.
 *
 * `answeredAt` is when the answer to check came, in milliseconds. A page that
 * asks again only about failures gives undefined for the rest.
 */
export function reloading(answeredAt: () => number | undefined) {
	let asked = $state(false);
	/** The answer that stood when asking again was over. It is not asked about by itself a second time. */
	let settled = $state<number>();
	const old = $derived.by(() => {
		const at = answeredAt();
		return at !== undefined && at !== settled && Date.now() - at > OLD_MS;
	});

	async function tryAgain() {
		asked = true;
		try {
			await (asking ??= invalidateAll());
		} finally {
			asking = null;
			settled = answeredAt();
			asked = false;
		}
	}

	$effect(() => {
		if (!old) return;
		const soon = setTimeout(() => {
			// Asking now would take the place of a page the person has tapped since.
			if (!navigating.to) void tryAgain();
		}, MOMENT_MS);
		return () => clearTimeout(soon);
	});

	return {
		tryAgain,
		/** The person or the page has asked again, and no answer has come yet. */
		get asked() {
			return asked;
		},
		/** The same, or about to ask: too early to say that the page failed. */
		get loading() {
			return asked || old;
		}
	};
}
