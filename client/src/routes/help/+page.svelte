<script lang="ts">
	import { Btn, Card, PageHero } from '$lib/components/ui';
	import HelpDesktop from '$lib/components/help/HelpDesktop.svelte';
	import { isDesktop, isDesktopView } from '$lib/stores/viewport';
	import { openConfirm } from '$lib/stores/confirm';

	let desktop = $derived(isDesktopView($isDesktop));

	async function resetUiPreferences() {
		if (
			!(await openConfirm({
				title: 'Reset local UI preferences?',
				message: 'Clears theme and legacy settings.',
				confirmLabel: 'Reset'
			}))
		) {
			return;
		}
		const keys = [
			'theme',
			'progress.selectedExercise',
			'progress.selectedTab',
			'unitPreference',
			'restTimer',
			'autoEndTimeout',
			'viewDensity',
			'accentColor'
		];
		for (const k of keys) {
			try {
				localStorage.removeItem(k);
			} catch {
				/* ignore */
			}
		}
		window.location.reload();
	}
</script>

{#snippet hero()}
	<PageHero kicker="► Help">
		{#snippet title()}Quick guidance, <em>safe resets.</em>{/snippet}
		{#snippet sub()}How to use SwoleMate, plus a place to clear local UI state if something feels
			stuck.{/snippet}
	</PageHero>
{/snippet}

{#snippet howToCard()}
	<Card>
		{#snippet title()}How to use{/snippet}
		{#snippet lede()}The workflow is built to be fast and repeatable.{/snippet}
		<div class="walk">
			<div class="step">
				<div class="t">Today</div>
				<div>
					Start a session → add exercises → log sets, notes, and settings → mark exercises done →
					end the session with your mood.
				</div>
			</div>
			<div class="step">
				<div class="t">History</div>
				<div>
					Search and filter past sessions, then review set schemes and notes without leaving the
					page.
				</div>
			</div>
			<div class="step">
				<div class="t">Progress</div>
				<div>
					See whether each exercise goes up, holds or goes down, and tap one for its own page.
					Overview shows your training calendar, the last 30 days and your newest bests.
				</div>
			</div>
		</div>
	</Card>
{/snippet}

{#snippet goodToKnowCard()}
	<Card>
		{#snippet title()}Good to know{/snippet}
		<ul>
			<li>Theme toggles from the top bar — persists across reloads.</li>
			<li>If you use multiple devices, backups are the safest portability path.</li>
			<li>Personal MCP tokens are shown once. Rotate or revoke if you lose one.</li>
			<li>Marked-done exercises lock editing until you tap Edit.</li>
		</ul>
	</Card>
{/snippet}

{#snippet troubleshootCard()}
	<Card>
		{#snippet title()}Troubleshooting{/snippet}
		{#snippet lede()}If the theme or page state gets weird, a local reset usually fixes it.{/snippet}
		<Btn variant="ink" onclick={resetUiPreferences}>↻ Reset local UI preferences</Btn>
	</Card>
{/snippet}

{#if desktop}
	<HelpDesktop {hero} {howToCard} {goodToKnowCard} {troubleshootCard} />
{:else}
	<div class="page">
		{@render hero()}
		{@render howToCard()}
		{@render goodToKnowCard()}
		{@render troubleshootCard()}
	</div>
{/if}

<style>
	.page {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.walk {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.step {
		background: var(--card-3);
		border: 1px solid var(--line);
		border-radius: 12px;
		padding: 12px;
	}
	.step .t {
		font:
			800 14px/1 'Onest',
			system-ui,
			sans-serif;
		margin-bottom: 4px;
		letter-spacing: -0.01em;
	}
	.step div:last-child {
		font:
			500 13px/1.5 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-2);
	}
	ul {
		margin: 0;
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	li {
		font:
			500 14px/1.5 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-2);
	}
</style>
