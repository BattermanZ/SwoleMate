<script lang="ts">
	import type { TrendDirection } from '$lib/types';

	/**
	 * The last sessions of an exercise as a small line, without figures: the
	 * words beside it say what it shows.
	 */
	interface Props {
		/** How high each session stands among them, 0 the lowest, oldest first. */
		places: number[];
		direction: TrendDirection;
	}
	let { places, direction }: Props = $props();

	const LEFT = 3;
	const RIGHT = 73;
	const TOP = 4;
	const BOTTOM = 26;

	let top = $derived(Math.max(...places));
	let points = $derived(
		places.map((place, i) => ({
			x: places.length > 1 ? LEFT + ((RIGHT - LEFT) * i) / (places.length - 1) : 38,
			y: top === 0 ? 15 : BOTTOM - ((BOTTOM - TOP) * place) / top
		}))
	);
	let end = $derived(points[points.length - 1]);
</script>

<svg viewBox="0 0 76 30" class={direction} class:single={places.length < 2} aria-hidden="true">
	{#if points.length > 1}
		<polyline points={points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} />
	{/if}
	{#if end}<circle cx={end.x} cy={end.y} r="3" />{/if}
</svg>

<style>
	svg {
		width: 76px;
		height: 30px;
		color: var(--ink-soft);
	}
	.up {
		color: var(--sage);
	}
	.down {
		color: var(--clay-deep);
	}
	.single {
		color: var(--ink-dim);
	}
	polyline {
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	circle {
		fill: currentColor;
	}
</style>
