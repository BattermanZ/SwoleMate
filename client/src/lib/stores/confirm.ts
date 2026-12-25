import { writable } from 'svelte/store';

export type ConfirmRequest = {
	title: string;
	message?: string;
	confirmLabel: string;
	cancelLabel: string;
	danger: boolean;
	resolve: (sure: boolean) => void;
};

/** The active dialog request, or null when nothing is open. Rendered by ConfirmHost. */
export const confirmRequest = writable<ConfirmRequest | null>(null);

type ConfirmOptions = {
	title: string;
	message?: string;
	confirmLabel?: string;
	cancelLabel?: string;
	danger?: boolean;
};

/** In-app replacement for window.confirm. Resolves true if confirmed, false otherwise. */
export function openConfirm(opts: ConfirmOptions): Promise<boolean> {
	return new Promise((resolve) => {
		confirmRequest.set({
			title: opts.title,
			message: opts.message,
			confirmLabel: opts.confirmLabel ?? 'Confirm',
			cancelLabel: opts.cancelLabel ?? 'Cancel',
			danger: opts.danger ?? false,
			resolve
		});
	});
}
