<script lang="ts">
	import type { PlannedTemplateExercise } from '$lib/today/types';

	/**
	 * What is left of the plan the session was started from. With no exercise
	 * open it comes first on the screen and names what is next.
	 */
	interface Props {
		planName: string;
		/** The exercises still to come, in the plan's order. */
		left: PlannedTemplateExercise[];
		/** Whether an exercise is open: the rest of the plan then waits beside it. */
		exerciseOpen?: boolean;
		disabled?: boolean;
		onOpen?: (position: number) => void;
	}
	let { planName, left, exerciseOpen = false, disabled = false, onOpen }: Props = $props();
</script>

<section class="plan-next" aria-label="Plan">
	{#if left.length === 0}
		<div class="head"><span>{planName}</span><span>all done</span></div>
		<div class="muted">
			Every exercise of the plan is logged. Add another below, or end the session.
		</div>
	{:else}
		<div class="head">
			<span>{exerciseOpen ? 'Rest of' : 'Next in'} {planName}</span>
			<span>{left.length} left</span>
		</div>
		<div class="chips">
			{#each left as planned, i (planned.position)}
				<button class="chip" type="button" onclick={() => onOpen?.(planned.position)} {disabled}>
					{i === 0 ? 'Next · ' : '+ '}{planned.name}
				</button>
			{/each}
		</div>
	{/if}
</section>

<style>
	.plan-next {
		background: color-mix(in oklab, var(--clay) 6%, var(--card));
		border: 1px solid color-mix(in oklab, var(--clay) 30%, var(--line));
		border-radius: 18px;
		padding: 14px;
		min-width: 0;
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		margin-bottom: 10px;
		font:
			700 10px/1.2 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: var(--clay-text);
	}
	.head span:first-child {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.head span:last-child {
		flex: none;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		padding: 7px 12px;
		border-radius: 999px;
		background: transparent;
		border: 1px solid color-mix(in oklab, var(--clay) 45%, var(--line));
		color: var(--clay-text);
		font:
			700 12px/1.2 'Onest',
			system-ui,
			sans-serif;
		text-align: left;
		cursor: pointer;
		max-width: 100%;
		overflow-wrap: anywhere;
	}
	.chip:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
	.muted {
		font:
			500 13px/1.4 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}
</style>
