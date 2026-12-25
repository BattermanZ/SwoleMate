<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import { auth } from '$lib/auth';
	import SessionList from '$lib/components/history/SessionList.svelte';
	import LoadFailure from '$lib/components/shell/LoadFailure.svelte';
	import { Btn, Card, PageHero } from '$lib/components/ui';
	import { filtersOn, noFilters, type HistoryFilters } from '$lib/history/filters';
	import { reloading } from '$lib/reloading.svelte';
	import type { Workout } from '$lib/types';
	import type { HistoryData } from './+layout';

	/**
	 * History: the list of sessions, and the open one. A computer shows both
	 * side by side, a phone one at a time. The list stays while sessions open
	 * and close, and keeps its filters and its place.
	 */
	interface Props {
		data: HistoryData;
		children: Snippet;
	}
	let { data, children }: Props = $props();

	/** The number in the address of an open session, and null on the list alone. */
	let openId = $derived(page.params.id === undefined ? null : Number(page.params.id));
	let filters = $state<HistoryFilters>(noFilters());
	const reload = reloading(() => data.answeredAt);

	// A list that was here stays when asking for it again fails.
	let shown: Workout[] | null = null;
	let sessions = $derived((shown = data.sessions ?? shown));

	// Back from the page of an exercise finds the search as it was. Once the
	// person has searched or filtered here, Back from one session to another
	// changes nothing in it.
	const authState = auth.state;
	let used = false;
	$effect(() => {
		if (filters.query || filtersOn(filters) > 0) used = true;
	});
	export const snapshot = {
		capture: () => ({ account: $authState.user?.id, filters: $state.snapshot(filters) }),
		restore: (left: { account?: number; filters: HistoryFilters }) => {
			if (used || left.account !== $authState.user?.id) return;
			filters = left.filters;
			void tick().then(showOpenRow);
		}
	};

	let pane = $state<HTMLElement | null>(null);
	/** The hero pushes the end of the pane this far below the window, until the page scrolls. */
	const BELOW_WINDOW = 100;

	/** Beside its session the list scrolls by itself, and its row is brought into it. */
	function showOpenRow() {
		const row = pane?.querySelector('[aria-current="page"]')?.getBoundingClientRect();
		if (!pane || !row) return;
		const seen = pane.getBoundingClientRect();
		if (row.top < seen.top || row.bottom > seen.bottom - BELOW_WINDOW) {
			pane.scrollTop += row.top - seen.top - (seen.height - row.height) / 2;
		}
	}

	// When another session opens, its row comes with the list, or its times are
	// changed. A new list alone leaves the pane where the person scrolled it.
	let openRow = $derived.by(() => {
		const open = sessions?.find(({ id }) => id === openId);
		return open ? `${open.id} ${open.start_time}` : null;
	});
	$effect(() => {
		if (openRow) showOpenRow();
	});
</script>

<div class="page">
	<PageHero kicker="► History" slim>
		{#snippet title()}Past <em>sessions.</em>{/snippet}
	</PageHero>
	<div class="columns" class:open={openId !== null}>
		<div class="pane" bind:this={pane}>
			{#if data.sessions === null && !(sessions && reload.loading)}
				<Card><LoadFailure what="Your sessions" {reload} /></Card>
			{/if}
			{#if sessions?.length === 0}
				<Card>
					<div class="none">
						<h2>No sessions yet</h2>
						<p>A session shows here from the moment you start it.</p>
						<Btn variant="primary" href="/">Go to Today</Btn>
					</div>
				</Card>
			{:else if sessions}
				<SessionList {sessions} {openId} bind:filters />
			{/if}
		</div>
		<div class="detail">{@render children()}</div>
	</div>
</div>

<style>
	.page,
	.pane,
	.detail {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
	}
	.columns:not(.open) .detail,
	.columns.open .pane {
		display: none;
	}
	@media (min-width: 1024px) {
		.columns.open {
			display: grid;
			grid-template-columns: minmax(300px, 380px) minmax(0, 1fr);
			align-items: start;
			gap: 18px;
		}
		.columns.open .pane {
			display: flex;
			position: sticky;
			top: 24px;
			max-height: calc(100dvh - 48px);
			overflow-y: auto;
			/* Room for the ring around a field, which the pane would cut off. */
			padding: 3px;
			margin: -3px;
		}
	}
	p {
		margin: 0;
		font: 500 13px/1.45 'Onest';
		color: var(--ink-soft);
	}
	.none {
		padding: 12px 0;
		text-align: center;
	}
	.none h2 {
		margin: 0;
		font: 800 17px/1.2 'Onest';
	}
	.none p {
		margin: 6px auto 14px;
	}
</style>
