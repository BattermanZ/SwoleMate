<script lang="ts">
	import { untrack } from 'svelte';
	import { Badge, Btn, SetPillList } from '$lib/components/ui';
	import ExerciseSetup from './ExerciseSetup.svelte';
	import LastTime, { type LastTimeShown } from './LastTime.svelte';
	import SetEntry from './SetEntry.svelte';
	import { exerciseAddress } from '$lib/exercises/address';
	import { holds } from '$lib/today/holdTimer.svelte';
	import { NextSetForm } from '$lib/today/nextSetForm.svelte';
	import { recordGroupIndex } from '$lib/today/records';
	import type { SetEntryPayload, UiExercise, UiSet } from '$lib/today/types';
	import { clock } from '$lib/today/format';
	import type { ExerciseStanding } from '$lib/types';

	/**
	 * One exercise of the session now running.
	 *
	 * In progress, it is the card the screen opens on: last time, the fields of
	 * the next set, the note and "Mark done", with the rest folded under them.
	 * Marked done, it is a short card with its sets, which "Edit" opens again.
	 */
	interface Props {
		exercise: UiExercise;
		disabled?: boolean;
		lastTime?: LastTimeShown | undefined;
		/** Where the exercise stands before this session. Absent until the server has answered. */
		standing?: ExerciseStanding | null;
		/** The seconds the person rests after this exercise, 0 for no rest timer. */
		restSeconds?: number;
		/** Opens the choice of the rest time. */
		onOpenRest?: () => void;
		/** A hold starts to count down. */
		onStartHold?: () => void;
		onDelete?: () => void;
		onMarkDone?: () => void;
		onAddSet?: (payload: SetEntryPayload) => void;
		onUpdateSet?: (setId: number, payload: SetEntryPayload) => void;
		onRemoveSet?: (setId: number) => void;
		onUpdateNotes?: (notes: string) => void;
		onAddSetting?: (key: string, value: string) => void;
		onRemoveSetting?: (id: string) => void;
		onUpdateSetting?: (id: string, key: string, value: string) => void;
		onTogglePerSideWeight?: (enabled: boolean) => void;
		onToggleSplitWeight?: (enabled: boolean) => void;
		onUpdateTracking?: (next: { reps: boolean; time: boolean; weight: boolean }) => void;
	}

	let {
		exercise,
		disabled = false,
		lastTime,
		standing,
		restSeconds = 0,
		onOpenRest,
		onStartHold,
		onDelete,
		onMarkDone,
		onAddSet,
		onUpdateSet,
		onRemoveSet,
		onUpdateNotes,
		onAddSetting,
		onRemoveSetting,
		onUpdateSetting,
		onTogglePerSideWeight,
		onToggleSplitWeight,
		onUpdateTracking
	}: Props = $props();

	const form = new NextSetForm(untrack(() => exercise));
	$effect(() => form.follow(exercise, lastTime));

	// In two steps, so that the draft goes back to the saved note only when the
	// note itself changes. A set logged while the person types replaces the
	// whole exercise, and must leave what they typed alone.
	let savedNotes = $derived(exercise.notes);
	let notesDraft = $derived(savedNotes);
	/** A hold is counting down: what would drop it without a word waits. */
	let holding = $state(false);
	/** A done exercise opened again for a correction. */
	let editing = $state(false);
	let entryEl = $state<HTMLElement | null>(null);

	let done = $derived(exercise.status === 'done');
	let setCount = $derived(exercise.sets.length);

	let recordIndex = $derived(
		done
			? null
			: recordGroupIndex(exercise.sets, standing?.to_beat, {
					perSideWeight: exercise.perSideWeight,
					splitWeight: exercise.splitWeight
				})
	);

	function saveNotes() {
		const next = notesDraft.trim();
		if (next === exercise.notes) return;
		onUpdateNotes?.(next);
	}

	/** The fields stand above the list of sets: bring them back into view. */
	function editSet(set: UiSet) {
		form.startEdit(set);
		entryEl?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
	}
</script>

