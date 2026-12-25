<script lang="ts">
	import { beforeNavigate, goto } from '$app/navigation';
	import { onDestroy, tick } from 'svelte';
	import { getWorkoutTemplate, isApiError } from '$lib/api';
	import { auth } from '$lib/auth';
	import SaveBar from '$lib/components/plans/SaveBar.svelte';
	import StartDraft from '$lib/components/plans/StartDraft.svelte';
	import { Btn, Card, PageHero } from '$lib/components/ui';
	import { PLANS } from '$lib/plans/address';
	import { MOST_EXERCISES, exercisesText, savedPlanOf } from '$lib/plans/draft';
	import type { ListedPlans } from '$lib/plans/loadPlans';
	import { mergeOfPlans } from '$lib/plans/madeFrom';
	import { focusArrow } from '$lib/plans/moveFocus';
	import { ANOTHER_ACCOUNT, anotherAccountThan, whyOf } from '$lib/plans/requests';
	import type { WorkoutTemplate, WorkoutTemplateDetail } from '$lib/types';

	/**
	 * Picks the plans to merge and their order, then opens the editor on an
	 * unsaved plan with the exercises of all of them. The picked plans are only
	 * read.
	 */
	interface Props {
		data: ListedPlans;
	}
	let { data }: Props = $props();

	const authState = auth.state;
	let accountId = $derived($authState.user?.id ?? null);

	/** The plans as listed, corrected by what reading them again shows. */
	let plans = $derived(data.templates);
	/** The ids of the picked plans, in the order of the merge. */
	let picked = $state<number[]>([]);
	let chosen = $derived(
		picked
			.map((id) => plans.find((plan) => plan.id === id))
			.filter((plan): plan is WorkoutTemplate => plan !== undefined)
	);
	let total = $derived(chosen.reduce((sum, plan) => sum + plan.exercise_count, 0));
	let over = $derived(total - MOST_EXERCISES);
	let enough = $derived(chosen.length >= 2);

	let reading = $state(false);
	let notice = $state<{ strong: string; text: string } | null>(null);
	let noticeEl = $state<HTMLElement | null>(null);
	let starter = $state<StartDraft | null>(null);

	/**
	 * The person left, or another page is on its way: the plans that are being
	 * read make nothing any more, and move the person nowhere.
	 */
	let away = false;
	beforeNavigate((navigation) => {
		if (!navigation.willUnload) away = true;
	});
	onDestroy(() => (away = true));

	function pick(id: number) {
		notice = null;
		picked = picked.includes(id) ? picked.filter((one) => one !== id) : [...picked, id];
	}

	async function move(id: number, by: -1 | 1) {
		const from = picked.indexOf(id);
		const next = picked.filter((one) => one !== id);
		next.splice(from + by, 0, id);
		picked = next;
		await tick();
		focusArrow(String(id), by);
	}

	async function say(strong: string, text: string) {
		notice = { strong, text };
		await tick();
		noticeEl?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
	}

	/** The plan as the server holds it now, or `null` when it is gone. */
	async function readPlan(id: number): Promise<WorkoutTemplateDetail | null> {
		try {
			return await getWorkoutTemplate(id);
		} catch (e) {
			if (isApiError(e) && e.status === 404) return null;
			throw e;
		}
	}

	async function toEditor() {
		if (!enough || reading || accountId === null) return;
		if (anotherAccountThan(accountId)) {
			void say(ANOTHER_ACCOUNT, 'Nothing was merged.');
			return;
		}
		reading = true;
		notice = null;
		away = false;
		const asked = chosen;
		try {
			const read = await Promise.all(asked.map((plan) => readPlan(plan.id)));
			if (away) return;
			const news = correctTheList(asked, read);
			if (news) {
				void say(news.strong, news.text);
				return;
			}
			const sources = read.filter((plan) => plan !== null);
			void starter?.start(mergeOfPlans(sources.map((plan) => savedPlanOf(plan).content)));
		} catch (e) {
			if (!away) void say('The plans could not be read.', whyOf(e));
		} finally {
			reading = false;
		}
	}

	/**
	 * Corrects the page when a plan it lists was deleted, or holds another
	 * number of exercises by now, and says so. The person sees the count of
	 * what the editor will show before going on.
	 */
	function correctTheList(asked: WorkoutTemplate[], read: Array<WorkoutTemplateDetail | null>) {
		const deleted = asked.filter((_, at) => read[at] === null);
		const resized = read
			.filter((plan) => plan !== null)
			.map((plan) => ({ ...plan.template, exercise_count: plan.exercises.length }))
			.filter((now) =>
				asked.some((plan) => plan.id === now.id && plan.exercise_count !== now.exercise_count)
			);
		if (deleted.length + resized.length === 0) return null;

		const gone = new Set(deleted.map((plan) => plan.id));
		plans = plans
			.filter((plan) => !gone.has(plan.id))
			.map((plan) => resized.find((now) => now.id === plan.id) ?? plan);
		picked = picked.filter((id) => !gone.has(id));

		const [first, ...more] = [
			...deleted.map((plan) => ({
				strong: `“${plan.name}” was deleted somewhere else.`,
				text: 'It is no longer picked.'
			})),
			...resized.map((plan) => ({
				strong: `“${plan.name}” was changed somewhere else.`,
				text: `It has ${exercisesText(plan.exercise_count)} now.`
			}))
		];
		return {
			strong: first.strong,
			text: [
				first.text,
				...more.map((one) => `${one.strong} ${one.text}`),
				'Check the count, then continue.'
			].join(' ')
		};
	}
</script>

