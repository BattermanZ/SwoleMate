<script lang="ts">
	import { Btn } from '$lib/components/ui';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { REST_CHOICES } from '$lib/rest/restTimes';
	import { clock } from '$lib/today/format';

	/** Where the person chooses how long they rest after an exercise. */
	interface Props {
		exercise: string;
		/** The time chosen now, 0 for no rest timer. */
		seconds: number;
		onChoose: (seconds: number) => void;
		onclose: () => void;
	}
	let { exercise, seconds, onChoose, onclose }: Props = $props();
</script>

<Sheet title="Rest after {exercise}" {onclose} focus="last">
	<p>
		The countdown starts by itself when you log a set. SwoleMate remembers the time for this
		exercise.
	</p>
	<div class="choices">
		{#each REST_CHOICES as choice (choice)}
			<button
				type="button"
				class:on={choice === seconds}
				aria-pressed={choice === seconds}
				onclick={() => onChoose(choice)}
			>
				{choice === 0 ? 'No rest timer' : clock(choice)}
			</button>
		{/each}
	</div>
	{#snippet actions()}
		<Btn variant="primary" onclick={onclose}>Done</Btn>
	{/snippet}
</Sheet>

<style>
	.choices {
		margin-top: 14px;
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	button {
		padding: 7px 12px;
		border-radius: 999px;
		border: 0;
		background: var(--bg-2);
		color: var(--ink-2);
		font:
			700 12px/1 'Onest',
			system-ui,
			sans-serif;
		cursor: pointer;
	}
	button.on {
		background: var(--ink);
		color: var(--card);
	}
</style>
