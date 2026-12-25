/**
 * Dragging a line of a list to another place by its handle, with a finger or
 * a mouse. A line is an element with `data-entry` holding its id.
 */

/** How near an edge of the window the pointer makes the page scroll, in px. */
const EDGE = 90;
/** How far the page scrolls each frame while the pointer is there, in px. */
const STEP = 10;
/** A press becomes a drag once the pointer has moved this far, in px. */
const SLACK = 4;

export interface DragOrder {
	/** A press on the handle of the line `id`. */
	start(event: PointerEvent, id: string): void;
	/** Ends a drag from outside: the list is going away. */
	stop(): void;
}

interface Options {
	/** The ids of the lines, in their order now. */
	order: () => string[];
	/** Moves the line at `from` to the place `to`. */
	move: (from: number, to: number) => void;
	/** The line being dragged, or none: for the look of it. */
	ondrag: (id: string | null) => void;
}

/**
 * Whether a line dragged from `from` takes the place `to` of the line under
 * the pointer: once the pointer is past that line's middle. Without the
 * middle, a short line dragged over a tall open one would swap back and forth.
 */
export function takesPlace(from: number, to: number, y: number, top: number, height: number) {
	const middle = top + height / 2;
	return to > from ? y > middle : y < middle;
}

export function dragOrder({ order, move, ondrag }: Options): DragOrder {
	let dragged: string | null = null;
	let startY = 0;
	let pointerY = 0;
	let moved = false;
	let frame = 0;

	function over(x: number, y: number) {
		if (!dragged) return;
		// Every element there, not the top one: near the bottom of a phone the
		// save bar and the menu stand over the lines.
		const under = document
			.elementsFromPoint(x, y)
			.map((element) => element.closest('[data-entry]'))
			.find((line) => line !== null);
		const underId = under?.getAttribute('data-entry');
		if (!under || !underId || underId === dragged) return;
		const ids = order();
		const from = ids.indexOf(dragged);
		const to = ids.indexOf(underId);
		if (from < 0 || to < 0) return;
		const box = under.getBoundingClientRect();
		if (takesPlace(from, to, y, box.top, box.height)) move(from, to);
	}

	function onMove(event: PointerEvent) {
		pointerY = event.clientY;
		if (Math.abs(pointerY - startY) >= SLACK) moved = true;
		if (moved) over(event.clientX, event.clientY);
	}

	/**
	 * Near the top or the bottom of the window the page scrolls under the
	 * pointer. Not before the pointer has moved: a handle pressed where it
	 * happens to stand near an edge is no drag yet.
	 */
	function scroll() {
		if (!dragged) return;
		if (moved) {
			const step = pointerY < EDGE ? -STEP : pointerY > window.innerHeight - EDGE ? STEP : 0;
			if (step) {
				window.scrollBy(0, step);
				over(window.innerWidth / 2, pointerY);
			}
		}
		frame = requestAnimationFrame(scroll);
	}

	function stop() {
		if (dragged) ondrag(null);
		dragged = null;
		moved = false;
		cancelAnimationFrame(frame);
		window.removeEventListener('pointermove', onMove);
		window.removeEventListener('pointerup', stop);
		window.removeEventListener('pointercancel', stop);
	}

	function start(event: PointerEvent, id: string) {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		event.preventDefault();
		stop();
		dragged = id;
		startY = pointerY = event.clientY;
		ondrag(id);
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', stop);
		window.addEventListener('pointercancel', stop);
		frame = requestAnimationFrame(scroll);
	}

	return { start, stop };
}
