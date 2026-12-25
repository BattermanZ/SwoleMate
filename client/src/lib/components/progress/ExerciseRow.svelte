<script lang="ts">
	import { exerciseAddress } from '$lib/exercises/address';
	import { trendWords } from '$lib/exercises/trend';
	import { standingSetText } from '$lib/today/standing';
	import type { ListedExercise } from '$lib/types';
	import SmallLine from './SmallLine.svelte';

	/** One exercise in the list of Progress. It opens the exercise's page. */
	interface Props {
		exercise: ListedExercise;
	}
	let { exercise }: Props = $props();

	let trend = $derived(trendWords(exercise));
	let direction = $derived(exercise.trend.direction);
</script>

<a href={exerciseAddress(exercise.name)}>
	<div class="words">
		<div class="name">{exercise.name}</div>
		<div class="set">
			<b>{standingSetText(exercise.latest, exercise.tracked)}</b> · {trend.detail}
		</div>
	</div>
	<SmallLine places={exercise.line} {direction} />
	<span class="trend {direction}">{trend.label}</span>
</a>

<style>
	a {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 76px auto;
		gap: 12px;
		align-items: center;
		color: inherit;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 12px 14px;
		text-decoration: none;
	}
	a:hover {
		border-color: color-mix(in oklab, var(--clay) 40%, var(--line));
	}
	.words {
		min-width: 0;
	}
	.name {
		font: 800 15px/1.2 'Onest';
		letter-spacing: -0.01em;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.set {
		margin-top: 4px;
		font: 600 12px/1.3 'Onest';
		color: var(--ink-soft);
		font-variant-numeric: tabular-nums;
	}
	b {
		color: var(--ink);
		font-weight: 800;
	}
	.trend {
		padding: 6px 9px;
		border-radius: 999px;
		font: 800 11px/1 'Onest';
		white-space: nowrap;
		background: var(--bg-2);
		color: var(--ink-2);
	}
	.trend.up {
		background: color-mix(in oklab, var(--sage) 20%, var(--card));
		color: var(--sage);
	}
	.trend.down {
		background: color-mix(in oklab, var(--clay) 14%, var(--card));
		color: var(--clay-text);
	}
</style>
