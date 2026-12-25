<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { unlockTimerChime } from '$lib/audio/timerChime';
	import { nameKey, sameExercise } from '$lib/exercises/names';
	import { restTimer } from '$lib/rest/restTimer.svelte';
	import { chooseRestTime, restSecondsOf, restTimes } from '$lib/rest/restTimes';
	import { plansToPickFrom } from '$lib/today/planStart';
	import { readDemoModePreference } from '$lib/preferences/demoMode';
	import { createTodayController } from '$lib/today/controller';
	import { findLastTime } from '$lib/today/lastTime';
	import { standingKey } from '$lib/today/standing';
	import type { SetEntryPayload, UiExercise } from '$lib/today/types';
	import type { WorkoutTemplate } from '$lib/types';
	import { Btn, Card, Notice } from '$lib/components/ui';
	import SessionStrip from '$lib/components/today/SessionStrip.svelte';
	import NoSessionState from '$lib/components/today/NoSessionState.svelte';
	import SessionExercise from '$lib/components/today/SessionExercise.svelte';
	import PlanNext from '$lib/components/today/PlanNext.svelte';
	import ExerciseComposer from '$lib/components/today/ExerciseComposer.svelte';
	import PastSessions from '$lib/components/today/PastSessions.svelte';
	import RestSheet from '$lib/components/today/RestSheet.svelte';
	import EndSessionModal from '$lib/components/today/EndSessionModal.svelte';

	const c = createTodayController();

	// Pull stores out of the controller so the auto-subscribe $-prefix works cleanly in the template.
	const error = c.error;
	const notice = c.notice;
	const loading = c.loading;
	const offlineMode = c.offlineMode;
	const pendingSyncCount = c.pendingSyncCount;
	const currentSession = c.currentSession;
	const elapsedClock = c.elapsedClock;
	const totalSets = c.totalSets;
	const exerciseQuery = c.exerciseQuery;
	const sessionNotes = c.sessionNotes;
	const endModalOpen = c.endModalOpen;
	const endMood = c.endMood;
	const endNotes = c.endNotes;
	const suggestions = c.suggestions;
	const quickPicks = c.quickPicks;
	const plannedTemplateExercises = c.plannedTemplateExercises;
	const standings = c.standings;
	const lastTimeByExercise = c.lastTimeByExercise;
	const recentSessions = c.recentSessions;

	let showDemoAction = $state(false);
	let templatePickerOpen = $state(false);
	let templateLoading = $state(false);
	let templateError = $state<string | null>(null);
	let templates = $state<WorkoutTemplate[]>([]);
	// With no connection the picker offers the plans this device holds.
	let templatesFromDevice = $state(false);

	// The exercises in progress, the one opened last first, and the ones marked
	// done, the one finished last first.
	let exercises = $derived($currentSession?.exercises ?? []);
	let openExercises = $derived(exercises.filter((ex) => ex.status === 'active').reverse());
	let doneExercises = $derived(
		exercises
			.filter((ex) => ex.status === 'done')
			.reverse()
			.sort((a, b) => new Date(b.endedAt).getTime() - new Date(a.endedAt).getTime())
	);
	let plan = $derived($currentSession?.plan);

	// An exercise the session holds, or that is still to come in the plan, is
	// not offered a second time among the last sessions' exercises.
	let picks = $derived.by(() => {
		const taken = new Set([
			...exercises.map((ex) => nameKey(ex.name)),
			...$plannedTemplateExercises.map((planned) => nameKey(planned.name))
		]);
		return $quickPicks.filter((name) => !taken.has(nameKey(name))).slice(0, 5);
	});

	onMount(() => {
		showDemoAction = readDemoModePreference();
		return c.start();
	});

	// Asks where each exercise in progress stands. It runs again when the
	// connection comes back and when a sync has emptied the answers.
	$effect(() => {
		const session = $currentSession;
		if (!session || $offlineMode) return;
		for (const ex of session.exercises) {
			if (ex.status !== 'active' || standingKey(session.id, ex) in $standings) continue;
			void c.loadStanding(ex);
		}
	});

	// On its own, because fresh recent sessions can drop an exercise the ones
	// kept on the device held.
	$effect(() => {
		for (const ex of $currentSession?.exercises ?? []) {
			if (ex.status !== 'active') continue;
			if (findLastTime(ex.name, $recentSessions, $lastTimeByExercise)) continue;
			void c.loadLastTimeForExercise(ex.name);
		}
	});

	/** The exercise whose rest time is being chosen. */
	let choosingRestOf = $state<string | null>(null);

	// The countdown goes with its session. Before one has been on the page there
	// is nothing to go by: it is still loading, and `refreshFromBackend` says
	// when there is none.
	let sawSession = false;
	$effect(() => {
		if ($currentSession) sawSession = true;
		else if (sawSession) untrack(() => restTimer.end());
	});

	/** The countdown goes with its exercise, once that is out of the session. */
	async function removeExercise(ex: UiExercise) {
		await c.removeExercise(ex.id);
		if (!$currentSession?.exercises.some((other) => sameExercise(other.name, ex.name)))
			restTimer.end(ex.name);
	}

	/** Logs a set and starts the rest after it, from the tap or from the end of the hold. */
	async function logSet(ex: UiExercise, p: SetEntryPayload) {
		const rest = restSecondsOf($restTimes, ex.name);
		// Inside the tap, so that the chime may ring later without one. The set
		// of a hold comes without a tap: the one that started it did this.
		if (rest > 0 && !p.loggedAt) void unlockTimerChime();
		const endThisRest = restTimer.start(
			ex.name,
			rest,
			p.loggedAt ? new Date(p.loggedAt).getTime() : undefined
		);
		const logged = await c.addSet(
			ex.id,
			p.reps,
			p.weight,
			p.weightLeft,
			p.weightRight,
			p.durationSeconds,
			p.loggedAt
		);
		if (!logged) endThisRest();
	}

	function chooseRest(exercise: string, seconds: number) {
		void chooseRestTime(exercise, seconds);
		restTimer.change(exercise, seconds);
	}

	async function openTemplatePicker() {
		templatePickerOpen = true;
		templateError = null;
		templateLoading = true;
		try {
			const offered = await plansToPickFrom();
			templates = offered.plans;
			templatesFromDevice = offered.fromDevice;
		} catch (e) {
			templateError = e instanceof Error ? e.message : 'Failed to load plans';
		} finally {
			templateLoading = false;
		}
	}

	async function handleStartFromTemplate(templateId: number) {
		await c.startSessionFromTemplate(templateId);
		// `c.error` is the raw store, so peek via $- in the template; here we just close optimistically.
		templatePickerOpen = false;
	}

	/** What comes next takes the exercise's place at the top of the page. */
	async function markDoneAndScroll(ex: UiExercise) {
		restTimer.end(ex.name);
		await c.markExerciseDone(ex.id);
		await tick();
		window.scrollTo?.({ top: 0, behavior: 'smooth' });
	}
