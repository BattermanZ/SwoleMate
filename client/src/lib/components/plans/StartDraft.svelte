<script lang="ts">
	import { goto } from '$app/navigation';
	import { draftAddress, planAddress } from '$lib/plans/address';
	import type { PlanDraft } from '$lib/plans/draft';
	import { dropDraft, readDraft } from '$lib/plans/draftStore';
	import { handOver } from '$lib/plans/startDraft';
	import DraftQuestion from './DraftQuestion.svelte';

	/**
	 * Opens the editor on a draft made from something else, and asks first when
	 * unsaved work on another plan is kept. The page calls `start`. It draws
	 * nothing but that question.
	 */
	interface Props {
		/** The signed-in account. The draft is kept under it. */
		accountId: number | null;
		/** What "discard and continue" goes on to: "Discard it and merge these plans". */
		continueLabel: string;
	}
	let { accountId, continueLabel }: Props = $props();

	/** The draft that was made, and the unsaved work in its way. */
	let asking = $state.raw<{ made: PlanDraft; other: PlanDraft } | null>(null);

	export function start(made: PlanDraft) {
		if (accountId === null) return;
		const other = handOver(accountId, made);
		asking = other ? { made, other } : null;
		if (!other) void goto(planAddress(null));
	}

	function resume() {
		if (!asking || accountId === null) return;
		const { made, other } = asking;
		// The work asked about can be gone by now, saved by an answer that came
		// late. There is nothing to resume: on with the new draft.
		if (readDraft(accountId)?.draftId !== other.draftId) {
			start(made);
			return;
		}
		asking = null;
		void goto(draftAddress(other));
	}

	function discardAndContinue() {
		if (!asking || accountId === null) return;
		dropDraft(accountId, asking.other.draftId);
		// Another tab may have put its own work there meanwhile: asked again.
		start(asking.made);
	}
</script>

{#if asking}
	<DraftQuestion
		draft={asking.other}
		{continueLabel}
		onresume={resume}
		ondiscard={discardAndContinue}
		oncancel={() => (asking = null)}
	/>
{/if}
