<script lang="ts">
	import Layout from '../../routes/workouts/+layout.svelte';
	import SessionPage from '../../routes/workouts/[id]/+page.svelte';
	import type { HistoryData } from '../../routes/workouts/+layout';
	import type { SessionPageData } from '../../routes/workouts/[id]/+page';

	/** History as SvelteKit puts it together: the layout, and the open session in it. */
	interface Props {
		history: HistoryData;
		open?: SessionPageData;
	}
	let { history, open }: Props = $props();
</script>

<Layout data={history}>
	{#if open}<SessionPage data={open} />{/if}
</Layout>
