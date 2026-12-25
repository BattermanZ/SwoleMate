<script lang="ts">
	import { goto } from '$app/navigation';
	import { cancelWorkout, createWorkoutTemplateFromWorkout } from '$lib/api';
	import { auth } from '$lib/auth';
	import { formatDateRelative, formatTime } from '$lib/utils/date';
	import { Btn, Card, Badge, Chip, PageHero, SetPillList, Notice } from '$lib/components/ui';
	import SessionDetailDesktop from '$lib/components/history/SessionDetailDesktop.svelte';
	import { isDesktop, isDesktopView } from '$lib/stores/viewport';
	import { restTimer } from '$lib/rest/restTimer.svelte';
	import { isTrackingFieldsSetting } from '$lib/today/tracking';
	import { sessionMinutes } from '$lib/sessions/facts';
	import { planAddress } from '$lib/plans/address';
	import { openConfirm, openPrompt } from '$lib/stores/confirm';
	import type { WorkoutWithExercises } from '$lib/types';

	interface Props {
		data: { workout: WorkoutWithExercises | null; error: string | null };
	}
	let { data }: Props = $props();

	let desktop = $derived(isDesktopView($isDesktop));

	const authState = auth.state;

	let workout = $state<WorkoutWithExercises | null>(null);
	let loadError = $state<string | null>(null);
	$effect(() => {
		workout = data.workout;
		loadError = data.error;
	});

	let deleting = $state(false);
	let savingPlan = $state(false);
	let error = $state<string | null>(null);

	function durationMinutes(w: WorkoutWithExercises | null): number | null {
		return w ? sessionMinutes(w) : null;
	}

	async function handleDelete() {
		if (!workout || typeof workout.id !== 'number') {
			error = 'Invalid workout ID';
			return;
		}
		if ($authState.offline) {
			error = 'Offline mode: delete workouts when you are back online.';
			return;
		}
		if (
			!(await openConfirm({
				title: 'Delete workout?',
				message: 'This cannot be undone.',
				confirmLabel: 'Delete',
				danger: true
			}))
		)
			return;

		deleting = true;
		error = null;
		try {
			await cancelWorkout(workout.id);
			// The rest between two sets goes with the session it belongs to.
			if (workout.running) restTimer.end();
			await goto('/workouts');
		} catch (e) {
			error = e instanceof Error ? e.message : 'Failed to delete workout';
		} finally {
			deleting = false;
		}
	}

	async function saveAsPlan() {
		if (!workout || typeof workout.id !== 'number') {
			error = 'Invalid workout ID';
			return;
		}
		if ($authState.offline) {
			error = 'There is no connection: a plan is saved online.';
			return;
		}
		const defaultName =
			workout.exercises.length > 0
				? `${workout.exercises[0].exercise.exercise_type} plan`
				: 'Workout plan';
		const name = (
			await openPrompt({
				title: 'Save as plan',
				inputLabel: 'Plan name',
				defaultValue: defaultName
			})
		)?.trim();
		if (!name) return;

		savingPlan = true;
		error = null;
		try {
			const created = await createWorkoutTemplateFromWorkout(workout.id, { name });
			await goto(planAddress(created.template.id));
		} catch (e) {
			error = e instanceof Error ? e.message : 'The plan could not be saved.';
		} finally {
			savingPlan = false;
		}
	}
</script>

{#snippet hero()}
	<PageHero kicker="► Workout">
		{#snippet title()}
			{#if workout}{formatDateRelative(workout.start_time)}{:else}Workout{/if}<em> — details.</em>
		{/snippet}
		{#snippet sub()}
			{#if workout}
				{formatTime(workout.start_time)} – {formatTime(workout.end_time)} ·
				{durationMinutes(workout) ?? '—'}m
			{/if}
		{/snippet}
	</PageHero>
{/snippet}

{#snippet summary()}
	{#if loadError}
		<Notice tone="error">{loadError}</Notice>
	{:else if !workout}
		<Card><div class="muted">Loading…</div></Card>
	{:else}
		<Card>
			{#snippet title()}Session{/snippet}
			{#snippet actions()}
				<Btn variant="soft" size="sm" onclick={() => goto('/workouts')}>← Back</Btn>
			{/snippet}

			<div class="meta-row">
				{#if workout.feedback}<Badge tone="soft">{workout.feedback}</Badge>{/if}
				{#if workout.auto_closed_at}<Badge tone="warn">Auto-closed</Badge>{/if}
				<span class="meta">{workout.exercises.length} exercises</span>
			</div>
			{#if workout.notes}
				<p class="notes">{workout.notes}</p>
			{/if}

			<div class="actions">
				<Btn variant="soft" size="sm" onclick={saveAsPlan} disabled={savingPlan}>
					{savingPlan ? 'Saving…' : 'Save as plan'}
				</Btn>
				<Btn variant="soft" size="sm" onclick={handleDelete} disabled={deleting}>
					{deleting ? 'Deleting…' : 'Delete'}
				</Btn>
			</div>
			{#if error}<Notice tone="error">{error}</Notice>{/if}
		</Card>
	{/if}
{/snippet}

{#snippet exercises()}
	{#if workout}
		{#if workout.exercises.length > 0}
			<div class="ex-grid">
				{#each workout.exercises as ex (ex.exercise.id ?? ex.exercise.start_time)}
					{@const visibleSettings = (ex.exercise.settings ?? []).filter(
						(s) => !isTrackingFieldsSetting(s)
					)}
					<Card>
						{#snippet title()}{ex.exercise.exercise_type}{/snippet}
						{#snippet lede()}
							{formatTime(ex.exercise.start_time)} – {formatTime(ex.exercise.end_time)}
						{/snippet}

						{#if visibleSettings.length > 0}
							<div class="settings">
								{#each visibleSettings as s (s.id ?? s.key)}
									<Chip size="xs">{s.key}: {s.value}</Chip>
								{/each}
							</div>
						{/if}

						{#if ex.sets.length > 0}
							<div class="pills">
								<SetPillList
									sets={ex.sets.map((s) => ({
										reps: s.reps,
										weight: s.weight,
										weightLeft: s.weight_left,
										weightRight: s.weight_right,
										durationSeconds: s.duration_seconds
									}))}
									perSideWeight={ex.exercise.per_side_weight ?? false}
									splitWeight={ex.exercise.split_weight ?? false}
									size="sm"
								/>
							</div>
						{:else}
							<div class="muted">No sets logged.</div>
						{/if}

						{#if ex.exercise.notes}
							<p class="notes">Notes: {ex.exercise.notes}</p>
						{/if}
					</Card>
				{/each}
			</div>
		{:else}
			<Card><div class="muted">No exercises recorded.</div></Card>
		{/if}
	{/if}
{/snippet}

{#if desktop}
	<SessionDetailDesktop ready={Boolean(workout) && !loadError} {hero} {summary} {exercises} />
{:else}
	<div class="page">
		{@render hero()}
		{@render summary()}
		{@render exercises()}
	</div>
{/if}

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.ex-grid {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	/* Desktop main column flows exercise cards 2-up. */
	@media (min-width: 1024px) {
		.ex-grid {
			display: grid;
			grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
			align-items: start;
		}
	}
	.meta-row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		margin-bottom: 10px;
	}
	.meta {
		font:
			500 12px/1 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}
	.notes {
		margin: 6px 0 10px;
		font: italic 400 14px/1.4 'Instrument Serif';
		color: var(--ink-2);
	}
	.actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}
	.muted {
		font:
			500 13px/1.4 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}
	.settings {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-bottom: 8px;
	}
	.pills {
		margin-top: 6px;
	}
</style>
