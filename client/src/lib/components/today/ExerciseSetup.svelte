<script lang="ts">
	import { Chk } from '$lib/components/ui';
	import type { UiExercise, UiSet } from '$lib/today/types';

	/**
	 * What the exercise card keeps folded under "Mark done": the equipment
	 * settings, what the exercise tracks, the correction of a logged set and
	 * the removal of the exercise. Folded, it shows the saved settings.
	 */
	interface Props {
		exercise: UiExercise;
		disabled?: boolean;
		/** A hold is counting down: correcting a set or dropping the time would end it. */
		holding?: boolean;
		onEditSet?: (set: UiSet) => void;
		onRemoveSet?: (setId: number) => void;
		onDelete?: () => void;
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
		holding = false,
		onEditSet,
		onRemoveSet,
		onDelete,
		onAddSetting,
		onRemoveSetting,
		onUpdateSetting,
		onTogglePerSideWeight,
		onToggleSplitWeight,
		onUpdateTracking
	}: Props = $props();

	let open = $state(false);
	let newSettingKey = $state('');
	let newSettingValue = $state('');

	let tracksReps = $derived(exercise.tracksReps ?? true);
	let tracksTime = $derived(exercise.tracksTime ?? false);
	let tracksWeight = $derived(exercise.tracksWeight ?? true);

	function addSetting() {
		const k = newSettingKey.trim();
		const v = newSettingValue.trim();
		if (!k || !v) return;
		onAddSetting?.(k, v);
		newSettingKey = '';
		newSettingValue = '';
	}

	function setTracking(patch: Partial<{ reps: boolean; time: boolean; weight: boolean }>) {
		const next = {
			reps: patch.reps ?? tracksReps,
			time: patch.time ?? tracksTime,
			weight: patch.weight ?? tracksWeight
		};
		if (next.time) next.reps = false;
		if (!next.reps && !next.time) next.reps = true;
		onUpdateTracking?.(next);
	}

	function togglePerSide(enabled: boolean) {
		onTogglePerSideWeight?.(enabled);
		if (!enabled) onToggleSplitWeight?.(false);
	}
</script>

