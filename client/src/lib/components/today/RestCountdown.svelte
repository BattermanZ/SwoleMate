<script lang="ts">
	import type { RestShown } from '$lib/rest/restTimer.svelte';
	import { clock } from '$lib/today/format';

	/** What the strip holds during a rest: the countdown, or the time since it ended. */
	interface Props {
		rest: RestShown;
		onAdd?: () => void;
		onEnd?: () => void;
	}
	let { rest, onAdd, onEnd }: Props = $props();
</script>

<div class="main">
	<span class="what" aria-live="polite">
		{rest.over ? 'Rest over' : `Rest · ${rest.exercise}`}
	</span>
	<span class="clock" role="timer" data-testid="rest-clock"
		>{rest.over ? '+' : ''}{clock(rest.seconds)}</span
	>
</div>
{#if rest.over}
	<button type="button" onclick={onEnd}>Dismiss</button>
{:else}
	<button type="button" onclick={onAdd}>+15 s</button>
	<button type="button" onclick={onEnd}>Skip</button>
	<span class="bar" style:width="{100 * rest.share}%"></span>
{/if}

<style>
	.main {
		flex: 1;
		min-width: 0;
		padding-left: 8px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.what {
		font:
			700 10px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: rgba(255, 255, 255, 0.8);
		overflow-wrap: anywhere;
	}
	.clock {
		font:
			800 30px/1 'Onest',
			system-ui,
			sans-serif;
		font-variant-numeric: tabular-nums;
		letter-spacing: -0.02em;
		color: #fff;
	}
	button {
		flex: none;
		border: 0;
		border-radius: 12px;
		padding: 11px 12px;
		font:
			800 12px/1 'Onest',
			system-ui,
			sans-serif;
		background: rgba(24, 19, 13, 0.22);
		color: #fff;
		white-space: nowrap;
		cursor: pointer;
	}
	.bar {
		position: absolute;
		left: 0;
		bottom: 0;
		height: 4px;
		background: rgba(255, 255, 255, 0.75);
		transition: width 1s linear;
	}
	@media (prefers-reduced-motion: reduce) {
		.bar {
			transition: none;
		}
	}
</style>
