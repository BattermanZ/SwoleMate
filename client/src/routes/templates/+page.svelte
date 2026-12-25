<script lang="ts">
	import { goto } from '$app/navigation';
	import { auth } from '$lib/auth';
	import DraftQuestion from '$lib/components/plans/DraftQuestion.svelte';
	import { Btn, PageHero } from '$lib/components/ui';
	import { MERGE_PLANS, draftAddress, planAddress } from '$lib/plans/address';
	import { exercisesText, holdsWork, type PlanDraft } from '$lib/plans/draft';
	import { dropDraft, readDraft } from '$lib/plans/draftStore';
	import type { ListedPlans } from '$lib/plans/loadPlans';
	import { isNetworkFailure } from '$lib/today/controller/utils';
	import { dayLabel } from '$lib/today/format';
	import { planStartFor, startPlanSession, type PlanStart } from '$lib/today/planStart';
	import type { WorkoutTemplate } from '$lib/types';

	interface Props {
		data: ListedPlans;
	}
	let { data }: Props = $props();

	const authState = auth.state;
	let plans = $derived(data.templates);
	let offline = $derived($authState.offline);

	let error = $state<string | null>(null);
	let startingId = $state<number | null>(null);
	// A start whose answer never came, kept to be sent again as the same start.
	let unansweredStart: PlanStart | null = null;

	// The plan the person asked for while unsaved work on another one is kept.
	let asking = $state<{ draft: PlanDraft; planId: number | null; name: string } | null>(null);

	/** How many exercises, then how often and when the plan was last used. */
	function lineOf(plan: WorkoutTemplate): string {
		const count = exercisesText(plan.exercise_count);
		// A plan no session recorded says nothing: sessions from before the app
		// kept the plan of a session are not counted, so "never used" could lie.
		if (!plan.times_used || !plan.last_used_at) return count;
		const times = plan.times_used === 1 ? 'used once' : `used ${plan.times_used} times`;
		return `${count} · ${times} · last ${dayLabel(new Date(plan.last_used_at))}`;
	}

	/**
	 * Opens the editor on a plan, or on a new one. Unsaved work on another plan
	 * is asked about first. The draft of this same plan just opens: it is that
	 * plan, with the changes still to save.
	 */
	function open(planId: number | null, name: string, event?: MouseEvent) {
		// A click that asks for a new tab or window is the browser's: the editor
		// there asks about unsaved work itself.
		if (
			event &&
			(event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
		) {
			return;
		}
		event?.preventDefault();
		const accountId = $authState.user?.id;
		const draft = accountId == null ? null : readDraft(accountId);
		const sameSavedPlan = planId !== null && draft?.saved?.id === planId;
		if (draft && holdsWork(draft) && !sameSavedPlan) {
			asking = { draft, planId, name };
			return;
		}
		void goto(planAddress(planId));
	}

	function resume() {
		if (!asking) return;
		const { draft, planId } = asking;
		asking = null;
		// The draft asked about can be gone by now, saved by an answer that came
		// late. There is nothing to resume: on to the plan that was asked for.
		const accountId = $authState.user?.id;
		const still = accountId == null ? null : readDraft(accountId);
		void goto(still?.draftId === draft.draftId ? draftAddress(draft) : planAddress(planId));
	}

	function discardAndContinue() {
		const accountId = $authState.user?.id;
		if (!asking || accountId == null) return;
		dropDraft(accountId, asking.draft.draftId);
		const address = planAddress(asking.planId);
		asking = null;
		void goto(address);
	}

	async function start(plan: WorkoutTemplate) {
		startingId = plan.id;
		error = null;
		try {
			// The same start as Today's picker. Today then shows the session with
			// the plan's next exercises.
			const planStart = planStartFor(plan.id, unansweredStart);
			unansweredStart = planStart;
			await startPlanSession(planStart.planId, planStart.startIso, planStart.key);
			unansweredStart = null;
			await goto('/');
		} catch (e) {
			if (!isNetworkFailure(e)) unansweredStart = null;
			error = e instanceof Error ? e.message : 'The session could not be started.';
		} finally {
			startingId = null;
		}
	}
</script>

<div class="page">
	<PageHero kicker="► Plans" slim>
		{#snippet title()}Repeatable <em>workouts.</em>{/snippet}
		{#snippet actions()}
			<Btn variant="primary" size="sm" onclick={() => open(null, '')}>+ New plan</Btn>
			<Btn variant="on-deep" size="sm" href={MERGE_PLANS}>Merge plans</Btn>
		{/snippet}
	</PageHero>

	{#if error}
		<div class="notice bad" role="alert">{error}</div>
	{/if}

	{#if data.failed}
		<div class="notice bad" role="alert">
			<b>Your plans could not be loaded.</b> Check the connection, then open this page again.
		</div>
	{:else if plans.length === 0}
		<p class="hint">No plan yet. “New plan” makes your first one.</p>
	{:else}
		<div class="list">
			{#each plans as plan (plan.id)}
				<div class="row">
					<a class="grow" href={planAddress(plan.id)} onclick={(e) => open(plan.id, plan.name, e)}>
						<div class="t">{plan.name}</div>
						<div class="s">{lineOf(plan)}</div>
					</a>
					<Btn
						variant="soft"
						size="sm"
						aria-label="Start {plan.name}"
						disabled={offline || startingId !== null}
						onclick={() => start(plan)}
					>
						{startingId === plan.id ? 'Starting…' : 'Start'}
					</Btn>
				</div>
			{/each}
		</div>
	{/if}

	<p class="hint">
		Tap a plan to edit it. To make one from a workout, open the session in History and choose “Save
		as plan”.
	</p>
</div>

{#if asking}
	<DraftQuestion
		draft={asking.draft}
		continueLabel={asking.planId === null
			? 'Discard it and start a new plan'
			: `Discard it and open ${asking.name}`}
		onresume={resume}
		ondiscard={discardAndContinue}
		oncancel={() => (asking = null)}
	/>
{/if}

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	@media (min-width: 1024px) {
		.list {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 14px 16px;
	}
	.grow {
		flex: 1;
		min-width: 0;
		color: inherit;
		text-decoration: none;
	}
	.t {
		font: 800 15px/1.2 'Onest';
		letter-spacing: -0.01em;
		overflow-wrap: anywhere;
	}
	.s {
		margin-top: 4px;
		font: 500 12px/1.35 'Onest';
		color: var(--ink-soft);
	}
	.hint {
		margin: 0 4px;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.notice {
		border-radius: 14px;
		padding: 12px 14px;
		font: 600 13px/1.4 'Onest';
		color: var(--ink-2);
		background: color-mix(in oklab, var(--clay) 10%, var(--card));
		border: 1px solid color-mix(in oklab, var(--clay) 35%, var(--line));
	}
	.notice b {
		color: var(--ink);
	}
</style>
