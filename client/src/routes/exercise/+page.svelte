<script lang="ts">
	import ChangeName from '$lib/components/exercise/ChangeName.svelte';
	let mode = $state('');
	import BestSetChart from '$lib/components/exercise/BestSetChart.svelte';
	import ExerciseSessions from '$lib/components/exercise/ExerciseSessions.svelte';
	import LoadFailure from '$lib/components/shell/LoadFailure.svelte';
	import PageMessage from '$lib/components/shell/PageMessage.svelte';
	import { Btn, Card, MetricTile, PageHero } from '$lib/components/ui';
	import { CHART_SESSIONS } from '$lib/exercises/bestSetLine';
	import { sessionsText, trendWords } from '$lib/exercises/trend';
	import { reloading } from '$lib/reloading.svelte';
	import { dayAndYearLabel } from '$lib/today/format';
	import { standingSetText } from '$lib/today/standing';
	import type { ExercisePage } from '$lib/types';
	import type { ExercisePageData } from './+page';

	/** Everything about one exercise. The server works out every figure. */
	interface Props {
		data: ExercisePageData;
	}
	let { data }: Props = $props();

	let exercise = $derived(data.exercise);

	function subOf(shown: ExercisePage): string {
		const since = shown.since
			? `${sessionsText(shown.sessions)} since ${dayAndYearLabel(new Date(shown.since))}`
			: 'No finished session yet';
		return `${since} · in ${shown.plans} ${shown.plans === 1 ? 'plan' : 'plans'}`;
	}

	/** Sessions from before the exercise changed what it tracks. */
	function leftOutText(count: number): string {
		return `${sessionsText(count)} tracked something else and ${count === 1 ? 'is' : 'are'} not in the figures above.`;
	}

	const reload = reloading(() => data.failedAt);
</script>

{#snippet buttons()}<Btn variant="on-deep" size="sm" onclick={() => (mode = 'rename')}>Rename</Btn
	><Btn variant="on-deep" size="sm" onclick={() => (mode = 'merge')}>Merge into another</Btn
	>{/snippet}
{#if exercise?.tracked && exercise.best && exercise.latest}
	{@const trend = trendWords(exercise)}
	<div class="page">
		<PageHero kicker="► Exercise" slim actions={buttons}>
			{#snippet title()}<span class="name">{exercise.name}</span>{/snippet}
			{#snippet sub()}{subOf(exercise)}{/snippet}
		</PageHero>
		{#key exercise.name}<ChangeName name={exercise.name} bind:mode />{/key}

		<div class="tiles">
			<MetricTile
				label="Best set"
				compact
				value={standingSetText(exercise.best, exercise.tracked)}
			/>
			<MetricTile label="Trend" compact rail="sage" value={trend.label} delta={trend.detail} />
			<MetricTile
				label="In a row"
				compact
				rail="warn"
				value={String(exercise.streak)}
				delta="at {standingSetText(exercise.latest, exercise.tracked)}"
			/>
		</div>

		<div class="two-col">
			<Card>
				{#snippet title()}
					Best set <em>
						{exercise.compared > CHART_SESSIONS ? `last ${CHART_SESSIONS} sessions` : 'per session'}
					</em>
				{/snippet}
				<BestSetChart history={exercise.history} tracked={exercise.tracked} />
				{#if exercise.one_rep_max_kg !== null}
					<p class="lede">
						Estimated one-rep max: <b>{exercise.one_rep_max_kg} kg</b>, from your best set.
					</p>
				{/if}
				{#if exercise.compared < exercise.sessions}
					<p class="lede">{leftOutText(exercise.sessions - exercise.compared)}</p>
				{/if}
			</Card>
			<ExerciseSessions history={exercise.history} />
		</div>
	</div>
{:else if exercise}
	<PageMessage kicker="► Exercise" heading={exercise.name} sub={subOf(exercise)}>
		{#snippet actions()}<Btn onclick={() => (mode = 'rename')}>Rename</Btn><Btn
				onclick={() => (mode = 'merge')}>Merge into another</Btn
			>{/snippet}
		{#key exercise.name}<ChangeName name={exercise.name} bind:mode />{/key}
		<p>A session shows here once it has ended with at least one set of this exercise.</p>
	</PageMessage>
{:else if data.state === 'on-device'}
	<PageMessage
		kicker="► Exercise"
		heading={data.name ?? data.asked}
		sub="Not sent to the server yet"
	>
		<p>
			The session with this exercise is still on this device. It shows here once it has ended and
			been sent.
		</p>
	</PageMessage>
{:else if data.state === 'failed'}
	<PageMessage kicker="► Exercise" heading="Exercise">
		<LoadFailure what="This page" {reload}>
			<Btn variant="soft" size="sm" href="/progress">Back to Progress</Btn>
		</LoadFailure>
	</PageMessage>
{:else}
	<PageMessage kicker="► Exercise" heading="No such exercise.">
		<p>
			{data.asked.trim()
				? `Nothing is logged under “${data.asked.trim()}”.`
				: 'This address names no exercise.'}
		</p>
		{#snippet actions()}
			<Btn variant="soft" size="sm" href="/progress">Back to Progress</Btn>
		{/snippet}
	</PageMessage>
{/if}

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.name {
		overflow-wrap: anywhere;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}
	.two-col {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		gap: 14px;
	}
	@media (min-width: 1024px) {
		.two-col {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 18px;
		}
	}
	.lede {
		margin: 4px 0 0;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
</style>
