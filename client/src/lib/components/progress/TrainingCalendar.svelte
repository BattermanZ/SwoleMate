<script lang="ts">
	import { Card } from '$lib/components/ui';
	import type { CalendarDay } from '$lib/progress/figures';
	import { dayAndYearLabel } from '$lib/today/format';

	/** One square per day of the last 6 months, one column per week. */
	interface Props {
		/** From a Monday to today. */
		days: CalendarDay[];
	}
	let { days }: Props = $props();

	let trained = $derived(days.filter((day) => day.level > 0).length);

	/** Where the weeks do not all fit, the latest show first and the older ones scroll. */
	function atTheEnd(node: HTMLElement) {
		node.scrollLeft = node.scrollWidth;
		// The card has no width yet while its tab is hidden.
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => {
			node.scrollLeft = node.scrollWidth;
		});
		observer.observe(node);
		return () => observer.disconnect();
	}
</script>

<Card>
	{#snippet title()}Training calendar <em>last 6 months</em>{/snippet}
	<!-- A box that scrolls has to be reachable with the keyboard. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="days"
		role="img"
		tabindex="0"
		aria-label="{trained} {trained === 1 ? 'day' : 'days'} trained in the last 6 months"
		{@attach atTheEnd}
	>
		{#each days as day (day.date.getTime())}
			<i class="l{day.level}" title={dayAndYearLabel(day.date)}></i>
		{/each}
	</div>
	<p>A darker square is a day with more exercises.</p>
</Card>

<style>
	.days {
		display: grid;
		grid-template-rows: repeat(7, 11px);
		grid-auto-flow: column;
		grid-auto-columns: 11px;
		gap: 3px;
		overflow-x: auto;
		padding-bottom: 4px;
	}
	i {
		border-radius: 3px;
		background: var(--bg-2);
	}
	.l1 {
		background: color-mix(in oklab, var(--clay) 30%, var(--bg-2));
	}
	.l2 {
		background: color-mix(in oklab, var(--clay) 60%, var(--bg-2));
	}
	.l3 {
		background: var(--clay);
	}
	p {
		margin: 4px 0 0;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
</style>