<section class="setup">
	<button
		class="toggle"
		type="button"
		onclick={() => (open = !open)}
		aria-expanded={open}
		aria-controls="ex-setup-{exercise.id}"
	>
		<span class="left">
			<span class="h">Settings and sets</span>
			{#if !open}
				{#each exercise.settings as s (s.id)}
					<span class="setting-chip"
						><span class="k">{s.key}</span><span class="v">{s.value}</span></span
					>
				{/each}
			{/if}
		</span>
		<span class="caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
	</button>

	{#if open}
		<div class="body" id="ex-setup-{exercise.id}">
			<div class="group">
				<h5>Equipment <em>seat, bench angle, band…</em></h5>
				<div class="settings">
					{#each exercise.settings as s (s.id)}
						<div class="setting-row">
							<input
								class="input"
								value={s.key}
								placeholder="Setting"
								aria-label="Setting"
								oninput={(e) => onUpdateSetting?.(s.id, e.currentTarget.value, s.value)}
							/>
							<input
								class="input"
								value={s.value}
								placeholder="Value"
								aria-label="Value"
								oninput={(e) => onUpdateSetting?.(s.id, s.key, e.currentTarget.value)}
							/>
							<button
								class="x-btn"
								type="button"
								aria-label="Remove setting"
								onclick={() => onRemoveSetting?.(s.id)}>✕</button
							>
						</div>
					{/each}
					<div class="setting-row">
						<input
							class="input"
							bind:value={newSettingKey}
							placeholder="Bench angle"
							aria-label="New setting"
							onkeydown={(e) => e.key === 'Enter' && addSetting()}
						/>
						<input
							class="input"
							bind:value={newSettingValue}
							placeholder="30°"
							aria-label="New value"
							onkeydown={(e) => e.key === 'Enter' && addSetting()}
						/>
						<button
							class="add-btn"
							type="button"
							onclick={addSetting}
							disabled={!newSettingKey.trim() || !newSettingValue.trim()}>Add</button
						>
					</div>
				</div>
			</div>

			<div class="group">
				<h5>This exercise tracks</h5>
				<div class="tracking">
					{#if !tracksTime}
						<Chk
							label="Reps"
							checked={tracksReps}
							disabled={tracksReps}
							onchange={(v) => setTracking({ reps: v })}
						/>
					{/if}
					<Chk
						label="Time"
						checked={tracksTime}
						disabled={holding}
						onchange={(v) => setTracking({ time: v })}
					/>
					<Chk label="Weight" checked={tracksWeight} onchange={(v) => setTracking({ weight: v })} />
					{#if tracksWeight}
						<Chk label="Per-side" checked={exercise.perSideWeight} onchange={togglePerSide} />
					{/if}
					{#if tracksWeight && exercise.perSideWeight}
						<Chk
							label="Split L/R"
							checked={exercise.splitWeight}
							onchange={(v) => onToggleSplitWeight?.(v)}
						/>
					{/if}
				</div>
			</div>

			{#if exercise.sets.length > 0}
				<div class="group">
					<h5>Logged sets <em>correct or remove one</em></h5>
					<div class="set-actions">
						{#each exercise.sets as set, i (set.id)}
							<div class="set-action-row">
								<span>Set {i + 1}</span>
								<div>
									<button type="button" onclick={() => onEditSet?.(set)} disabled={holding}
										>Edit</button
									>
									<button type="button" onclick={() => onRemoveSet?.(set.id)}>Remove</button>
								</div>
							</div>
						{/each}
					</div>
				</div>
			{/if}

			<button class="remove" type="button" onclick={onDelete} {disabled}>
				Remove this exercise
			</button>
		</div>
	{/if}
</section>

<style>
	.setup {
		margin-top: 14px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.toggle {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		background: transparent;
		border: 0;
		padding: 0;
		cursor: pointer;
		color: inherit;
		text-align: left;
	}
	.left {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px;
		min-width: 0;
	}
	.h {
		font:
			700 11px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--ink-soft);
	}
	.caret {
		flex: none;
		width: 24px;
		height: 24px;
		display: grid;
		place-items: center;
		border-radius: 8px;
		background: var(--bg-2);
		color: var(--ink-soft);
		font:
			700 11px/1 'Onest',
			system-ui,
			sans-serif;
	}
	.setting-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 4px 4px 10px;
		border-radius: 999px;
		background: var(--card-3);
		border: 1px solid var(--line);
		font:
			600 11px/1 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-2);
		max-width: 100%;
	}
	.setting-chip .k {
		font-weight: 700;
		letter-spacing: 0.02em;
		color: var(--ink-soft);
		text-transform: lowercase;
	}
	.setting-chip .v {
		padding: 4px 8px;
		border-radius: 999px;
		background: var(--card);
		color: var(--ink);
		font-variant-numeric: tabular-nums;
		max-width: 140px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.body {
		margin-top: 14px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	h5 {
		margin: 0 0 8px;
		font:
			700 10px/1 'Onest',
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
	h5 em {
		font: italic 400 12px/1 'Instrument Serif';
		letter-spacing: 0;
		text-transform: none;
		color: var(--ink-dim);
	}

	.settings {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.setting-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
		gap: 6px;
		align-items: center;
	}
	.input {
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 10px;
		padding: 9px 10px;
		font:
			500 13px/1.2 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink);
		outline: 0;
		min-width: 0;
		width: 100%;
	}
	.input:focus {
		border-color: var(--clay);
		box-shadow: 0 0 0 3px rgba(255, 94, 31, 0.16);
	}
	.x-btn {
		min-width: 38px;
		height: 38px;
		border: 0;
		border-radius: 10px;
		background: color-mix(in oklab, var(--clay) 10%, transparent);
		color: var(--clay-text);
		font:
			800 13px/1 'Onest',
			system-ui,
			sans-serif;
		cursor: pointer;
	}
	.add-btn {
		min-width: 56px;
		height: 38px;
		border: 0;
		border-radius: 10px;
		background: var(--ink);
		color: var(--card);
		font:
			700 12px/1 'Onest',
			system-ui,
			sans-serif;
		cursor: pointer;
	}
	.add-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.tracking {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.set-actions {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.set-action-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		padding: 8px 10px;
		border-radius: 10px;
		background: var(--card-3);
		font:
			700 11px/1 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}
	.set-action-row div {
		display: flex;
		gap: 6px;
	}
	.set-action-row button {
		border: 0;
		border-radius: 999px;
		padding: 8px 12px;
		background: var(--bg-2);
		color: var(--ink-2);
		font:
			700 11px/1 'Onest',
			system-ui,
			sans-serif;
		cursor: pointer;
	}

	.remove {
		align-self: flex-start;
		border: 0;
		border-radius: 999px;
		padding: 10px 14px;
		background: color-mix(in oklab, var(--clay) 10%, transparent);
		color: var(--clay-text);
		font:
			700 12px/1 'Onest',
			system-ui,
			sans-serif;
		cursor: pointer;
	}
	.remove:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
