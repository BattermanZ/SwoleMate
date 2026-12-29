<script lang="ts">
	import { Btn, StepperPill } from '$lib/components/ui';
	import { clock, decimal, parseClock } from '$lib/today/format';
	import { HoldTimer } from '$lib/today/holdTimer.svelte';
	import type { NextSetForm } from '$lib/today/nextSetForm.svelte';
	import type { SetEntryPayload, UiExercise } from '$lib/today/types';

	/**
	 * The fields of the next set and the button that logs it. A timed exercise
	 * gets the length to hold for and a countdown, which logs the set by itself
	 * at zero.
	 */
	interface Props {
		exercise: UiExercise;
		form: NextSetForm;
		onAddSet?: (payload: SetEntryPayload) => void;
		onUpdateSet?: (setId: number, payload: SetEntryPayload) => void;
		/** A hold starts to count down. */
		onStartHold?: () => void;
		/** Whether a hold is counting down, for the card to read. */
		holding?: boolean;
	}
	let {
		exercise,
		form,
		onAddSet,
		onUpdateSet,
		onStartHold,
		holding = $bindable(false)
	}: Props = $props();

	let tracksReps = $derived(exercise.tracksReps ?? true);
	let tracksTime = $derived(exercise.tracksTime ?? false);
	let tracksWeight = $derived(exercise.tracksWeight ?? true);
	let split = $derived(tracksWeight && exercise.perSideWeight && exercise.splitWeight);
	let editing = $derived(form.editingSetId !== null);
	let next = $derived(exercise.sets.length + 1);
	let fields = $derived(
		(tracksReps ? 1 : 0) + (tracksTime ? 1 : 0) + (split ? 2 : tracksWeight ? 1 : 0)
	);

	const hold = new HoldTimer();
	$effect(() => () => hold.cancel());
	$effect(() => {
		if (!tracksTime || editing) hold.cancel();
	});
	$effect(() => {
		holding = hold.running;
	});

	function payload(durationSeconds: number | undefined): SetEntryPayload {
		const set: SetEntryPayload = {
			reps: tracksReps ? form.fields.reps : 0,
			weight: tracksWeight && !exercise.splitWeight ? form.fields.weight : 0
		};
		if (durationSeconds !== undefined) set.durationSeconds = durationSeconds;
		if (split) {
			set.weightLeft = form.fields.weightLeft;
			set.weightRight = form.fields.weightRight;
		}
		return set;
	}

	function commit() {
		const set = payload(tracksTime ? form.durationSeconds : undefined);
		if (form.editingSetId !== null) {
			onUpdateSet?.(form.editingSetId, set);
			form.endEdit();
			return;
		}
		form.logged();
		onAddSet?.(set);
	}

	function startHold() {
		onStartHold?.();
		hold.start(form.durationSeconds, (seconds, endedAt) => {
			form.logged();
			onAddSet?.({ ...payload(seconds), loggedAt: endedAt.toISOString() });
		});
	}
</script>

{#if hold.running}
	<div class="hold" role="timer" aria-label="Hold">
		<div class="big" data-testid="hold-clock">{clock(hold.remaining)}</div>
		<div class="k">Holding · set {next}</div>
	</div>
	<div class="act">
		<Btn variant="soft" block onclick={() => hold.stopEarly()}>Stop early and log what I held</Btn>
	</div>
{:else}
	<div class="steppers" class:one={fields === 1} class:three={fields === 3}>
		{#if tracksReps}
			<div class="field reps">
				<span class="lbl">Reps</span>
				<StepperPill bind:value={form.fields.reps} label="Reps" min={0} max={200} />
			</div>
		{/if}
		{#if tracksTime}
			<div class="field">
				<span class="lbl">Hold for</span>
				<StepperPill
					bind:value={() => form.durationSeconds, (seconds) => (form.durationSeconds = seconds)}
					label="Hold"
					step={5}
					min={1}
					max={3595}
					format={clock}
					parse={parseClock}
				/>
			</div>
		{/if}
		{#if tracksWeight && !exercise.perSideWeight}
			<div class="field">
				<span class="lbl">Weight</span>
				<StepperPill
					bind:value={form.fields.weight}
					label="Weight"
					step={1}
					min={0}
					unit="kg"
					format={decimal}
				/>
			</div>
		{:else if tracksWeight && !exercise.splitWeight}
			<div class="field">
				<span class="lbl">Per side</span>
				<StepperPill
					bind:value={form.fields.weight}
					label="Per side"
					step={1}
					min={0}
					unit="kg"
					format={decimal}
				/>
			</div>
		{:else if tracksWeight}
			<div class="field">
				<span class="lbl">Left</span>
				<StepperPill
					bind:value={form.fields.weightLeft}
					label="Left"
					step={1}
					min={0}
					unit="kg"
					format={decimal}
				/>
			</div>
			<div class="field">
				<span class="lbl">Right</span>
				<StepperPill
					bind:value={form.fields.weightRight}
					label="Right"
					step={1}
					min={0}
					unit="kg"
					format={decimal}
				/>
			</div>
		{/if}
	</div>

	<div class="act">
		{#if editing}
			<Btn
				variant="primary"
				block
				onclick={commit}
				disabled={tracksTime && form.durationSeconds < 1}
			>
				✓ Save set
			</Btn>
			<Btn variant="soft" block onclick={() => form.endEdit()}>Cancel edit</Btn>
		{:else if tracksTime}
			<Btn variant="primary" block onclick={startHold} disabled={form.durationSeconds < 1}>
				▶ Start hold {next}
			</Btn>
			<button class="quiet" type="button" onclick={commit} disabled={form.durationSeconds < 1}>
				Log {clock(form.durationSeconds)} without the countdown
			</button>
		{:else}
			<Btn variant="primary" block onclick={commit}>▶ Log set {next}</Btn>
		{/if}
	</div>
{/if}

<style>
	.steppers {
		container-type: inline-size;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 10px;
	}
	/* Allow 220px per field for both buttons, the value and its unit. */
	@container (width < 450px) {
		.field {
			grid-column: 1 / -1;
		}
	}
	.steppers.one {
		grid-template-columns: minmax(0, 1fr);
	}
	/* Three fields: the first takes a row of its own. */
	.steppers.three .field:first-child {
		grid-column: 1 / -1;
	}
	.field {
		min-width: 0;
	}
	.lbl {
		display: block;
		font:
			700 10px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
		margin-bottom: 6px;
	}
	.act {
		margin-top: 12px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.quiet {
		align-self: center;
		background: transparent;
		border: 0;
		padding: 8px 10px;
		font:
			600 12px/1.2 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.quiet:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.hold {
		text-align: center;
		padding: 6px 0 2px;
	}
	.hold .big {
		font:
			800 56px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: -0.04em;
		font-variant-numeric: tabular-nums;
	}
	.hold .k {
		margin-top: 6px;
		font:
			700 10px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}
</style>
