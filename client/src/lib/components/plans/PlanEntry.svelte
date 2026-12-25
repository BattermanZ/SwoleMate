<script lang="ts">
	import { Btn } from '$lib/components/ui';
	import {
		canTrack,
		summaryOf,
		type DraftExercise,
		type Mark,
		type Tracked
	} from '$lib/plans/draft';

	/**
	 * One exercise of a plan: a line that opens on tap to show what it tracks,
	 * a note and its settings. It changes nothing itself: the editor does.
	 */
	interface Props {
		exercise: DraftExercise;
		/** Its place in the plan, from 0. */
		index: number;
		/** How many exercises the plan has. */
		count: number;
		open: boolean;
		dragging: boolean;
		/** What the server refused about this exercise. */
		marks: Mark[];
		/** Shown, and not to be changed: there is no connection. */
		locked?: boolean;
		ontoggle: () => void;
		onmove: (by: -1 | 1) => void;
		ongrip: (event: PointerEvent) => void;
		onname: (value: string) => void;
		onnotes: (value: string) => void;
		ontrack: (what: Tracked, on: boolean) => void;
		onsetting: (settingId: string, part: 'key' | 'value', value: string) => void;
		onaddsetting: () => void;
		onremovesetting: (settingId: string) => void;
		onremove: () => void;
	}
	let {
		exercise,
		index,
		count,
		open,
		dragging,
		marks,
		locked = false,
		ontoggle,
		onmove,
		ongrip,
		onname,
		onnotes,
		ontrack,
		onsetting,
		onaddsetting,
		onremovesetting,
		onremove
	}: Props = $props();

	const OPTIONS: Array<[Tracked, string]> = [
		['reps', 'Reps'],
		['time', 'Time'],
		['weight', 'Weight'],
		['perSide', 'Per side'],
		['split', 'Left and right apart']
	];

	let called = $derived(exercise.name.trim() || `exercise ${index + 1}`);
	let textsAt = $derived((field: Mark['field']) => [
		...new Set(marks.filter((mark) => mark.field === field).map((mark) => mark.text))
	]);
	let markedSettings = $derived(
		new Set(marks.filter((mark) => mark.field === 'settings').map((mark) => mark.settingId))
	);

	/** A refused setting marks its empty half, or both when neither is empty. */
	function settingIsBad(settingId: string, own: string, other: string): boolean {
		if (!markedSettings.has(settingId)) return false;
		return own.trim() === '' || other.trim() !== '';
	}

	/**
	 * The note on one line. A note written on Today can hold several, and a
	 * one-line field drops the breaks: "Feet high" and "Slow down" would be
	 * saved as "Feet highSlow down" at the first letter typed.
	 */
	let noteLine = $derived(exercise.notes.replace(/\s*[\r\n]\s*/g, ' '));

	const valueOf = (event: Event) => (event.currentTarget as HTMLInputElement).value;
</script>

