<script lang="ts">
	import { onMount } from 'svelte';
	import type { Snippet } from 'svelte';

	/**
	 * A question the Plans screens ask before something is lost: a sheet from
	 * the bottom on a phone, a dialog in the middle on a computer.
	 */
	interface Props {
		title: string;
		children?: Snippet;
		actions: Snippet;
		/** Escape, or a tap beside the sheet: the answer that changes nothing. */
		onclose: () => void;
		/**
		 * The button the keyboard starts on. The last one, which changes
		 * nothing, when the question comes up in the middle of typing.
		 */
		focus?: 'first' | 'last';
	}
	let { title, children, actions, onclose, focus = 'first' }: Props = $props();

	let sheet = $state<HTMLElement | null>(null);

	// A button takes the focus, so the keyboard answers the question and not
	// the page behind it.
	onMount(() => {
		const buttons = sheet?.querySelectorAll<HTMLElement>('button') ?? [];
		buttons[focus === 'last' ? buttons.length - 1 : 0]?.focus();
	});
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<div
	class="scrim"
	role="presentation"
	onclick={(event) => event.target === event.currentTarget && onclose()}
>
	<div
		class="sheet"
		role="dialog"
		aria-modal="true"
		aria-labelledby="plan-sheet-title"
		bind:this={sheet}
	>
		<h2 id="plan-sheet-title">{title}</h2>
		{@render children?.()}
		<div class="actions">{@render actions()}</div>
	</div>
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 90;
		background: rgba(24, 19, 13, 0.45);
		display: flex;
		align-items: flex-end;
		justify-content: center;
	}
	.sheet {
		width: 100%;
		max-width: 520px;
		max-height: 88dvh;
		overflow: auto;
		background: var(--card);
		border-radius: 26px 26px 0 0;
		padding: 20px 18px calc(22px + env(safe-area-inset-bottom));
		box-shadow: 0 -20px 48px -16px var(--shadow-strong);
	}
	h2 {
		margin: 0;
		font: 800 19px/1.15 'Onest';
		letter-spacing: -0.015em;
		color: var(--ink);
	}
	.sheet :global(p) {
		margin: 8px 0 0;
		font: 500 13px/1.45 'Onest';
		color: var(--ink-2);
		overflow-wrap: anywhere;
	}
	.sheet :global(p b) {
		color: var(--ink);
	}
	.actions {
		margin-top: 16px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	@media (min-width: 1024px) {
		.scrim {
			align-items: center;
		}
		.sheet {
			border-radius: 26px;
		}
		.actions {
			flex-direction: row-reverse;
			justify-content: flex-start;
			flex-wrap: wrap;
		}
	}
</style>
