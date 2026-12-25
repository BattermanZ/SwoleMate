<script lang="ts">
	import RestCountdown from './RestCountdown.svelte';
	import type { RestShown } from '$lib/rest/restTimer.svelte';

	/**
	 * The session in one dark strip that stays at the top while the page
	 * scrolls: its clock, how far it is, the plan it was started from and
	 * "End session". During a rest the strip is the countdown instead.
	 */
	interface Props {
		/** The time since the session started, as 14:00. */
		clock: string;
		doneCount: number;
		exerciseCount: number;
		setCount: number;
		/** The plan the session was started from. Absent for a session started without one. */
		planName?: string;
		disabled?: boolean;
		onEnd?: () => void;
		/** The rest now running, or over and not dismissed. */
		rest?: RestShown | null;
		onAddRest?: () => void;
		onEndRest?: () => void;
	}
	let {
		clock,
		doneCount,
		exerciseCount,
		setCount,
		planName,
		disabled = false,
		onEnd,
		rest = null,
		onAddRest,
		onEndRest
	}: Props = $props();
</script>

{#if rest}
	<section class="strip resting" class:over={rest.over} aria-label="Rest">
		<RestCountdown {rest} onAdd={onAddRest} onEnd={onEndRest} />
	</section>
{:else}
	<section class="strip" aria-label="Session">
		<span class="clock" data-testid="session-clock">{clock}</span>
		<span class="meta">
			<span class="line" data-testid="session-counts"
				><b>{doneCount}</b> of {exerciseCount}
				{exerciseCount === 1 ? 'exercise' : 'exercises'} ·
				<b>{setCount}</b>
				{setCount === 1 ? 'set' : 'sets'}</span
			>
			{#if planName}<span class="line plan">{planName}</span>{/if}
		</span>
		<button class="end" type="button" onclick={onEnd} {disabled}>End session</button>
	</section>
{/if}

<style>
	.strip {
		position: sticky;
		/* Under the phone's app bar, which is 57px tall below the status bar. */
		top: calc(57px + env(safe-area-inset-top));
		z-index: 15;
		background: var(--surface-deep);
		color: var(--on-deep);
		border-radius: 20px;
		padding: 10px 10px 10px 16px;
		display: flex;
		align-items: center;
		gap: 12px;
		box-shadow: 0 16px 32px -14px var(--shadow-strong);
		overflow: hidden;
	}
	.clock {
		font:
			800 20px/1 'Onest',
			system-ui,
			sans-serif;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.02em;
		flex: none;
	}
	.meta {
		flex: 1;
		min-width: 0;
		font:
			600 11px/1.3 'Onest',
			system-ui,
			sans-serif;
		color: var(--on-deep-soft);
	}
	.line {
		display: block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.meta b {
		color: var(--on-deep);
		font-weight: 800;
	}
	.end {
		flex: none;
		border: 0;
		border-radius: 14px;
		padding: 11px 14px;
		font:
			800 13px/1 'Onest',
			system-ui,
			sans-serif;
		color: #fff;
		background: linear-gradient(180deg, var(--clay-2), var(--clay));
		box-shadow: inset 0 -3px 0 var(--clay-deep);
		white-space: nowrap;
		cursor: pointer;
	}
	.end:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.resting {
		padding: 10px;
		background: linear-gradient(180deg, var(--clay-2), var(--clay));
	}
	.resting.over {
		background: var(--sage);
	}

	@media (min-width: 1024px) {
		.strip {
			top: 12px;
		}
	}
</style>
