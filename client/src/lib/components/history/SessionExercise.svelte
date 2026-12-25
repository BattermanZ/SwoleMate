<script lang="ts">
	import { Chip, SetPillList } from '$lib/components/ui';
	import { exerciseAddress } from '$lib/exercises/address';
	import { clockTime } from '$lib/today/format';
	import { isTrackingFieldsSetting } from '$lib/today/tracking';
	import type { WorkoutWithExercises } from '$lib/types';

	/** One exercise of a session. Its name opens the page of the exercise. */
	interface Props {
		logged: WorkoutWithExercises['exercises'][number];
	}
	let { logged }: Props = $props();

	let exercise = $derived(logged.exercise);
	let settings = $derived((exercise.settings ?? []).filter((s) => !isTrackingFieldsSetting(s)));
	let time = $derived.by(() => {
		const start = clockTime(new Date(exercise.start_time));
		const end = clockTime(new Date(exercise.end_time));
		// An exercise that was never marked done ends where it starts.
		return start === end ? start : `${start} – ${end}`;
	});
</script>

<article>
	<h3><a href={exerciseAddress(exercise.exercise_type)}>{exercise.exercise_type}</a></h3>
	<div class="time">{time}</div>
	{#if settings.length > 0}
		<div class="settings">
			{#each settings as setting (setting.id ?? setting.key)}
				<Chip size="xs">{setting.key}: {setting.value}</Chip>
			{/each}
		</div>
	{/if}
	{#if logged.sets.length > 0}
		<SetPillList
			sets={logged.sets.map((set) => ({
				reps: set.reps,
				weight: set.weight,
				weightLeft: set.weight_left,
				weightRight: set.weight_right,
				durationSeconds: set.duration_seconds
			}))}
			perSideWeight={exercise.per_side_weight ?? false}
			splitWeight={exercise.split_weight ?? false}
		/>
	{:else}
		<div class="none">No sets logged.</div>
	{/if}
	{#if exercise.notes}<div class="note">{exercise.notes}</div>{/if}
</article>

<style>
	article {
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 18px;
		padding: 14px 16px;
		overflow-wrap: anywhere;
	}
	h3 {
		margin: 0;
		font: 800 16px/1.2 'Onest';
	}
	h3 a {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: inherit;
		text-decoration: none;
	}
	h3 a:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	h3 a::after {
		content: '›';
		font-size: 18px;
		color: var(--clay-text);
	}
	.time {
		margin: 4px 0 10px;
		font: 500 12px/1 'Onest';
		color: var(--ink-soft);
	}
	.settings {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-bottom: 8px;
	}
	.none {
		font: 500 13px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.note {
		margin-top: 9px;
		font: italic 400 13px/1.3 'Instrument Serif';
		color: var(--ink-2);
		white-space: pre-line;
	}
</style>
