<script lang="ts">
	import { isApiError, updateWorkoutTimes } from '$lib/api';
	import { Btn, Notice } from '$lib/components/ui';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { readTypedTimes, typedTimesOf } from '$lib/history/sessionTimes';
	import { logger } from '$lib/logger';
	import type { OpenSession } from '$lib/types';

	/** Where the person corrects when a session started and ended. */
	interface Props {
		session: OpenSession;
		/** The server has the new times. */
		onsaved: () => void;
		onclose: () => void;
	}
	let { session, onsaved, onclose }: Props = $props();

	// The times the sheet opened on: an answer that comes meanwhile does not
	// write over what is being typed.
	// svelte-ignore state_referenced_locally
	const opened = session;
	let typed = $state(typedTimesOf(opened));
	let refusal = $state<string | null>(null);
	/** The refusal is about the times typed, and not about the connection. */
	let badTimes = $state(false);
	let saving = $state(false);

	function typing() {
		refusal = null;
		badTimes = false;
	}

	/** Not while the times are on their way: they would change all the same. */
	function close() {
		if (!saving) onclose();
	}

	async function save() {
		const read = readTypedTimes(typed, opened, Date.now());
		if ('refusal' in read) {
			refusal = read.refusal;
			badTimes = true;
			return;
		}
		typing();
		saving = true;
		try {
			await updateWorkoutTimes(opened.id, read.times);
			onsaved();
		} catch (error) {
			logger.error('workout', 'Failed to change the times of a session', { error });
			refusal = !isApiError(error)
				? 'The times could not be saved. Check the connection, then try again.'
				: error.status === 404
					? 'This session does not exist any more.'
					: error.message;
		} finally {
			saving = false;
		}
	}
</script>

{#snippet field(label: string, which: 'start' | 'end')}
	<label>
		<span>{label}</span>
		<input
			type="datetime-local"
			bind:value={typed[which]}
			oninput={typing}
			aria-invalid={badTimes}
			disabled={saving}
		/>
	</label>
{/snippet}

<Sheet title="Edit times" onclose={close}>
	<p>The length of the session, its place in History and your figures follow.</p>
	<div class="fields">
		{@render field('Start', 'start')}
		{@render field('End', 'end')}
	</div>
	{#if refusal}
		<div class="refusal" role="alert"><Notice tone="error">{refusal}</Notice></div>
	{/if}
	{#snippet actions()}
		<Btn variant="primary" onclick={save} disabled={saving}>
			{saving ? 'Saving…' : 'Save times'}
		</Btn>
		<Btn variant="soft" onclick={close} disabled={saving}>Cancel</Btn>
	{/snippet}
</Sheet>

<style>
	.fields {
		margin-top: 14px;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 12px;
	}
	label span {
		display: block;
		margin-bottom: 6px;
		font: 700 10px/1 'Onest';
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}
	input {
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
	input:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}
	input[aria-invalid='true'] {
		border-color: var(--clay-deep);
	}
	.refusal {
		margin-top: 12px;
	}
	@media (min-width: 480px) {
		.fields {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
