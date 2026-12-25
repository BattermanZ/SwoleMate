<script lang="ts">
	import { Card } from '$lib/components/ui';

	/** A bar for each of the last 6 months. */
	interface Props {
		months: Array<{ label: string; count: number }>;
	}
	let { months }: Props = $props();

	// What is left of the 90 px once the two labels and the gaps are in.
	const TALLEST = 60;
	let peak = $derived(Math.max(1, ...months.map((month) => month.count)));
</script>

<Card>
	{#snippet title()}Sessions per month{/snippet}
	<ul>
		{#each months as month (month.label)}
			<li>
				<span>{month.count}</span>
				<i style:height="{(TALLEST * month.count) / peak}px"></i>
				<span>{month.label}</span>
			</li>
		{/each}
	</ul>
</Card>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		align-items: flex-end;
		gap: 6px;
		height: 90px;
	}
	li {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		gap: 5px;
		height: 100%;
		font: 600 10px/1 'Onest';
		color: var(--ink-soft);
	}
	i {
		width: 100%;
		min-height: 2px;
		border-radius: 6px 6px 2px 2px;
		background: var(--clay);
	}
</style>