</script>

{#snippet notices()}
	{#if $notice || $pendingSyncCount}
		<Notice
			tone="info"
			action={$pendingSyncCount
				? {
						label: 'Sync now',
						onclick: c.syncPendingSessions,
						disabled: $loading || $offlineMode
					}
				: undefined}
		>
			{#if $notice}{$notice}{/if}
			{#if $pendingSyncCount}
				<span style="opacity: 0.8;">
					{#if $notice}&nbsp;·&nbsp;{/if}
					{$pendingSyncCount} change{$pendingSyncCount === 1 ? '' : 's'} pending sync
				</span>
			{/if}
		</Notice>
	{/if}

	{#if $error}
		<Notice tone="error">{$error}</Notice>
	{/if}
{/snippet}

{#snippet templatePicker()}
	{#if templatePickerOpen && !$currentSession}
		<Card>
			{#snippet title()}Start from a plan <em>its exercises come next</em>{/snippet}
			{#snippet actions()}
				<Btn variant="soft" size="sm" onclick={() => (templatePickerOpen = false)}>Close</Btn>
			{/snippet}

			{#if templateError}
				<Notice tone="error">{templateError}</Notice>
			{:else if templateLoading}
				<div class="muted">Loading plans…</div>
			{:else if templates.length === 0 && templatesFromDevice}
				<div class="muted">
					No plans on this device yet. They load the next time Today opens with a connection.
				</div>
			{:else if templates.length === 0}
				<div class="muted">No plans yet. Create one on the Plans page first.</div>
			{:else}
				<div class="t-grid">
					{#each templates as t (t.id)}
						<button
							class="t-card"
							type="button"
							onclick={() => handleStartFromTemplate(t.id)}
							disabled={$loading}
						>
							<div class="t-name">{t.name}</div>
							<div class="t-count">
								{t.exercise_count} exercise{t.exercise_count === 1 ? '' : 's'}
							</div>
						</button>
					{/each}
				</div>
			{/if}
		</Card>
	{/if}
{/snippet}

{#snippet exerciseCard(ex: UiExercise, sessionId: number)}
	<SessionExercise
		exercise={ex}
		disabled={$loading}
		lastTime={findLastTime(ex.name, $recentSessions, $lastTimeByExercise)}
		standing={$standings[standingKey(sessionId, ex)]}
		onDelete={() => removeExercise(ex)}
		onMarkDone={() => markDoneAndScroll(ex)}
		restSeconds={restSecondsOf($restTimes, ex.name)}
		onOpenRest={() => (choosingRestOf = ex.name)}
		onStartHold={() => restTimer.end()}
		onAddSet={(p) => logSet(ex, p)}
		onUpdateSet={(setId, p) =>
			c.updateSet(ex.id, setId, {
				reps: p.reps,
				weight: p.weight,
				weightLeft: p.weightLeft,
				weightRight: p.weightRight,
				durationSeconds: p.durationSeconds
			})}
		onRemoveSet={(setId) => c.removeSet(ex.id, setId)}
		onUpdateNotes={(n) => c.updateExerciseNotes(ex.id, n)}
		onAddSetting={(k, v) => c.addExerciseSetting(ex.id, k, v)}
		onRemoveSetting={(id) => c.removeExerciseSetting(ex.id, id)}
		onUpdateSetting={(id, k, v) => c.updateExerciseSetting(ex.id, id, k, v)}
		onTogglePerSideWeight={(e) => c.toggleExercisePerSideWeight(ex.id, e)}
		onToggleSplitWeight={(e) => c.toggleExerciseSplitWeight(ex.id, e)}
		onUpdateTracking={(t) => c.updateExerciseTracking(ex.id, t)}
	/>
{/snippet}

{#snippet composer()}
	<ExerciseComposer
		bind:query={$exerciseQuery}
		suggestions={$suggestions}
		quickPicks={picks}
		first={exercises.length === 0}
		disabled={$loading}
		onAdd={(name) => c.addExercise(name)}
	/>
{/snippet}

{#snippet planNext(exerciseOpen: boolean)}
	{#if plan}
		<PlanNext
			planName={plan.name}
			left={$plannedTemplateExercises}
			{exerciseOpen}
			disabled={$loading}
			onOpen={(position) => c.startPlannedTemplateExercise(position)}
		/>
	{/if}
{/snippet}

<div class="page">
	{@render notices()}

	{#if $currentSession}
		{@const session = $currentSession}
		<SessionStrip
			clock={$elapsedClock}
			doneCount={doneExercises.length}
			exerciseCount={exercises.length + $plannedTemplateExercises.length}
			setCount={$totalSets}
			planName={plan?.name}
			disabled={$loading}
			onEnd={c.openEndModal}
			rest={restTimer.shown}
			onAddRest={() => restTimer.addSeconds(15)}
			onEndRest={() => restTimer.end()}
		/>

		<!-- The exercise comes first. On a computer it stands left, and the plan,
		     the finished exercises and the session's note stand right. -->
		<div class="today-grid">
			<div class="col">
				{#each openExercises as ex (ex.id)}
					{@render exerciseCard(ex, session.id)}
				{/each}
				{#if openExercises.length === 0}
					{#if plan}
						{@render planNext(false)}
					{:else}
						{@render composer()}
					{/if}
				{/if}
			</div>

			<div class="col">
				{#if openExercises.length > 0}
					{@render planNext(true)}
				{/if}
				{#if plan || openExercises.length > 0}
					{@render composer()}
				{/if}

				{#if doneExercises.length > 0}
					<h2 class="group-h">Done this session</h2>
					{#each doneExercises as ex (ex.id)}
						{@render exerciseCard(ex, session.id)}
					{/each}
				{/if}

				<section class="session-note">
					<label>
						<span class="lbl">Session note</span>
						<textarea
							bind:value={$sessionNotes}
							rows="2"
							placeholder="How did it feel? Any cues to remember…"
						></textarea>
					</label>
				</section>

				<button class="cancel" type="button" onclick={c.cancelSession} disabled={$loading}>
					Cancel session
				</button>
			</div>
		</div>
	{:else}
		<NoSessionState
			{showDemoAction}
			loading={$loading}
			onStart={() => c.startSession('empty')}
			onUseTemplate={openTemplatePicker}
			onDemo={() => c.startSession('demo')}
		/>
		{@render templatePicker()}
		<PastSessions sessions={$recentSessions} />
	{/if}
</div>

{#if choosingRestOf !== null}
	{@const exercise = choosingRestOf}
	<RestSheet
		{exercise}
		seconds={restSecondsOf($restTimes, exercise)}
		onChoose={(seconds) => chooseRest(exercise, seconds)}
		onclose={() => (choosingRestOf = null)}
	/>
{/if}

<EndSessionModal
	open={$endModalOpen}
	bind:notes={$endNotes}
	bind:mood={$endMood}
	disabled={$loading}
	onCancel={() => endModalOpen.set(false)}
	onSubmit={c.submitEndSession}
/>

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.today-grid {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.col {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	@media (min-width: 1024px) {
		.today-grid {
			display: grid;
			grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
			align-items: start;
			gap: 18px;
		}
	}

	.group-h {
		margin: 10px 4px 0;
		font:
			700 10px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}

	.session-note {
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 22px;
		box-shadow: 0 6px 18px -10px var(--shadow-card);
		padding: 16px;
	}
	.session-note label {
		display: block;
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
	textarea {
		display: block;
		width: 100%;
		min-height: 58px;
		resize: vertical;
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 12px;
		padding: 10px 12px;
		outline: 0;
		color: var(--ink);
		font:
			500 14px/1.35 'Onest',
			system-ui,
			sans-serif;
	}
	textarea:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}

	/* Away from "End session", so that a session is not thrown away by a slip. */
	.cancel {
		align-self: center;
		background: transparent;
		border: 0;
		padding: 10px 14px;
		font:
			600 12px/1.2 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.cancel:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.muted {
		opacity: 0.7;
		font:
			500 13px/1.4 'Onest',
			system-ui,
			sans-serif;
	}

	.t-grid {
		margin-top: 4px;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
	.t-card {
		text-align: left;
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 14px;
		padding: 12px;
		cursor: pointer;
		color: inherit;
	}
	.t-card:hover {
		border-color: var(--clay);
	}
	.t-name {
		font:
			800 14px/1.1 'Onest',
			system-ui,
			sans-serif;
	}
	.t-count {
		margin-top: 4px;
		font:
			500 12px/1 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}
</style>