<div class="page">
	<PageHero kicker="► Plans" slim>
		{#snippet title()}Merge <em>plans.</em>{/snippet}
		{#snippet sub()}Pick two or more. You get a new plan to edit, and the ones you pick stay as they
			are.{/snippet}
	</PageHero>

	{#if data.failed}
		<div class="notice" role="alert">
			<b>Your plans could not be loaded.</b> Check the connection, then open this page again.
		</div>
	{/if}
	{#if notice}
		<div class="notice" role="alert" bind:this={noticeEl}>
			<b>{notice.strong}</b>
			{notice.text}
		</div>
	{/if}

	<Card>
		{#snippet title()}1. Pick the plans{/snippet}
		{#if plans.length < 2 && !data.failed}
			<p class="muted">
				You have {plans.length === 0 ? 'no plan yet' : 'one plan'}. A merge takes two or more.
			</p>
		{/if}
		<div class="list">
			{#each plans as plan (plan.id)}
				{@const place = picked.indexOf(plan.id)}
				<button
					class="pick"
					class:on={place >= 0}
					type="button"
					aria-pressed={place >= 0}
					disabled={reading}
					onclick={() => pick(plan.id)}
				>
					<span class="box">{place >= 0 ? place + 1 : ''}</span>
					<span class="grow">
						<span class="name">{plan.name}</span>
						<span class="muted">{exercisesText(plan.exercise_count)}</span>
					</span>
				</button>
			{/each}
		</div>
	</Card>

	<Card>
		{#snippet title()}2. Put them in order{/snippet}
		{#if chosen.length === 0}
			<p class="muted">Nothing picked yet.</p>
		{:else}
			<div class="list">
				{#each chosen as plan, at (plan.id)}
					<div class="entry" data-entry={plan.id}>
						<div class="mid">
							<div class="t">{at + 1}. {plan.name}</div>
							<div class="s">{exercisesText(plan.exercise_count)}</div>
						</div>
						<button
							class="mv"
							type="button"
							data-move="-1"
							disabled={reading || at === 0}
							aria-label="Move {plan.name} up"
							onclick={() => move(plan.id, -1)}>↑</button
						>
						<button
							class="mv"
							type="button"
							data-move="1"
							disabled={reading || at === chosen.length - 1}
							aria-label="Move {plan.name} down"
							onclick={() => move(plan.id, 1)}>↓</button
						>
					</div>
				{/each}
			</div>
		{/if}
		<div class="meter" class:bad={over > 0} aria-hidden="true">
			<i style:width="{Math.min(100, (100 * total) / MOST_EXERCISES)}%"></i>
		</div>
		<p class="count">
			<b>{total} of {MOST_EXERCISES} exercises.</b>
			{#if over > 0}
				That is {over} too many to save. Unpick a plan, or continue and remove {over} in the editor.
			{:else}
				Exercises that appear in two plans are kept twice, so you decide which to remove.
			{/if}
		</p>
	</Card>

	<SaveBar label="What you picked">
		{#snippet state()}
			{#if enough}
				<b>{chosen.length} plans</b>, {exercisesText(total)}
			{:else}
				Pick at least <b>two plans</b>
			{/if}
		{/snippet}
		<Btn variant="soft" size="sm" onclick={() => goto(PLANS)}>Cancel</Btn>
		<Btn variant="primary" size="sm" disabled={!enough || reading} onclick={toEditor}>
			Continue to the editor
		</Btn>
	</SaveBar>
</div>

<StartDraft bind:this={starter} {accountId} continueLabel="Discard it and merge these plans" />

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.notice {
		border-radius: 14px;
		padding: 12px 14px;
		font: 600 13px/1.4 'Onest';
		color: var(--ink-2);
		background: color-mix(in oklab, var(--clay) 10%, var(--card));
		border: 1px solid color-mix(in oklab, var(--clay) 35%, var(--line));
		overflow-wrap: anywhere;
		/* Where a scroll to the message stops: under the bar at the top. */
		scroll-margin-top: calc(72px + env(safe-area-inset-top));
	}
	.notice b,
	.count b {
		color: var(--ink);
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.muted {
		margin: 0;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.pick {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		text-align: left;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 12px 14px;
		color: inherit;
		cursor: pointer;
	}
	.pick.on {
		border-color: color-mix(in oklab, var(--clay) 55%, var(--line));
		background: color-mix(in oklab, var(--clay) 6%, var(--card));
	}
	.box {
		width: 22px;
		height: 22px;
		border-radius: 7px;
		border: 2px solid var(--ink-dim);
		flex: none;
		display: grid;
		place-items: center;
		color: #fff;
		font: 800 13px/1 'Onest';
	}
	.pick.on .box {
		background: var(--clay);
		border-color: var(--clay);
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.grow > span {
		display: block;
	}
	.name {
		font: 800 15px/1.2 'Onest';
		overflow-wrap: anywhere;
	}
	.entry {
		display: flex;
		align-items: center;
		gap: 8px;
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 8px 8px 8px 12px;
	}
	.mid {
		flex: 1;
		min-width: 0;
		padding: 4px 0;
	}
	.t {
		font: 800 15px/1.2 'Onest';
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.s {
		margin-top: 3px;
		font: 600 11px/1.3 'Onest';
		color: var(--ink-soft);
	}
	.mv {
		width: 36px;
		height: 36px;
		border: 0;
		border-radius: 10px;
		background: var(--bg-2);
		color: var(--ink-2);
		font: 800 14px/1 'Onest';
		flex: none;
		cursor: pointer;
	}
	.mv:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.meter {
		margin-top: 14px;
		height: 8px;
		border-radius: 999px;
		background: var(--bg-2);
		overflow: hidden;
	}
	.meter i {
		display: block;
		height: 100%;
		background: var(--sage);
		border-radius: 999px;
	}
	.meter.bad i {
		background: var(--clay-deep);
	}
	.count {
		margin: 4px 0 0;
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
</style>