<div class="entry" class:bad={marks.length > 0} class:dragging data-entry={exercise.id}>
	<div class="bar">
		<span class="grip" title="Drag to reorder" aria-hidden="true" onpointerdown={ongrip}>⋮⋮</span>
		<button class="mid" type="button" aria-expanded={open} onclick={ontoggle}>
			<div class="t">{index + 1}. {exercise.name.trim() || 'Unnamed exercise'}</div>
			<div class="s">{summaryOf(exercise)}</div>
		</button>
		<button
			class="mv"
			type="button"
			data-move="-1"
			disabled={locked || index === 0}
			aria-label="Move {called} up"
			onclick={() => onmove(-1)}>↑</button
		>
		<button
			class="mv"
			type="button"
			data-move="1"
			disabled={locked || index === count - 1}
			aria-label="Move {called} down"
			onclick={() => onmove(1)}>↓</button
		>
	</div>

	{#if open}
		<fieldset class="cfg" disabled={locked}>
			<label>
				<span class="lbl">Exercise</span>
				<input
					class="input"
					class:bad={textsAt('exercise').length > 0}
					aria-invalid={textsAt('exercise').length > 0}
					value={exercise.name}
					oninput={(event) => onname(valueOf(event))}
				/>
				{#each textsAt('exercise') as text (text)}
					<div class="field-err">{text}</div>
				{/each}
			</label>

			<div role="group" aria-label="It tracks">
				<span class="lbl">It tracks</span>
				<div class="chips">
					{#each OPTIONS as [what, label] (what)}
						<button
							class="chip"
							class:on={exercise[what]}
							type="button"
							aria-pressed={exercise[what]}
							disabled={!canTrack(exercise, what)}
							onclick={() => ontrack(what, !exercise[what])}
						>
							{#if exercise[what]}<span aria-hidden="true">✓</span>{/if}
							{label}
						</button>
					{/each}
				</div>
				{#each textsAt('tracks') as text (text)}
					<div class="field-err">{text}</div>
				{/each}
			</div>

			<label>
				<span class="lbl">Note for next time</span>
				<input
					class="input"
					class:bad={textsAt('notes').length > 0}
					aria-invalid={textsAt('notes').length > 0}
					value={noteLine}
					placeholder="Cues, tempo…"
					oninput={(event) => onnotes(valueOf(event))}
				/>
				{#each textsAt('notes') as text (text)}
					<div class="field-err">{text}</div>
				{/each}
			</label>

			<div role="group" aria-label="Settings">
				<span class="lbl">Settings</span>
				{#each exercise.settings as setting, place (setting.id)}
					<div class="setting-row">
						<input
							class="input"
							class:bad={settingIsBad(setting.id, setting.key, setting.value)}
							aria-invalid={settingIsBad(setting.id, setting.key, setting.value)}
							value={setting.key}
							placeholder="Seat, band, pin…"
							aria-label="Setting {place + 1}"
							oninput={(event) => onsetting(setting.id, 'key', valueOf(event))}
						/>
						<input
							class="input"
							class:bad={settingIsBad(setting.id, setting.value, setting.key)}
							aria-invalid={settingIsBad(setting.id, setting.value, setting.key)}
							value={setting.value}
							placeholder="Value"
							aria-label="Value of setting {place + 1}"
							oninput={(event) => onsetting(setting.id, 'value', valueOf(event))}
						/>
						<button
							class="x-btn"
							type="button"
							aria-label="Remove setting {place + 1}"
							onclick={() => onremovesetting(setting.id)}>✕</button
						>
					</div>
				{/each}
				{#each textsAt('settings') as text (text)}
					<div class="field-err">{text}</div>
				{/each}
				<div class="add-setting">
					<Btn variant="soft" size="sm" onclick={onaddsetting}>+ Setting</Btn>
				</div>
			</div>

			{#each textsAt('other') as text (text)}
				<div class="field-err">{text}</div>
			{/each}

			<div class="remove">
				<Btn variant="danger" size="sm" onclick={onremove}>Remove from plan</Btn>
			</div>
		</fieldset>
	{/if}
</div>

<style>
	.entry {
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 16px;
		overflow: hidden;
	}
	.entry.bad {
		border-color: var(--clay-deep);
	}
	.entry.dragging {
		opacity: 0.45;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 8px 8px 4px;
	}
	.grip {
		width: 30px;
		height: 40px;
		display: grid;
		place-items: center;
		color: var(--ink-dim);
		cursor: grab;
		font: 800 16px/1 'Onest';
		flex: none;
		/* A finger on the handle drags the line. It never scrolls the page. */
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}
	.mid {
		flex: 1;
		min-width: 0;
		text-align: left;
		border: 0;
		background: transparent;
		color: inherit;
		padding: 4px 0;
		cursor: pointer;
	}
	.mid .t {
		font: 800 15px/1.2 'Onest';
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mid .s {
		margin-top: 3px;
		font: 600 11px/1.3 'Onest';
		color: var(--ink-soft);
		overflow-wrap: anywhere;
	}
	.mv {
		width: 36px;
		height: 36px;
		border: 0;
		border-radius: 10px;
		background: var(--bg-2);
		color: var(--ink-2);
		font: 800 14px/1 'Onest';
		flex: none;
		cursor: pointer;
	}
	.mv:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.cfg {
		/* A fieldset, so one switch locks everything in it. */
		border: 0;
		margin: 0;
		min-width: 0;
		border-top: 1px solid var(--line);
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		background: var(--card);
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
	.input.bad {
		border-color: var(--clay-deep);
		box-shadow: 0 0 0 3px rgba(200, 58, 5, 0.14);
	}
	.field-err {
		margin-top: 6px;
		font: 600 12px/1.3 'Onest';
		color: var(--clay-text);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 7px 12px;
		border-radius: 999px;
		border: 0;
		background: var(--bg-2);
		color: var(--ink-2);
		font: 700 12px/1 'Onest';
		cursor: pointer;
	}
	.chip.on {
		background: var(--ink);
		color: var(--card);
	}
	.chip:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	.setting-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 38px;
		gap: 6px;
		align-items: center;
	}
	.setting-row + .setting-row {
		margin-top: 6px;
	}
	.x-btn {
		height: 38px;
		border: 0;
		border-radius: 10px;
		background: color-mix(in oklab, var(--clay) 10%, transparent);
		color: var(--clay-text);
		font: 800 13px/1 'Onest';
		cursor: pointer;
	}
	.add-setting {
		margin-top: 8px;
	}
	.remove {
		align-self: flex-start;
	}
</style>