{#if done && !editing}
	<article class="ex done-card">
		<header>
			<h3>{exercise.name} <Badge tone="done">Done</Badge></h3>
			<button
				class="edit"
				type="button"
				onclick={() => (editing = true)}
				{disabled}
				aria-label="Edit {exercise.name}">Edit</button
			>
		</header>
		{#if setCount > 0}
			<div class="done-pills">
				<SetPillList
					sets={exercise.sets}
					perSideWeight={exercise.perSideWeight}
					splitWeight={exercise.splitWeight}
				/>
			</div>
		{/if}
	</article>
{:else}
	<article class="ex" class:live={!done}>
		<header>
			<div>
				<h3>
					{exercise.name}
					{#if done}
						<Badge tone="done">Done</Badge>
					{:else}
						<Badge tone="live">In progress</Badge>
					{/if}
				</h3>
				<div class="summary">
					{setCount === 0 ? 'No set yet' : `${setCount} ${setCount === 1 ? 'set' : 'sets'} done`}
				</div>
			</div>
			{#if done}
				<Btn variant="soft" size="sm" onclick={() => (editing = false)}>Done editing</Btn>
			{:else}
				<Btn
					variant="soft"
					size="sm"
					href={exerciseAddress(exercise.name)}
					disabled={holds.running > 0}
					aria-label="History of {exercise.name}">History</Btn
				>
			{/if}
		</header>

		{#if !done && (lastTime || standing)}
			<section class="sub">
				<h4>Last time</h4>
				<LastTime {lastTime} {standing} />
			</section>
		{/if}

		<section class="sub this-session">
			<h4>
				This session
				{#if setCount === 0 && lastTime?.sets.length && !done}<em>starts from last time</em>{/if}
			</h4>
			{#if setCount > 0}
				<div class="pills">
					<SetPillList
						sets={exercise.sets}
						perSideWeight={exercise.perSideWeight}
						splitWeight={exercise.splitWeight}
						prGroupIndex={recordIndex}
					/>
				</div>
			{/if}
			<div bind:this={entryEl}>
				<SetEntry {exercise} {form} {onAddSet} {onUpdateSet} {onStartHold} bind:holding />
			</div>
			<div class="rest-line">
				<button
					class="rest-chip"
					type="button"
					onclick={onOpenRest}
					aria-label="Rest {restSeconds ? clock(restSeconds) : 'off'}, change"
				>
					Rest <b>{restSeconds ? clock(restSeconds) : 'off'}</b> <span aria-hidden="true">▾</span>
				</button>
				<span class="rest-says">
					{restSeconds ? 'starts when you log a set' : 'no countdown for this exercise'}
				</span>
			</div>
		</section>

		<section class="sub">
			<h4>Note</h4>
			<textarea
				class="note-input"
				rows="2"
				bind:value={notesDraft}
				placeholder="Cues, tempo, how it felt…"
				aria-label="Note for {exercise.name}"
				onblur={saveNotes}
			></textarea>
			{#if !done}
				<div class="foot">
					<Btn variant="success" onclick={onMarkDone} disabled={disabled || holding}>
						✓ Mark done
					</Btn>
				</div>
			{/if}
		</section>

		<ExerciseSetup
			{exercise}
			{disabled}
			{holding}
			onEditSet={editSet}
			{onRemoveSet}
			{onDelete}
			{onAddSetting}
			{onRemoveSetting}
			{onUpdateSetting}
			{onTogglePerSideWeight}
			{onToggleSplitWeight}
			{onUpdateTracking}
		/>
	</article>
{/if}

<style>
	@keyframes ex-enter {
		from {
			transform: translateY(18px);
			opacity: 0;
		}
	}
	.ex {
		background: var(--card);
		border-radius: 22px;
		padding: 16px;
		border: 1px solid var(--line);
		box-shadow: 0 8px 20px -12px var(--shadow-card);
		animation: ex-enter 280ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
		min-width: 0;
	}
	.ex.live {
		border-color: color-mix(in oklab, var(--clay) 40%, var(--line));
		box-shadow:
			0 14px 32px -14px rgba(255, 94, 31, 0.32),
			inset 0 0 0 1px color-mix(in oklab, var(--clay) 18%, transparent);
	}
	@media (prefers-reduced-motion: reduce) {
		.ex {
			animation: none;
		}
	}

	header {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		justify-content: space-between;
	}
	h3 {
		margin: 0;
		font:
			800 18px/1.1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: -0.01em;
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		overflow-wrap: anywhere;
	}
	.summary {
		margin-top: 6px;
		font:
			500 12px/1.35 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}

	.sub {
		margin-top: 14px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}
	h4 {
		margin: 0 0 10px;
		font:
			700 11px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
	}
	h4 em {
		font: italic 400 12px/1 'Instrument Serif';
		letter-spacing: 0;
		text-transform: none;
		color: var(--ink-dim);
	}
	.pills {
		margin-bottom: 12px;
	}

	.rest-line {
		margin-top: 10px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
	.rest-chip {
		flex: none;
		border: 1px solid var(--line);
		background: var(--card-3);
		color: var(--ink-2);
		border-radius: 999px;
		padding: 8px 12px;
		font:
			700 12px/1 'Onest',
			system-ui,
			sans-serif;
		display: inline-flex;
		gap: 6px;
		align-items: center;
		cursor: pointer;
	}
	.rest-chip b {
		color: var(--ink);
		font-variant-numeric: tabular-nums;
	}
	.rest-says {
		font:
			500 12px/1.35 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}

	.note-input {
		display: block;
		width: 100%;
		min-height: 58px;
		resize: vertical;
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 12px;
		padding: 10px 12px;
		font:
			500 14px/1.35 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink);
		outline: 0;
	}
	.note-input:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}
	.foot {
		margin-top: 14px;
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}

	.done-card {
		padding: 14px 16px;
	}
	.done-card header {
		align-items: center;
	}
	.done-card h3 {
		font-size: 16px;
	}
	.done-pills {
		margin-top: 10px;
	}
	.edit {
		flex: none;
		background: var(--bg-2);
		color: var(--ink-2);
		border: 0;
		padding: 8px 12px;
		border-radius: 999px;
		font:
			700 11px/1 'Onest',
			system-ui,
			sans-serif;
		cursor: pointer;
	}
	.edit:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
