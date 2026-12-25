<script lang="ts">
	import { page } from '$app/stores';
	import { auth } from '$lib/auth';
	import PlanEditor from '$lib/components/plans/PlanEditor.svelte';
	import { PageHero } from '$lib/components/ui';
	import { PLANS } from '$lib/plans/address';
	import { online } from '$lib/stores/network';

	const authState = auth.state;

	/** The plan the address names: `new`, or the id of a saved one. */
	let target = $derived.by((): 'new' | number | null => {
		const id = $page.params.id ?? '';
		if (id === 'new') return 'new';
		return /^[1-9]\d*$/.test(id) ? Number(id) : null;
	});
	let accountId = $derived($authState.user?.id ?? null);
	// The app opened without reaching the server, and the browser still says
	// there is no network. `offline` alone stays set until the app is loaded
	// again, which would lock the editor long after the connection is back.
	let offline = $derived($authState.offline && !$online);
</script>

{#if target !== null && accountId !== null}
	<PlanEditor {target} {accountId} {offline} />
{:else}
	<div class="page">
		<PageHero kicker="► Plans" slim>
			{#snippet title()}Edit plan{/snippet}
		</PageHero>
		<p class="hint">
			{target === null ? 'This address names no plan.' : 'Sign in to edit your plans.'}
			<a href={PLANS}>Back to your plans</a>
		</p>
	</div>
{/if}

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.hint {
		margin: 0 4px;
		font: 500 13px/1.4 'Onest';
		color: var(--ink-soft);
	}
</style>
