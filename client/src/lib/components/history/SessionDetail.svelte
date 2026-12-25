<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { navigating } from '$app/state';
	import { cancelWorkout, createWorkoutTemplateFromWorkout } from '$lib/api';
	import { auth } from '$lib/auth';
	import { Badge, Btn, Card, Notice } from '$lib/components/ui';
	import { planAddress } from '$lib/plans/address';
	import { exercisesText } from '$lib/plans/draft';
	import { restTimer } from '$lib/rest/restTimer.svelte';
	import { lengthText, sessionCounts, sessionIsRunning } from '$lib/sessions/facts';
	import { openConfirm, openPrompt } from '$lib/stores/confirm';
	import { clockTime, dayAndYearLabel } from '$lib/today/format';
	import type { OpenSession } from '$lib/types';
	import EditTimes from './EditTimes.svelte';
	import SessionExercise from './SessionExercise.svelte';

	/** One session: when it was, what can be done with it, and its exercises. */
	interface Props {
		session: OpenSession;
	}
	let { session }: Props = $props();

	const authState = auth.state;

	let running = $derived(sessionIsRunning(session));
	let hasLength = $derived(sessionCounts(session));
	/** The last thing logged is a set, and not an exercise added after it. */
	let endsAtASet = $derived.by(() => {
		const sets = session.exercises.flatMap(({ sets }) => sets);
		// A set from before sets had a time says nothing of when.
		if (sets.some(({ logged_at }) => !logged_at)) return true;
		const last = (times: string[]) => Math.max(...times.map((time) => Date.parse(time)));
		const added = last(session.exercises.map(({ exercise }) => exercise.start_time));
		return sets.length > 0 && last(sets.map(({ logged_at }) => logged_at ?? '')) >= added;
	});
	let start = $derived(new Date(session.start_time));
	let summary = $derived.by(() => {
		const from = clockTime(start);
		const time = hasLength ? `${from} – ${clockTime(new Date(session.end_time))}` : from;
		return [time, lengthText(session), exercisesText(session.exercises.length)].join(' · ');
	});

	let busy = $state<'deleting' | 'saving-plan' | null>(null);
	let editing = $state(false);
	let error = $state<string | null>(null);

	/** With no connection, says why nothing can be changed now. */
	function refusedOffline(why: string): boolean {
		error = $authState.offline ? `There is no connection: ${why}` : null;
		return error !== null;
	}

	async function remove() {
		if (refusedOffline('a session is deleted online.')) return;
		const sure = await openConfirm({
			title: 'Delete this session?',
			message: 'This cannot be undone.',
			confirmLabel: 'Delete',
			danger: true
		});
		if (!sure) return;

		busy = 'deleting';
		try {
			await cancelWorkout(session.id);
			// The rest between two sets goes with the session it belongs to.
			if (running) restTimer.end();
			// In place of this page, so that Back does not lead to a session that is gone.
			await goto('/workouts', { replaceState: true, invalidateAll: true });
		} catch (e) {
			error = e instanceof Error ? e.message : 'The session could not be deleted.';
		} finally {
			busy = null;
		}
	}

	async function saveAsPlan() {
		if (refusedOffline('a plan is saved online.')) return;
		const first = session.exercises[0]?.exercise.exercise_type;
		const name = (
			await openPrompt({
				title: 'Save as plan',
				inputLabel: 'Plan name',
				defaultValue: first ? `${first} plan` : 'Workout plan'
			})
		)?.trim();
		if (!name) return;

		busy = 'saving-plan';
		try {
			const created = await createWorkoutTemplateFromWorkout(session.id, { name });
			await goto(planAddress(created.template.id));
		} catch (e) {
			error = e instanceof Error ? e.message : 'The plan could not be saved.';
		} finally {
			busy = null;
		}
	}

	function editTimes() {
		editing = !refusedOffline('times are changed online.');
	}

	async function timesSaved() {
		editing = false;
		// Asking during a tap on another page would take the place of that page.
		// SvelteKit keeps the promise of a navigation it dropped: wait for each one once.
		let waited;
		while (navigating.complete && navigating.complete !== waited) {
			waited = navigating.complete;
			await waited.catch(() => undefined);
		}
		// The session, its place in the list beside it, and the figures.
		await invalidateAll();
	}
</script>

<Card>
	<header>
		<h2>
			{dayAndYearLabel(start)}
			{#if session.feedback}<span>{session.feedback}</span>{/if}
		</h2>
		{#if session.auto_closed_at}<Badge tone="warn">Auto-closed</Badge>{/if}
	</header>
	<div class="small">{summary}</div>
	{#if session.auto_closed_at}
		<p class="small closed">
			{#if !hasLength}
				You did not end this session and nothing was logged after its start, so it has no length.
			{:else if endsAtASet}
				You did not end this session, so it ends at the last set you logged.
			{:else}
				You did not end this session, so it ends at the last exercise you added.
			{/if}
			Edit the times if that is wrong.
		</p>
	{/if}
	{#if session.notes}<p class="note">{session.notes}</p>{/if}
	<div class="actions">
		<Btn variant="soft" size="sm" onclick={saveAsPlan} disabled={busy !== null}>
			{busy === 'saving-plan' ? 'Saving…' : 'Save as plan'}
		</Btn>
		<!-- A running session gets its end from "End session" on Today. -->
		{#if !running}
			<Btn variant="soft" size="sm" onclick={editTimes} disabled={busy !== null}>Edit times</Btn>
		{/if}
		<Btn variant="danger" size="sm" onclick={remove} disabled={busy !== null}>
			{busy === 'deleting' ? 'Deleting…' : 'Delete'}
		</Btn>
	</div>
	{#if error}<div class="error" role="alert"><Notice tone="error">{error}</Notice></div>{/if}
</Card>

{#each session.exercises as logged (logged.exercise.id)}
	<SessionExercise {logged} />
{:else}
	<Card><div class="small">No exercises recorded.</div></Card>
{/each}

{#if editing}
	<EditTimes {session} onsaved={timesSaved} onclose={() => (editing = false)} />
{/if}

<style>
	header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 10px;
		margin-bottom: 12px;
	}
	h2 {
		margin: 0;
		font: 800 17px/1.1 'Onest';
		letter-spacing: -0.015em;
	}
	.small {
		font: 500 12px/1.4 'Onest';
		color: var(--ink-soft);
	}
	.closed {
		margin: 4px 0 0;
	}
	.note {
		margin: 10px 0 0;
		font: italic 400 15px/1.3 'Instrument Serif';
		color: var(--ink-2);
		overflow-wrap: anywhere;
		white-space: pre-line;
	}
	.actions {
		margin-top: 14px;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.error {
		margin-top: 12px;
	}
</style>
