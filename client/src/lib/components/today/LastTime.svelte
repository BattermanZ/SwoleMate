<script lang="ts" module>
	import type { SetLike } from '$lib/today/setPills';

	/** What the box shows of the last session of an exercise. */
	export type LastTimeShown = {
		startedAt: string;
		notes: string;
		sets: SetLike[];
		perSideWeight: boolean;
		splitWeight: boolean;
	};
</script>

<script lang="ts">
	import { SetPillList } from '$lib/components/ui';
	import { dayLabel } from '$lib/today/format';
	import { standingLine } from '$lib/today/standing';
	import type { ExerciseStanding } from '$lib/types';

	/**
	 * The "Last time" box of the exercise card: when the exercise was last
	 * done, its sets and its note, and how long the person has been at this
	 * best set. An exercise never done shows the line alone.
	 */
	interface Props {
		lastTime?: LastTimeShown;
		/** Where the exercise stands. Absent until the server has answered. */
		standing?: ExerciseStanding | null;
	}
	let { lastTime, standing }: Props = $props();

	const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

	let when = $derived.by(() => {
		if (!lastTime) return null;
		const date = new Date(lastTime.startedAt);
		if (!Number.isFinite(date.getTime())) return null;
		const days = Math.round((midnight(new Date()) - midnight(date)) / 86_400_000);
		return {
			day: dayLabel(date),
			ago: days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
		};
	});

	let line = $derived(standingLine(standing));
</script>

<div class="last-time" role="group" aria-label="Last time">
	{#if lastTime}
		{#if when}
			<div class="when"><span>{when.day}</span> <em>· {when.ago}</em></div>
		{/if}
		{#if lastTime.sets.length > 0}
			<SetPillList
				sets={lastTime.sets}
				perSideWeight={lastTime.perSideWeight}
				splitWeight={lastTime.splitWeight}
			/>
		{/if}
		{#if lastTime.notes}
			<div class="note">{lastTime.notes}</div>
		{/if}
	{/if}
	{#if line}
		<span class="streak" class:first={line.first} data-testid="standing-line"
			><b>{line.strong}</b><span>{line.rest}</span></span
		>
	{/if}
</div>

<style>
	.last-time {
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 14px;
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.when {
		font:
			600 12px/1 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-2);
	}
	.when em {
		font: italic 400 12px/1 'Instrument Serif';
		color: var(--ink-soft);
	}
	.note {
		font: italic 400 14px/1.35 'Instrument Serif';
		color: var(--ink-2);
	}
	.streak {
		/* The prototype's pill. It wraps when a long line does not fit a phone. */
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 8px;
		align-self: flex-start;
		padding: 7px 11px;
		border-radius: 16px;
		background: color-mix(in oklab, var(--gold) 22%, var(--card));
		border: 1px solid color-mix(in oklab, var(--gold) 40%, var(--line));
		font:
			700 12px/1.2 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-2);
	}
	.streak b {
		font-weight: 800;
		color: var(--ink);
	}
	.streak.first {
		background: var(--bg-2);
		border-color: var(--line);
	}
</style>
