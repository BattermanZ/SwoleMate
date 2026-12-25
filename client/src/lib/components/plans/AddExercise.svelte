<script lang="ts">
	import { getExerciseTypes } from '$lib/api';
	import { nameKey, sameExercise } from '$lib/exercises/names';
	import { EXERCISE_LIBRARY } from '$lib/mocks/today';
	import { getSuggestions } from '$lib/today/controller/suggestions';

	/**
	 * The field that adds an exercise to a plan: it suggests the known ones,
	 * the person's own first, and still takes any name.
	 */
	interface Props {
		/** The signed-in account: its logged exercises are the ones suggested first. */
		accountId: number;
		disabled?: boolean;
		/** `logged` says the person has logged this exercise before. */
		onadd: (name: string, logged: boolean) => void;
	}
	let { accountId, disabled = false, onadd }: Props = $props();

	const MOST = 5;

	let query = $state('');
	/** The exercises the person has logged, as the server spells them. */
	let logged = $state<string[]>([]);
	let loggedKeys = $derived(new Set(logged.map(nameKey)));
	const isLogged = (name: string) => loggedKeys.has(nameKey(name));
	let builtIn = $derived(EXERCISE_LIBRARY.filter((name) => !isLogged(name)));

	let typed = $derived(query.trim());
	// Each list is searched by itself, so a built-in name never takes the
	// place of one the person has logged.
	let suggestions = $derived(
		[...getSuggestions(query, [], null, logged), ...getSuggestions(query, [], null, builtIn)].slice(
			0,
			MOST
		)
	);
	let knownAs = $derived([...logged, ...builtIn].find((name) => sameExercise(name, typed)));

	$effect(() => {
		void accountId;
		getExerciseTypes()
			.then((types) => (logged = types))
			.catch(() => {
				// Without the person's own list the built-in one still suggests.
			});
	});

	function add(name: string) {
		if (!name.trim()) return;
		query = '';
		onadd(name.trim(), isLogged(name));
	}
</script>

<div class="add">
	<label>
		<span class="lbl">Add an exercise</span>
		<input
			class="input"
			placeholder="Search your exercises, or type a new one…"
			autocomplete="off"
			{disabled}
			bind:value={query}
			onkeydown={(event) => {
				if (event.key !== 'Enter') return;
				event.preventDefault();
				// Under the spelling already known, when there is one.
				add(knownAs ?? typed);
			}}
		/>
	</label>
	{#if typed && !disabled}
		<div class="suggest">
			{#each suggestions as name (name)}
				<button type="button" onclick={() => add(name)}>
					{name} <span>{isLogged(name) ? 'logged before' : 'never logged'}</span>
				</button>
			{/each}
			{#if !knownAs}
				<button type="button" onclick={() => add(typed)}>
					Add “{typed}” <span>new exercise</span>
				</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.add {
		margin-top: 12px;
	}
	.lbl {
		display: block;
		font: 700 10px/1 'Onest';
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
		margin-bottom: 6px;
	}
	.input {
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
	.input:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}
	.suggest {
		margin-top: 6px;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 14px;
		overflow: hidden;
	}
	.suggest button {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		width: 100%;
		text-align: left;
		border: 0;
		border-top: 1px solid var(--line);
		background: transparent;
		color: inherit;
		padding: 11px 12px;
		font: 700 14px/1.2 'Onest';
		cursor: pointer;
		overflow-wrap: anywhere;
	}
	.suggest button:first-child {
		border-top: 0;
	}
	.suggest button span {
		font: 600 11px/1.2 'Onest';
		color: var(--ink-soft);
		flex: none;
	}
</style>
