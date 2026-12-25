<script lang="ts">
	import type { Snippet } from 'svelte';

	/** The bar at the foot of a plan being made: where it stands, then what to do next. */
	interface Props {
		/** What the text says something about, for a screen reader. */
		label: string;
		/** Where it stands: "Not saved yet, kept on this phone". */
		state: Snippet;
		/** The buttons. */
		children: Snippet;
	}
	let { label, state, children }: Props = $props();
</script>

<div class="savebar">
	<div class="state" role="status" aria-label={label}>{@render state()}</div>
	{@render children()}
</div>

<style>
	.savebar {
		position: sticky;
		/* Above the phone's menu, which is 68px high. */
		bottom: calc(80px + env(safe-area-inset-bottom));
		z-index: 12;
		display: flex;
		align-items: center;
		gap: 8px;
		background: color-mix(in oklab, var(--card) 94%, transparent);
		backdrop-filter: blur(10px);
		border: 1px solid var(--line);
		border-radius: 20px;
		padding: 10px;
		box-shadow: 0 14px 28px -12px var(--shadow-card);
	}
	.state {
		flex: 1;
		min-width: 0;
		padding-left: 6px;
		font: 600 12px/1.3 'Onest';
		color: var(--ink-soft);
	}
	.state :global(b) {
		color: var(--ink);
	}
	@media (min-width: 1024px) {
		.savebar {
			bottom: 16px;
		}
	}
</style>
