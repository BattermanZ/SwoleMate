<script lang="ts">
	import ExerciseRow from '$lib/components/progress/ExerciseRow.svelte';
	import LastThirtyDays from '$lib/components/progress/LastThirtyDays.svelte';
	import NewBests from '$lib/components/progress/NewBests.svelte';
	import ProgressHeading from '$lib/components/progress/ProgressHeading.svelte';
	import SessionsPerMonth from '$lib/components/progress/SessionsPerMonth.svelte';
	import TrainingCalendar from '$lib/components/progress/TrainingCalendar.svelte';
	import PageMessage from '$lib/components/shell/PageMessage.svelte';
	import { Btn, Card, PageHero, SegmentedTabs } from '$lib/components/ui';
	import { progressFigures } from '$lib/progress/figures';
	import { reloading } from '$lib/reloading.svelte';
	import type { ProgressPageData } from './+page';

	/** "Am I getting stronger?": every exercise with its trend, and the sessions in short. */
	interface Props {
		data: ProgressPageData;
	}
	let { data }: Props = $props();

	const TABS = [
		{ id: 'exercises' as const, label: 'Exercises' },
		{ id: 'overview' as const, label: 'Overview' }
	];
	// A phone shows one of the two. A computer shows both side by side.
	let tab = $state<(typeof TABS)[number]['id']>('exercises');

	let figures = $derived(
		data.progress ? progressFigures(data.progress.sessions, Date.now()) : null
	);
	const reload = reloading(() => data.answeredAt);
</script>

{#if data.progress && figures && figures.total > 0}
	{@const { exercises, new_bests } = data.progress.list}
	<div class="page">
		<ProgressHeading {figures} />
		<div class="tabs">
			<SegmentedTabs items={TABS} bind:selected={tab} aria-label="Progress sections" />
		</div>
		<div class="two-col">
			<section class="col" class:other={tab !== 'exercises'} aria-labelledby="your-exercises">
				<h2 id="your-exercises">Your exercises · {exercises.length}</h2>
				{#if exercises.length > 0}
					<ul>
						{#each exercises as exercise (exercise.name)}
							<li><ExerciseRow {exercise} /></li>
						{/each}
					</ul>
					<p class="rule">
						A trend compares the best set of your last three sessions of an exercise with the best
						of the three before. Heaviest weight counts first, then reps. Without weight it is reps,
						and for holds it is seconds.
					</p>
				{:else}
					<p class="rule">
						An exercise shows here once a session with at least one set of it has ended.
					</p>
				{/if}
			</section>
			<div class="col" class:other={tab !== 'overview'}>
				<TrainingCalendar days={figures.calendar} />
				<LastThirtyDays
					last={figures.last30}
					before={figures.before}
					daysTrained={figures.daysTrained}
				/>
				<NewBests bests={new_bests} />
				<SessionsPerMonth months={figures.months} />
			</div>
		</div>
	</div>
{:else if data.progress}
	<div class="page">
		<PageHero kicker="► Progress">
			{#snippet title()}Nothing to chart <em>yet.</em>{/snippet}
			{#snippet sub()}
				Your exercises show up here after your first session, each with its own trend.
			{/snippet}
		</PageHero>
		<Card>
			<div class="empty">
				<h2>Log a first session</h2>
				<p>
					One session is enough to list your exercises. A trend needs four sessions of the same
					exercise.
				</p>
				<Btn variant="primary" href="/">Go to Today</Btn>
			</div>
		</Card>
	</div>
{:else}
	<PageMessage kicker="► Progress" heading="Progress">
		{#if reload.loading}
			<p>Loading…</p>
		{:else}
			<p role="alert">
				<b>This page could not be loaded.</b> Check the connection, then try again.
			</p>
		{/if}
		{#snippet actions()}
			<Btn variant="primary" size="sm" disabled={reload.asked} onclick={reload.tryAgain}>
				Try again
			</Btn>
		{/snippet}
	</PageMessage>
{/if}

<style>
	.page,
	.two-col,
	.col {
		display: flex;
		flex-direction: column;
		gap: 14px;
		min-width: 0;
	}
	.other {
		display: none;
	}
	@media (min-width: 1024px) {
		.tabs {
			display: none;
		}
		.two-col {
			display: grid;
			grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
			align-items: start;
			gap: 18px;
		}
		.other {
			display: flex;
		}
	}
	#your-exercises {
		margin: 10px 4px 0;
		font: 700 10px/1 'Onest';
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.rule {
		margin: 0 4px;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.empty {
		padding: 12px 0;
		text-align: center;
	}
	.empty h2 {
		margin: 0;
		font: 800 17px/1.2 'Onest';
	}
	.empty p {
		margin: 6px auto 14px;
		max-width: 34ch;
		font: 500 13px/1.45 'Onest';
		color: var(--ink-soft);
	}
</style>
