<script lang="ts">
	import SessionDetail from '$lib/components/history/SessionDetail.svelte';
	import LoadFailure from '$lib/components/shell/LoadFailure.svelte';
	import { Btn, Card } from '$lib/components/ui';
	import { reloading } from '$lib/reloading.svelte';
	import type { SessionPageData } from './+page';

	/** The open session. The layout draws the list beside it on a computer. */
	interface Props {
		data: SessionPageData;
	}
	let { data }: Props = $props();

	const reload = reloading(() => data.failedAt);

	// A session that was here stays when asking for it again fails.
	let shown: SessionPageData['session'] = null;
	let session = $derived.by(() => {
		const kept = data.state === 'failed' && shown?.id === data.id ? shown : null;
		return (shown = data.session ?? kept);
	});
</script>

<div class="back"><Btn variant="soft" size="sm" href="/workouts">← All sessions</Btn></div>

{#if data.state === 'failed' && !(session && reload.loading)}
	<Card><LoadFailure what="This session" {reload} /></Card>
{/if}
{#if session}
	{#key session.id}
		<SessionDetail {session} />
	{/key}
{:else if data.state === 'unknown'}
	<Card><p><b>No such session.</b> It may have been deleted.</p></Card>
{/if}

<style>
	.back {
		display: flex;
	}
	@media (min-width: 1024px) {
		.back {
			display: none;
		}
	}
	p {
		margin: 0;
		font: 500 13px/1.45 'Onest';
		color: var(--ink-soft);
	}
	p b {
		color: var(--ink);
	}
</style>
