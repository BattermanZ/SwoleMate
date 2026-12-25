<script lang="ts">
	import { Card, MetricTile } from '$lib/components/ui';
	import type { PeriodFigures } from '$lib/progress/figures';

	/** The last 30 days, against the 30 before. */
	interface Props {
		last: PeriodFigures;
		before: PeriodFigures;
		daysTrained: number;
	}
	let { last, before, daysTrained }: Props = $props();

	function against(now: number, then: number, unit = '') {
		const more = now - then;
		return {
			delta: `${more > 0 ? '+' : ''}${more}${unit} against the 30 days before`,
			deltaTone: more > 0 ? ('up' as const) : more < 0 ? ('down' as const) : ('neutral' as const)
		};
	}
</script>

<Card>
	{#snippet title()}Last 30 days{/snippet}
	<div class="tiles">
		<MetricTile
			label="Sessions"
			value={String(last.sessions)}
			{...against(last.sessions, before.sessions)}
		/>
		<MetricTile
			label="Time"
			rail="warn"
			value={String(last.minutes)}
			unit="min"
			{...against(last.minutes, before.minutes, ' min')}
		/>
		<MetricTile
			label="Sets"
			rail="sage"
			value={String(last.sets)}
			{...against(last.sets, before.sets)}
		/>
		<MetricTile label="Days trained" value={String(daysTrained)} unit="of 30" />
	</div>
</Card>

<style>
	.tiles {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 8px;
	}
</style>
