<script lang="ts">
	import { PageHero } from '$lib/components/ui';
	import type { ProgressFigures } from '$lib/progress/figures';
	import { decimal } from '$lib/today/format';

	/** The heading card: the ring of days trained, and three figures. */
	interface Props {
		figures: ProgressFigures;
	}
	let { figures }: Props = $props();

	const DAYS = 30;
	const RADIUS = 36;
	const AROUND = 2 * Math.PI * RADIUS;
	let left = $derived(AROUND * (1 - Math.min(1, figures.daysTrained / DAYS)));
</script>

<PageHero kicker="► Progress">
	{#snippet title()}Are you getting <em>stronger?</em>{/snippet}
	<div class="figures">
		<div class="days">
			<svg viewBox="0 0 86 86" aria-hidden="true">
				<circle class="track" cx="43" cy="43" r={RADIUS} />
				{#if figures.daysTrained > 0}
					<circle
						class="done"
						cx="43"
						cy="43"
						r={RADIUS}
						stroke-dasharray={AROUND}
						stroke-dashoffset={left}
					/>
				{/if}
			</svg>
			<div class="n"><span>{figures.daysTrained}<small>/{DAYS}</small></span></div>
		</div>
		<div class="cells">
			<div class="cell">
				<div class="k">Sessions</div>
				<div class="v">{figures.total}</div>
				<div class="d">all time</div>
			</div>
			<div class="cell">
				<div class="k">Per week</div>
				<div class="v">{decimal(figures.perWeek, 1)}</div>
				<div class="d">last 4 weeks</div>
			</div>
			<div class="cell">
				<div class="k">Average</div>
				<div class="v">{figures.averageMinutes ?? 0} <small>min</small></div>
				<div class="d">per session</div>
			</div>
		</div>
	</div>
	<div class="note">The ring is days trained in the last 30.</div>
</PageHero>

<style>
	.figures {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.days {
		width: 72px;
		height: 72px;
		position: relative;
		flex: none;
	}
	svg {
		display: block;
		width: 100%;
		height: 100%;
		transform: rotate(-90deg);
	}
	circle {
		fill: none;
		stroke-width: 8;
	}
	.track {
		stroke: var(--on-deep-dim);
	}
	.done {
		stroke: #ff7a2a;
		stroke-linecap: round;
	}
	.n {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		font: 800 20px/1 'Onest';
		letter-spacing: -0.03em;
	}
	.n small {
		font: 600 11px/1 'Onest';
		color: var(--on-deep-soft);
	}
	.cells {
		flex: 1;
		min-width: 0;
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}
	.cell {
		background: color-mix(in oklab, var(--on-deep) 7%, transparent);
		border: 1px solid color-mix(in oklab, var(--on-deep) 12%, transparent);
		border-radius: 12px;
		padding: 9px;
		min-width: 0;
	}
	.k {
		font: 700 9px/1.1 'Onest';
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--on-deep-soft);
	}
	.v {
		margin-top: 6px;
		font: 800 17px/1 'Onest';
		font-variant-numeric: tabular-nums;
	}
	.v small {
		font: 600 10px/1 'Onest';
		color: var(--on-deep-soft);
	}
	.d {
		margin-top: 4px;
		font: 600 10px/1.1 'Onest';
		color: var(--on-deep-soft);
	}
	.note {
		margin-top: 6px;
		font: italic 400 13px/1.3 'Instrument Serif';
		color: var(--on-deep-soft);
	}
	@media (min-width: 1024px) {
		.figures {
			gap: 16px;
		}
		.days {
			width: 86px;
			height: 86px;
		}
		.n {
			font-size: 24px;
		}
		.cells {
			gap: 8px;
		}
		.cell {
			padding: 10px 12px;
		}
		.v {
			font-size: 19px;
		}
	}
</style>
