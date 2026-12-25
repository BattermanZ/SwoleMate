<script lang="ts">
	import { dayLabel } from '$lib/today/format';
	import type { UiSession } from '$lib/today/types';

	/** The last sessions, under the start of a new one. Each row opens it in History. */
	interface Props {
		sessions: UiSession[];
	}
	let { sessions }: Props = $props();

	function summary(session: UiSession): string {
		const count = session.exercises.length;
		const exercises = `${count} ${count === 1 ? 'exercise' : 'exercises'}`;
		return session.minutes != null ? `${session.minutes} min · ${exercises}` : exercises;
	}
</script>

{#if sessions.length > 0}
	<h2 class="group-h">
		{sessions.length === 1 ? 'Past session' : `Past ${sessions.length} sessions`}
	</h2>
	{#each sessions as session (session.id)}
		{#snippet row()}
			<div class="grow">
				<div class="t">{dayLabel(new Date(session.startedAt))}</div>
				<div class="s">{summary(session)}</div>
			</div>
		{/snippet}
		{#if session.id > 0}
			<a class="row-link" href="/workouts/{session.id}">
				{@render row()}
				<span class="arrow" aria-hidden="true">→</span>
			</a>
		{:else}
			<!-- Not sent to the server yet: History has no page for it. -->
			<div class="row-link">{@render row()}</div>
		{/if}
	{/each}
{/if}

<style>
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
	.row-link {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		text-align: left;
		text-decoration: none;
		color: inherit;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 16px;
		padding: 14px 16px;
	}
	.grow {
		flex: 1;
		min-width: 0;
	}
	.t {
		font:
			800 15px/1.2 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: -0.01em;
	}
	.s {
		margin-top: 4px;
		font:
			500 12px/1.35 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}
	.arrow {
		color: var(--ink-soft);
		font:
			700 16px/1 'Onest',
			system-ui,
			sans-serif;
		flex: none;
	}
</style>
