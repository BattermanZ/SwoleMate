<script lang="ts">
	import { Btn, Card } from '$lib/components/ui';
	import { sessionsText } from '$lib/exercises/trend';
	import {
		filterSessions,
		filtersOn,
		groupByMonth,
		noFilters,
		type HistoryFilters
	} from '$lib/history/filters';
	import { summariseSessions } from '$lib/sessions/facts';
	import type { Workout } from '$lib/types';
	import SessionRow from './SessionRow.svelte';

	/** The figures, the search, the filters and the sessions. */
	interface Props {
		sessions: Workout[];
		/** The session whose page is shown beside the list. */
		openId: number | null;
		filters: HistoryFilters;
	}
	let { sessions, openId, filters = $bindable() }: Props = $props();

	let panelOpen = $state(false);

	// Of every session, whatever the filters leave: the figures of Progress.
	let figures = $derived(summariseSessions(sessions, Date.now()));
	let listed = $derived(filterSessions(sessions, filters, Date.now()));
	let groups = $derived(groupByMonth(listed, filters.sort));
	let filterCount = $derived(filtersOn(filters));
	let query = $derived(filters.query.trim());
</script>

<div class="figures">
	<span><b>{figures.total}</b> {figures.total === 1 ? 'session' : 'sessions'}</span>
	<span><b>{figures.last30}</b> in the last 30 days</span>
	{#if figures.averageMinutes !== null}
		<span><b>{figures.averageMinutes} min</b> on average</span>
	{/if}
</div>

<div class="search">
	<input
		type="search"
		aria-label="Search sessions"
		placeholder="Search notes, exercises, dates…"
		autocomplete="off"
		bind:value={filters.query}
	/>
	<button
		type="button"
		class:on={panelOpen || filterCount > 0}
		aria-expanded={panelOpen}
		onclick={() => (panelOpen = !panelOpen)}
	>
		Filters{filterCount > 0 ? ` · ${filterCount}` : ''}
	</button>
</div>

{#if panelOpen}
	<div class="panel" class:narrow={openId !== null}>
		<label>
			<span>Date range</span>
			<select bind:value={filters.range}>
				<option value="all">All time</option>
				<option value="30d">Last 30 days</option>
				<option value="90d">Last 90 days</option>
				<option value="365d">Last year</option>
				<option value="custom">Custom…</option>
			</select>
		</label>
		{#if filters.range === 'custom'}
			<label>
				<span>From</span>
				<input type="date" bind:value={filters.from} />
			</label>
			<label>
				<span>To</span>
				<input type="date" bind:value={filters.to} />
			</label>
		{/if}
		<label>
			<span>How it felt</span>
			<select bind:value={filters.feel}>
				<option value="all">Any</option>
				<option value="😊">Good</option>
				<option value="😐">Okay</option>
				<option value="😞">Rough</option>
			</select>
		</label>
		<label>
			<span>Sort</span>
			<select bind:value={filters.sort}>
				<option value="newest">Newest first</option>
				<option value="oldest">Oldest first</option>
				<option value="longest">Longest first</option>
				<option value="shortest">Shortest first</option>
			</select>
		</label>
		{#if filterCount > 0}
			<div class="full">
				<Btn
					variant="soft"
					size="sm"
					block
					onclick={() => (filters = { ...noFilters(), query: filters.query })}
				>
					Clear filters
				</Btn>
			</div>
		{/if}
	</div>
{/if}

{#if listed.length > 0}
	{#if query || filterCount > 0}
		<div class="count">{listed.length} of {sessionsText(sessions.length)}</div>
	{/if}
	<div class="list">
		{#each groups as group (group.month)}
			{#if group.month}<h2>{group.month}</h2>{/if}
			{#each group.sessions as session (session.id)}
				<SessionRow {session} open={session.id === openId} underMonth={group.month !== null} />
			{/each}
		{/each}
	</div>
{:else}
	<Card>
		<div class="empty">
			<h2>Nothing matches {query ? `“${query}”` : 'these filters'}</h2>
			<p>The search looks in notes, exercise names, plan names and dates.</p>
			<Btn variant="soft" onclick={() => (filters = noFilters())}>Clear search and filters</Btn>
		</div>
	</Card>
{/if}

<style>
	.figures {
		display: flex;
		flex-wrap: wrap;
		gap: 14px;
		padding: 0 4px;
		font: 600 12px/1.3 'Onest';
		color: var(--ink-soft);
	}
	.figures b {
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		color: var(--ink);
	}
	.search {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	input,
	select {
		width: 100%;
		min-width: 0;
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 10px;
		padding: 10px 12px;
		font: 500 14px/1.2 'Onest';
		color: var(--ink);
		outline: 0;
	}
	input:focus,
	select:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}
	.search input {
		flex: 1;
		border-radius: 999px;
		padding: 11px 16px;
		background: var(--card);
		appearance: none;
	}
	.search button {
		flex: none;
		border: 0;
		border-radius: 999px;
		padding: 7px 12px;
		background: var(--bg-2);
		color: var(--ink-2);
		font: 700 12px/1 'Onest';
		cursor: pointer;
		position: relative;
	}
	/* As easy to tap as the field beside it is high. */
	.search button::after {
		content: '';
		position: absolute;
		inset: -9px -4px;
	}
	.search button.on {
		background: var(--ink);
		color: var(--card);
	}
	.panel {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 18px;
		padding: 14px;
	}
	.panel label {
		min-width: 0;
	}
	.panel label span {
		display: block;
		margin-bottom: 6px;
		font: 700 10px/1 'Onest';
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}
	.full {
		grid-column: 1 / -1;
	}
	@media (min-width: 1024px) {
		.panel:not(.narrow) {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.count {
		padding: 0 4px;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.list h2 {
		margin: 10px 4px 0;
		font: 700 10px/1 'Onest';
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}
	.empty {
		padding: 12px 0;
		text-align: center;
	}
	.empty h2 {
		margin: 0;
		font: 800 17px/1.2 'Onest';
		overflow-wrap: anywhere;
	}
	.empty p {
		margin: 6px auto 14px;
		max-width: 34ch;
		font: 500 13px/1.45 'Onest';
		color: var(--ink-soft);
	}
</style>
