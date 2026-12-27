<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { Btn } from '$lib/components/ui';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import {
		exerciseDirectory,
		getExerciseList,
		changeExerciseName,
		type ExerciseEntry
	} from '$lib/api';
	import { exerciseAddress } from '$lib/exercises/address';
	import { likelyTwin, sameExercise, nameKey } from '$lib/exercises/names';
	import { sessionsText } from '$lib/exercises/trend';
	import { syncRestTimes } from '$lib/rest/restTimes';

	let { name, mode = $bindable('') }: { name: string; mode: string } = $props();
	let entries = $state<ExerciseEntry[]>([]);
	let tracks = $state(new Map<string, string>());
	let error = $state('');
	let saving = $state(false);
	let source = $derived(entries.find((e) => sameExercise(e.name, name)));
	let others = $derived(entries.filter((e) => !sameExercise(e.name, name)));
	let twin = $derived(likelyTwin(name, others));
	let value = $derived(mode === 'rename' ? name : (twin ?? ''));
	let target = $derived(others.find((e) => sameExercise(e.name, value)));
	function measures(entry: ExerciseEntry) {
		const kinds = entry.tracking.map((m) => JSON.stringify(m));
		const latest = tracks.get(nameKey(entry.name));
		if (latest) kinds.push(latest);
		return kinds.length ? kinds : [JSON.stringify({ weight: true, reps: true, time: false })];
	}
	let mixed = $derived(
		source && target && new Set([...measures(source), ...measures(target)]).size > 1
	);
	function mergeInto(keep: string) {
		mode = 'merge';
		queueMicrotask(() => (value = keep));
	}
	onMount(() => {
		void load();
	});
	async function load() {
		try {
			const [names, list] = await Promise.all([exerciseDirectory(), getExerciseList()]);
			entries = names;
			if (!names.some((e) => sameExercise(e.name, name)))
				error = 'This name has changed. Open Exercises to see the current list.';
			tracks = new Map(list.exercises.map((e) => [nameKey(e.name), JSON.stringify(e.tracked)]));
		} catch {
			error = 'Could not load exercises. Reload to try again.';
		}
	}
	function close() {
		if (!saving) mode = '';
	}
	async function save() {
		if (!source || saving) return;
		const to = target?.name ?? value.trim();
		saving = true;
		try {
			await changeExerciseName(source, to, target);
			mode = '';
			void syncRestTimes();
			await goto(exerciseAddress(to), { invalidateAll: true, replaceState: true });
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not save this name.';
		} finally {
			saving = false;
		}
	}
</script>

{#if twin && !mode}
	<div class="suggest">
		Same as {twin}? <Btn size="sm" onclick={() => mergeInto(twin ?? '')}>Merge into {twin}</Btn>
	</div>
{/if}
{#if mode}
	<Sheet
		title={mode === 'rename' ? 'Rename ' + name : 'Merge ' + name + ' into another'}
		onclose={close}
		focus="last"
	>
		{#if error}<p role="alert">{error}</p>
			<a href="/exercises">Open Exercises</a>{/if}
		{#if source}
			{#if mode === 'rename'}
				<label>New name<input class:bad={target} bind:value /></label>
				{#if target}
					<p class="notice bad">
						<b>{target.name}</b> already exists, with {sessionsText(target.sessions)}. Two exercises
						cannot share a name. Merge them instead?
					</p>
				{:else}
					<p>
						Changes the name in {sessionsText(source.sessions)}{source.plans
							? ' and ' + source.plans + (source.plans === 1 ? ' plan' : ' plans')
							: ''}. Its history, bests and rest time stay with it.
					</p>
				{/if}
			{:else}
				<p>
					For two names that are the same exercise. Everything logged as {name} moves under the name you
					pick.
				</p>
				<label
					>Keep this name<select bind:value
						><option value="">Pick an exercise…</option>
						{#each others as other}<option value={other.name}
								>{other.name} · {sessionsText(other.sessions)}</option
							>{/each}
					</select></label
				>
				{#if target}
					<p class="notice" class:bad={mixed}>
						{sessionsText(source.sessions)} of <b>{name}</b>
						{source.sessions === 1 ? 'joins' : 'join'} the {target.sessions} of
						<b>{target.name}</b>.
						{#if source.plans}{source.plans}
							{source.plans === 1 ? 'plan switches' : 'plans switch'} to {target.name}.{/if}
						The name {name} disappears. This cannot be undone.
						{#if mixed}<b>These two are tracked differently</b>, so the merged history mixes
							weights, reps or holds.{/if}
					</p>
				{/if}
			{/if}
		{:else if !error}<p>Loading…</p>{/if}
		{#snippet actions()}
			{#if mode === 'rename' && target}
				<Btn variant="primary" onclick={() => mergeInto(target?.name ?? '')}
					>Merge into {target.name}</Btn
				>
			{:else}
				<Btn
					variant="primary"
					disabled={!source ||
						saving ||
						(mode === 'merge' ? !target : !value.trim() || value.trim() === name)}
					onclick={save}
					>{mode === 'rename' ? 'Rename' : 'Merge ' + sessionsText(source?.sessions ?? 0)}</Btn
				>
			{/if}
			<Btn disabled={saving} onclick={close}>Cancel</Btn>
		{/snippet}
	</Sheet>
{/if}

<style>
	label {
		display: block;
		margin-top: 14px;
		font: 700 10px/1 Onest;
		color: var(--ink-soft);
		text-transform: uppercase;
		letter-spacing: 0.18em;
	}
	input,
	select {
		display: block;
		margin-top: 6px;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: var(--card-3);
		text-transform: none;
		letter-spacing: normal;
		color: var(--ink);
		padding: 12px;
		width: 100%;
		font: 500 16px Onest;
	}
	.notice,
	.suggest {
		padding: 12px;
		background: color-mix(in oklab, var(--warn) 14%, var(--card));
		color: var(--ink-2);
		border: 1px solid color-mix(in oklab, var(--warn) 30%, var(--line));
		border-radius: 14px;
		overflow-wrap: anywhere;
	}
	input.bad {
		border-color: var(--clay-deep);
		box-shadow: 0 0 0 3px rgba(200, 58, 5, 0.14);
	}
	.notice.bad {
		border-color: color-mix(in oklab, var(--clay) 35%, var(--line));
		background: color-mix(in oklab, var(--clay) 10%, var(--card));
	}
</style>
