<script lang="ts">
	import { Card } from '$lib/components/ui';
	import { dayAndYearLabel } from '$lib/today/format';
	import { standingSetText } from '$lib/today/standing';
	import type { NewBest } from '$lib/types';

	/** The latest sessions whose best set beat every session before. */
	interface Props {
		/** The latest first. */
		bests: NewBest[];
	}
	let { bests }: Props = $props();
</script>

<Card>
	{#snippet title()}New bests <em>most recent</em>{/snippet}
	{#if bests.length > 0}
		<ul>
			{#each bests as best (best)}
				<li>
					<div class="what">
						<span class="name">{best.name}</span>
						<span class="when">{dayAndYearLabel(new Date(best.start_time))}</span>
					</div>
					<div class="set">
						<b>{standingSetText(best.set, best.tracked)}</b>, up from {standingSetText(
							best.previous,
							best.tracked
						)}
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<p>None yet. A set that beats all your earlier sessions of an exercise shows here.</p>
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
		border-left: 3px solid var(--gold);
		background: var(--card-3);
		border-radius: 0 12px 12px 0;
		padding: 10px 12px;
	}
	.what {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		font: 800 14px/1.2 'Onest';
	}
	.name {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.when {
		flex: none;
		font: 600 11px/1.2 'Onest';
		color: var(--ink-soft);
	}
	.set {
		margin-top: 5px;
		font: 600 12px/1.35 'Onest';
		color: var(--ink-2);
	}
	b {
		font-weight: 800;
	}
	p {
		margin: 0;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
</style>
