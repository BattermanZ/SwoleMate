<script lang="ts">
	import { bestSetLine } from '$lib/exercises/bestSetLine';
	import { dayAndYearLabel } from '$lib/today/format';
	import type { ExercisePageSession, StandingMeasures } from '$lib/types';

	/** The best set of each of the last sessions of an exercise, as a line. */
	interface Props {
		/** The sessions of the exercise, newest first. */
		history: ExercisePageSession[];
		tracked: StandingMeasures;
	}
	let { history, tracked }: Props = $props();

	const WIDTH = 320;
	const HEIGHT = 150;
	const RIGHT = WIDTH - 14;

	let line = $derived(bestSetLine(history, tracked));
	let values = $derived(line.points.map((point) => point.value));
	let min = $derived(Math.min(...values));
	let max = $derived(Math.max(...values));
	let minText = $derived(line.text(min));
	let maxText = $derived(line.text(max));

	// The line starts right of the longest value on the axis, at 6 units a letter.
	let left = $derived(Math.max(34, 6 * Math.max(minText.length, maxText.length) + 2));
	const x = (i: number) => left + ((RIGHT - left) * i) / (values.length - 1);
	const y = (value: number) =>
		HEIGHT - 26 - (max === min ? 45 : ((HEIGHT - 50) * (value - min)) / (max - min));
	const day = (i: number) => dayAndYearLabel(new Date(line.points[i].startTime));

	let lede = $derived.by(() => {
		if (line.measure === 'reps' && line.beside === 'time') {
			return 'The line is the reps of each session. The small number is the time.';
		}
		if (line.measure !== 'weight') return null;
		const beside = line.beside ? ` The small number is its ${line.beside}.` : '';
		const sides = line.bothSides ? ' Both sides are added up.' : '';
		return `The line is the heaviest set of each session.${beside}${sides}`;
	});
</script>

{#if values.length < 2}
	<p class="muted">
		{history.length > 1 ? 'One session to compare so far.' : 'One session so far.'} The line starts with
		the second.
	</p>
{:else}
	<svg viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-label="Best set per session">
		<line class="guide" x1={left} x2={RIGHT} y1={y(max)} y2={y(max)} />
		<text x="0" y={y(max) + 3}>{maxText}</text>
		{#if max !== min}
			<line class="guide" x1={left} x2={RIGHT} y1={y(min)} y2={y(min)} />
			<text x="0" y={y(min) + 3}>{minText}</text>
		{/if}
		<polyline points={values.map((value, i) => `${x(i)},${y(value)}`).join(' ')} />
		{#each line.points as point, i (point.workoutId)}
			<circle cx={x(i)} cy={y(point.value)} r="3.5" />
			{#if point.beside}
				<text x={x(i)} y={y(point.value) - 8} text-anchor="middle">{point.beside}</text>
			{/if}
		{/each}
		<text x={left} y={HEIGHT - 4}>{day(0)}</text>
		<text x={RIGHT} y={HEIGHT - 4} text-anchor="end">{day(values.length - 1)}</text>
	</svg>
{/if}
{#if lede}<p class="lede">{lede}</p>{/if}

<style>
	svg {
		width: 100%;
		height: auto;
		display: block;
	}
	text {
		font: 600 10px 'Onest';
		fill: var(--ink-soft);
	}
	.guide {
		stroke: var(--line);
		stroke-dasharray: 3 4;
	}
	polyline {
		fill: none;
		stroke: var(--clay);
		stroke-width: 2.5;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	circle {
		fill: var(--card);
		stroke: var(--clay);
		stroke-width: 2;
	}
	.muted,
	.lede {
		margin: 0;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.lede {
		margin-top: 4px;
	}
	.muted + .lede {
		margin-top: 12px;
	}
</style>
