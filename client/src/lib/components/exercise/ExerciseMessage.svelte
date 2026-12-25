<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Card, PageHero } from '$lib/components/ui';

	/** The page of an exercise when it has no figures to show: what is so, and what to do. */
	interface Props {
		heading: string;
		sub?: string;
		children: Snippet;
		actions?: Snippet;
	}
	let { heading, sub, children, actions }: Props = $props();
</script>

{#snippet subLine()}{sub}{/snippet}

<div class="page">
	<PageHero kicker="► Exercise" slim sub={sub ? subLine : undefined}>
		{#snippet title()}<span class="heading">{heading}</span>{/snippet}
	</PageHero>
	<Card>
		{@render children()}
		{#if actions}<div class="actions">{@render actions()}</div>{/if}
	</Card>
</div>

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.heading {
		overflow-wrap: anywhere;
	}
	.page :global(p) {
		margin: 0;
		font: 500 13px/1.45 'Onest';
		color: var(--ink-soft);
		overflow-wrap: anywhere;
	}
	.page :global(p b) {
		color: var(--ink);
	}
	.actions {
		margin-top: 12px;
		display: flex;
		gap: 8px;
	}
</style>
