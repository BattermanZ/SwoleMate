<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Btn } from '$lib/components/ui';
	import type { reloading } from '$lib/reloading.svelte';

	/** What a page says when the server gave it no answer, with "Try again". */
	interface Props {
		/** What could not be loaded: "This page". */
		what: string;
		reload: ReturnType<typeof reloading>;
		/** Another way on, beside "Try again". */
		children?: Snippet;
	}
	let { what, reload, children }: Props = $props();
</script>

{#if reload.loading}
	<p>Loading…</p>
{:else}
	<p role="alert"><b>{what} could not be loaded.</b> Check the connection, then try again.</p>
{/if}
<div class="actions">
	<Btn variant="primary" size="sm" disabled={reload.asked} onclick={reload.tryAgain}>Try again</Btn>
	{@render children?.()}
</div>

<style>
	p {
		margin: 0;
		font: 500 13px/1.45 'Onest';
		color: var(--ink-soft);
	}
	b {
		color: var(--ink);
	}
	.actions {
		margin-top: 12px;
		display: flex;
		gap: 8px;
	}
</style>
