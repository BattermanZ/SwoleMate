<script lang="ts">
	import { PageHero, Btn } from '$lib/components/ui';

	interface Props {
		showDemoAction?: boolean;
		loading?: boolean;
		onStart?: () => void;
		onUseTemplate?: () => void;
		onDemo?: () => void;
	}
	let { showDemoAction = false, loading = false, onStart, onUseTemplate, onDemo }: Props = $props();
</script>

<PageHero kicker="► No session yet">
	{#snippet title()}Ready when <em>you are.</em>{/snippet}
	{#snippet sub()}Start a fresh session or pick one of your plans.{/snippet}

	<div class="ctas">
		<Btn variant="primary" block onclick={onStart} disabled={loading}>▶ Start session</Btn>
		<Btn variant="soft" block onclick={onUseTemplate} disabled={loading}>Use a plan</Btn>
		{#if showDemoAction}
			<Btn variant="ghost" block onclick={onDemo} disabled={loading}>Load demo</Btn>
		{/if}
	</div>
</PageHero>

<style>
	.ctas {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
</style>
