<script lang="ts">
	import { Btn } from '$lib/components/ui';
	import { sameExercise } from '$lib/exercises/names';

	/**
	 * Adds an exercise that is not next in the plan: by name, with suggestions
	 * while typing, or from the exercises of the last sessions.
	 */
	interface Props {
		query: string;
		suggestions?: string[];
		quickPicks?: string[];
		/** Whether the session holds no exercise yet: the field says so. */
		first?: boolean;
		disabled?: boolean;
		onAdd?: (name: string) => void;
	}
	let {
		query = $bindable(''),
		suggestions = [],
		quickPicks = [],
		first = false,
		disabled = false,
		onAdd
	}: Props = $props();

	function add(name: string) {
		const trimmed = name.trim();
		if (!trimmed) return;
		onAdd?.(trimmed);
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			add(query);
		}
	}
</script>

<section class="composer">
	<div class="row">
		<input
			class="search"
			placeholder={first ? 'Add your first exercise…' : 'Add another exercise…'}
			bind:value={query}
			{disabled}
			autocomplete="off"
			onkeydown={onKeydown}
			aria-label="Add exercise"
		/>
		<Btn variant="soft" size="sm" onclick={() => add(query)} disabled={disabled || !query.trim()}>
			Add
		</Btn>
	</div>

	{#if suggestions.length > 0}
		<div class="suggestions" role="listbox" aria-label="Exercise suggestions">
			{#each suggestions as name (name)}
				<button
					type="button"
					role="option"
					aria-selected={sameExercise(query, name)}
					onclick={() => add(name)}
					{disabled}
				>
					{name}
				</button>
			{/each}
		</div>
	{/if}

	{#if quickPicks.length > 0}
		<div class="chips" role="group" aria-label="From your last sessions">
			{#each quickPicks as pick (pick)}
				<button type="button" class="chip" onclick={() => add(pick)} {disabled}>{pick}</button>
			{/each}
		</div>
	{/if}
</section>

<style>
	.composer {
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 22px;
		box-shadow: 0 6px 18px -10px var(--shadow-card);
		padding: 16px;
		min-width: 0;
	}
	.row {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.search {
		flex: 1;
		min-width: 0;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 999px;
		padding: 11px 16px;
		font:
			500 14px/1.2 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink);
		outline: 0;
	}
	.search:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}
	.suggestions {
		margin-top: 8px;
		border: 1px solid var(--line);
		border-radius: 12px;
		overflow: hidden;
		background: var(--card);
	}
	.suggestions button {
		width: 100%;
		text-align: left;
		padding: 12px 14px;
		background: transparent;
		border: 0;
		border-bottom: 1px solid var(--line);
		font:
			600 13px/1 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-2);
		cursor: pointer;
	}
	.suggestions button:last-child {
		border-bottom: 0;
	}
	.suggestions button:hover {
		background: var(--card-3);
		color: var(--clay-text);
	}

	.chips {
		margin-top: 10px;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		padding: 7px 12px;
		border-radius: 999px;
		background: var(--bg-2);
		color: var(--ink-2);
		font:
			700 12px/1.2 'Onest',
			system-ui,
			sans-serif;
		cursor: pointer;
		border: 0;
		max-width: 100%;
		overflow-wrap: anywhere;
		text-align: left;
	}
	.chip:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
</style>
