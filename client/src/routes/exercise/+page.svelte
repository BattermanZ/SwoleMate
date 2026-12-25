<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { navigating } from '$app/state';
	import BestSetChart from '$lib/components/exercise/BestSetChart.svelte';
	import ExerciseMessage from '$lib/components/exercise/ExerciseMessage.svelte';
	import ExerciseSessions from '$lib/components/exercise/ExerciseSessions.svelte';
	import { Btn, Card, MetricTile, PageHero } from '$lib/components/ui';
	import { CHART_SESSIONS } from '$lib/exercises/bestSetLine';
	import { sessionsText, trendWords } from '$lib/exercises/trend';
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

	let trying = $state(false);
	async function tryAgain() {
		trying = true;
		try {
			await invalidateAll();
		} finally {
			trying = false;
		}
	}

	// SvelteKit loads a page when the pointer rests on its link, and hands a
	// failure from then to the tap that comes later, when the connection may be
	// back. Such a failure is asked about again before it is shown, a moment
	// after the page has come: SvelteKit drops the end of its own work, such as
	// the scroll to the top, when it is asked during it.
	const OLD_MS = 2000;
	const MOMENT_MS = 50;
	let old = $derived(data.state === 'failed' && Date.now() - (data.failedAt ?? 0) > OLD_MS);
	$effect(() => {
		if (!old) return;
		const soon = setTimeout(() => {
			// Asking now would take the place of a page the person has tapped since.
			if (!navigating.to) void tryAgain();
		}, MOMENT_MS);
		return () => clearTimeout(soon);
	});
</script>

{#if exercise?.tracked && exercise.best && exercise.latest}
	{@const trend = trendWords(exercise)}
	<div class="page">
		<PageHero kicker="► Exercise" slim>
			{#snippet title()}<span class="name">{exercise.name}</span>{/snippet}
			{#snippet sub()}{subOf(exercise)}{/snippet}
		</PageHero>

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
	<ExerciseMessage heading={exercise.name} sub={subOf(exercise)}>
		<p>A session shows here once it has ended with at least one set of this exercise.</p>
	</ExerciseMessage>
{:else if data.state === 'on-device'}
	<ExerciseMessage heading={data.name ?? data.asked} sub="Not sent to the server yet">
		<p>
			The session with this exercise is still on this device. It shows here once it has ended and
			been sent.
		</p>
	</ExerciseMessage>
{:else if data.state === 'failed'}
	<ExerciseMessage heading="Exercise">
		{#if trying || old}
			<p>Loading…</p>
		{:else}
			<p role="alert">
				<b>This page could not be loaded.</b> Check the connection, then try again.
			</p>
		{/if}
		{#snippet actions()}
			<Btn variant="primary" size="sm" disabled={trying} onclick={tryAgain}>Try again</Btn>
			<Btn variant="soft" size="sm" href="/progress">Back to Progress</Btn>
		{/snippet}
	</ExerciseMessage>
{:else}
	<ExerciseMessage heading="No such exercise.">
		<p>
			{data.asked.trim()
				? `Nothing is logged under “${data.asked.trim()}”.`
				: 'This address names no exercise.'}
		</p>
		{#snippet actions()}
			<Btn variant="soft" size="sm" href="/progress">Back to Progress</Btn>
		{/snippet}
	</ExerciseMessage>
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
