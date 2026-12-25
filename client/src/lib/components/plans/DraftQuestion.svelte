<script lang="ts">
	import { Btn } from '$lib/components/ui';
	import { agoText, exercisesText, type PlanDraft } from '$lib/plans/draft';
	import PlanSheet from './PlanSheet.svelte';

	/**
	 * Asked when another plan is started while unsaved work is kept on the
	 * device: resume it, discard it and continue, or cancel.
	 */
	interface Props {
		draft: PlanDraft;
		/** What "discard and continue" goes on to: "Discard it and start a new plan". */
		continueLabel: string;
		/**
		 * Asked in the middle of a change this tab could not keep, because the
		 * unsaved work is another tab's. "Resume it" then leaves that change behind.
		 */
		overChange?: boolean;
		onresume: () => void;
		ondiscard: () => void;
		oncancel: () => void;
	}
	let { draft, continueLabel, overChange = false, onresume, ondiscard, oncancel }: Props = $props();
</script>

<!-- Asked in the middle of typing, the key that lands on the sheet must change nothing. -->
<PlanSheet
	title="You have an unsaved plan"
	onclose={oncancel}
	focus={overChange ? 'last' : 'first'}
>
	<p>
		<b>{draft.name.trim() || 'A plan without a name'}</b>, {exercisesText(draft.exercises.length)},
		last changed {agoText(draft.changedAt)}. It is kept on this phone until you save or discard it.
	</p>
	{#if overChange}
		<p>What you just changed here is on this screen only. “Resume it” leaves it behind.</p>
	{/if}
	{#snippet actions()}
		<Btn variant="primary" onclick={onresume}>Resume it</Btn>
		<Btn variant="danger" onclick={ondiscard}>{continueLabel}</Btn>
		<Btn variant="soft" onclick={oncancel}>Cancel</Btn>
	{/snippet}
</PlanSheet>
