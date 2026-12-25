import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dragOrder, takesPlace } from '$lib/plans/dragOrder';

// Dragging a line of a plan by its handle. Where the lines stand is the
// browser's to say: here the line under the pointer is given, and the live
// pass drags real lines with a finger and a mouse.

describe('whether a dragged line takes the place of the one under the pointer', () => {
	it('going down: once the pointer is past the middle of that line', () => {
		expect(takesPlace(0, 1, 149, 100, 100)).toBe(false);
		expect(takesPlace(0, 1, 151, 100, 100)).toBe(true);
	});

	it('going up: once the pointer is above the middle of that line', () => {
		expect(takesPlace(2, 1, 151, 100, 100)).toBe(false);
		expect(takesPlace(2, 1, 149, 100, 100)).toBe(true);
	});
});

describe('a drag by the handle', () => {
	let frames: FrameRequestCallback[] = [];
	const runFrames = (count: number) => {
		for (let n = 0; n < count; n++) frames.splice(0).forEach((frame) => frame(0));
	};
	// jsdom has no PointerEvent: a mouse event with the fields the drag reads.
	const pointer = (type: string, y: number, pointerType = 'touch', button = 0) =>
		Object.assign(new MouseEvent(type, { clientX: 20, clientY: y, cancelable: true, button }), {
			pointerType
		}) as unknown as PointerEvent;

	let ids = ['a', 'b', 'c'];
	const moves: Array<[number, number]> = [];
	const dragging: Array<string | null> = [];
	const drag = () =>
		dragOrder({
			order: () => ids,
			move: (from, to) => {
				moves.push([from, to]);
				const [line] = ids.splice(from, 1);
				ids.splice(to, 0, line);
			},
			ondrag: (id) => dragging.push(id)
		});

	/** The line `id` is under the pointer, from `top` and 60 px high. */
	function under(id: string, top: number) {
		const line = document.createElement('div');
		line.setAttribute('data-entry', id);
		line.getBoundingClientRect = () => ({ top, height: 60 }) as DOMRect;
		document.elementFromPoint = () => line;
		document.elementsFromPoint = () => [line];
	}

	beforeEach(() => {
		ids = ['a', 'b', 'c'];
		moves.length = 0;
		dragging.length = 0;
		frames = [];
		vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
		vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
		window.scrollBy = vi.fn() as unknown as typeof window.scrollBy;
		Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
		document.elementFromPoint = () => null;
		document.elementsFromPoint = () => [];
	});
	afterEach(() => vi.unstubAllGlobals());

	it('a handle pressed near the top edge and held still scrolls nothing and moves nothing', () => {
		const list = drag();
		// The line above stands under the pointer, as it would once the page scrolled.
		under('a', 40);

		list.start(pointer('pointerdown', 70), 'b');
		runFrames(30);

		expect(window.scrollBy).not.toHaveBeenCalled();
		expect(moves).toEqual([]);
		list.stop();
	});

	it('scrolls the page once the pointer was dragged to an edge', () => {
		const list = drag();
		list.start(pointer('pointerdown', 300), 'b');
		window.dispatchEvent(pointer('pointermove', 60));
		runFrames(3);

		expect(window.scrollBy).toHaveBeenCalledWith(0, -10);
		list.stop();
	});

	it('moves the line past the middle of the next one, and says which line is dragged', () => {
		const list = drag();
		list.start(pointer('pointerdown', 100), 'a');
		under('b', 160);
		window.dispatchEvent(pointer('pointermove', 180));
		expect(moves).toEqual([]);
		window.dispatchEvent(pointer('pointermove', 200));

		expect(moves).toEqual([[0, 1]]);
		expect(ids).toEqual(['b', 'a', 'c']);
		expect(dragging).toEqual(['a']);
		list.stop();
	});

	it('finds the line under a bar that stands over it, as the save bar does at the bottom', () => {
		const list = drag();
		list.start(pointer('pointerdown', 100), 'a');
		const bar = document.createElement('div');
		const line = document.createElement('div');
		line.setAttribute('data-entry', 'b');
		line.getBoundingClientRect = () => ({ top: 160, height: 60 }) as DOMRect;
		document.elementFromPoint = () => bar;
		document.elementsFromPoint = () => [bar, line];
		window.dispatchEvent(pointer('pointermove', 200));

		expect(moves).toEqual([[0, 1]]);
		list.stop();
	});

	it('ends when the finger lifts, and listens no more', () => {
		const list = drag();
		list.start(pointer('pointerdown', 100), 'a');
		window.dispatchEvent(pointer('pointerup', 100));
		under('b', 160);
		window.dispatchEvent(pointer('pointermove', 300));
		runFrames(3);

		expect(moves).toEqual([]);
		expect(dragging).toEqual(['a', null]);
		list.stop();
	});

	it('leaves the right mouse button alone', () => {
		const list = drag();
		list.start(pointer('pointerdown', 100, 'mouse', 2), 'a');
		expect(dragging).toEqual([]);
	});
});
