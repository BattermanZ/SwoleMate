<script lang="ts">
	import { Btn, Card, SetPillList } from '$lib/components/ui';
	import { clockTime, dayAndYearLabel } from '$lib/today/format';
	import type { ExercisePageSession, StandingSet } from '$lib/types';

	/** Every session of an exercise, six at a time. A date opens its session in History. */
	interface Props {
		/** Newest first. */
		history: ExercisePageSession[];
	}
	let { history }: Props = $props();

	const STEP = 6;
	// Back to six when the page shows another exercise.
	let shown = $derived.by(() => {
		void history;
		return STEP;
	});
	let older = $derived(Math.min(STEP, history.length - shown));

	const pill = (set: StandingSet) => ({
		reps: set.reps,
		weight: set.weight,
		weightLeft: set.weight_left ?? undefined,
		weightRight: set.weight_right ?? undefined,
		durationSeconds: set.duration_seconds ?? undefined
	});
</script>

<Card>
	{#snippet title()}Every session <em>{history.length}</em>{/snippet}
	<ul>
		{#each history.slice(0, shown) as session (session.workout_id)}
			{@const start = new Date(session.start_time)}
			<li>
				<div class="when">
					<a href="/workouts/{session.workout_id}">{dayAndYearLabel(start)}</a>
					<span>{clockTime(start)}</span>
				</div>
				{#each session.turns as turn, i (i)}
					<div class="turn">
						{#if turn.sets.length > 0}
							<SetPillList
								sets={turn.sets.map(pill)}
								perSideWeight={turn.sets[0].per_side_weight}
								splitWeight={turn.sets[0].split_weight}
							/>
						{/if}
						{#if turn.notes}<div class="note">{turn.notes}</div>{/if}
					</div>
				{/each}
			</li>
		{/each}
	</ul>
	{#if older > 0}
		<div class="more">
			<Btn variant="soft" size="sm" block onclick={() => (shown += STEP)}>Show {older} older</Btn>
		</div>
	{/if}
</Card>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	li {
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 14px;
		padding: 11px 12px;
	}
	.when {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		font: 800 13px/1.2 'Onest';
	}
	.when a {
		color: inherit;
		text-decoration: underline;
		text-underline-offset: 2px;
	}
	.when span {
		font: 600 11px/1.2 'Onest';
		color: var(--ink-soft);
	}
	.turn {
		margin-top: 8px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.note {
		font: italic 400 13px/1.3 'Instrument Serif';
		color: var(--ink-2);
		overflow-wrap: anywhere;
		white-space: pre-line;
	}
	.more {
		margin-top: 10px;
	}
</style>
