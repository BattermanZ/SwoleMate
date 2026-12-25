<script lang="ts">
	import { Btn } from '$lib/components/ui';
	import { confirmRequest } from '$lib/stores/confirm';

	function answer(sure: boolean) {
		const req = $confirmRequest;
		confirmRequest.set(null);
		req?.resolve(sure);
	}
</script>

{#if $confirmRequest}
	{@const req = $confirmRequest}
	<div
		class="backdrop"
		role="presentation"
		onclick={(e) => e.target === e.currentTarget && answer(false)}
		onkeydown={(e) => e.key === 'Escape' && answer(false)}
	>
		<div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
			<h3 id="confirm-title">{req.title}</h3>
			{#if req.message}<p>{req.message}</p>{/if}

			<div class="actions">
				<Btn variant="soft" onclick={() => answer(false)}>{req.cancelLabel}</Btn>
				<Btn variant={req.danger ? 'ink' : 'primary'} onclick={() => answer(true)}>
					{req.confirmLabel}
				</Btn>
			</div>
		</div>
	</div>
{/if}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.5);
		backdrop-filter: blur(4px);
		display: grid;
		place-items: end center;
		padding: 16px;
		padding-bottom: calc(16px + env(safe-area-inset-bottom));
		z-index: 90;
	}
	@media (min-width: 640px) {
		.backdrop {
			place-items: center;
		}
	}
	.modal {
		background: var(--card);
		border-radius: 22px;
		padding: 20px;
		border: 1px solid var(--line);
		box-shadow: 0 20px 40px -12px var(--shadow-strong);
		width: 100%;
		max-width: 420px;
	}
	h3 {
		margin: 0;
		text-align: center;
		font:
			800 20px/1 'Onest',
			system-ui,
			sans-serif;
		letter-spacing: -0.015em;
	}
	p {
		text-align: center;
		margin: 8px 0 0;
		font:
			500 13px/1.45 'Onest',
			system-ui,
			sans-serif;
		color: var(--ink-soft);
	}
	.actions {
		margin-top: 18px;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
	}
</style>
