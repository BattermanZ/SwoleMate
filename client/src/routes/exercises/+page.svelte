<script lang="ts">
	import { onMount } from 'svelte';
	import { exerciseDirectory, type ExerciseEntry } from '$lib/api';
	import { PageHero, Btn, Card } from '$lib/components/ui';
	import { exerciseAddress } from '$lib/exercises/address';
	import { likelyTwin, nameKey } from '$lib/exercises/names';
	import { sessionsText } from '$lib/exercises/trend';
	import { dayAndYearLabel } from '$lib/today/format';
	let entries = $state<ExerciseEntry[]>([]);
	let query = $state('');
	let message = $state('Loading…');
	async function load() {
		try {
			entries = (await exerciseDirectory()).sort((a, b) => a.name.localeCompare(b.name));
			message = '';
		} catch {
			message = 'Could not load exercises.';
		}
	}
	onMount(() => {
		void load();
	});
</script>

<div class="page">
	<PageHero kicker="► More · Exercises" slim>
		{#snippet title()}Your <em>exercise names.</em>{/snippet}
		{#snippet sub()}Rename one, or merge two that are the same thing.{/snippet}
	</PageHero>
	<input
		placeholder="Search your exercises…"
		aria-label="Search your exercises"
		bind:value={query}
	/>
	{#if message}
		<p>{message}</p>
		{#if message !== 'Loading…'}<Btn onclick={load}>Try again</Btn>{/if}
	{:else}
		<div class="list">
			{#each entries.filter((e) => nameKey(e.name).includes(nameKey(query))) as entry}
				{@const twin = likelyTwin(entry.name, entries)}
				<a href={exerciseAddress(entry.name)}
					><div>
						{entry.name}<small
							>{sessionsText(entry.sessions)}{#if entry.last}
								· last {dayAndYearLabel(new Date(entry.last))}{/if}</small
						>
					</div>
					{#if twin}<span>Same as {twin}?</span>{/if}→</a
				>
			{:else}
				<Card
					><h3>No exercise called “{query}”</h3>
					<p>Names come from what you log. Check the spelling, or clear the search.</p>
					<Btn onclick={() => (query = '')}>Clear search</Btn></Card
				>
			{/each}
		</div>
	{/if}
</div>

<style>
	.page,
	.list {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 14px;
		overflow-wrap: anywhere;
	}
	.list {
		gap: 8px;
	}
	input,
	a {
		width: 100%;
		min-width: 0;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 14px 16px;
		color: inherit;
		font: 500 16px Onest;
	}
	a {
		display: flex;
		align-items: center;
		gap: 12px;
		text-decoration: none;
		font: 800 15px/1.2 Onest;
		letter-spacing: -0.01em;
	}
	a div {
		flex: 1;
	}
	small {
		display: block;
		margin-top: 4px;
		font: 500 12px/1.35 Onest;
		color: var(--ink-soft);
	}
	span {
		font: 700 12px Onest;
		background: color-mix(in oklab, var(--warn) 22%, var(--card));
		color: var(--warn);
		padding: 5px 8px;
		border-radius: 12px;
		max-width: 45%;
	}
	@media (min-width: 960px) {
		.list {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
