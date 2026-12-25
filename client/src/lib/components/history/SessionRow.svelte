<script lang="ts">
	import { Badge } from '$lib/components/ui';
	import { exercisesText } from '$lib/plans/draft';
	import { lengthText } from '$lib/sessions/facts';
	import { dayAndYearLabel, dayLabel } from '$lib/today/format';
	import type { Workout } from '$lib/types';

	/** One session of the list. It opens the session. */
	interface Props {
		session: Workout;
		/** Its page is the one shown. */
		open: boolean;
		/** It stands under the heading of its month, which gives the year. */
		underMonth: boolean;
	}
	let { session, open, underMonth }: Props = $props();

	let start = $derived(new Date(session.start_time));
	let summary = $derived(
		[lengthText(session), exercisesText(session.exercise_count ?? 0), session.plan_name]
			.filter(Boolean)
			.join(' · ')
	);
</script>

<a class="row" class:open href="/workouts/{session.id}" aria-current={open ? 'page' : undefined}>
	<div class="grow">
		<div class="day">
			{underMonth ? dayLabel(start) : dayAndYearLabel(start)}
			{#if session.feedback}<span>{session.feedback}</span>{/if}
			{#if session.auto_closed_at}<Badge tone="warn">Auto-closed</Badge>{/if}
		</div>
		<div class="summary">{summary}</div>
		{#if session.notes}<div class="note">{session.notes}</div>{/if}
	</div>
	<span class="arrow" aria-hidden="true">→</span>
</a>

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		text-decoration: none;
		color: inherit;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 14px 16px;
	}
	.row:hover {
		border-color: color-mix(in oklab, var(--clay) 40%, var(--line));
	}
	.row.open {
		border-color: var(--clay);
		box-shadow: inset 0 0 0 1px var(--clay);
	}
	.grow {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.day {
		font: 800 15px/1.2 'Onest';
		letter-spacing: -0.01em;
	}
	.summary {
		margin-top: 4px;
		font: 500 12px/1.35 'Onest';
		color: var(--ink-soft);
	}
	.note {
		margin-top: 4px;
		font: italic 400 13px/1.3 'Instrument Serif';
		color: var(--ink-2);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.arrow {
		flex: none;
		font: 700 16px/1 'Onest';
		color: var(--ink-soft);
	}
</style>
