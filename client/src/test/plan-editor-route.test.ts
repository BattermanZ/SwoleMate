import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The page that holds the plan editor: which plan the address names, and
// when the editor is locked for want of a connection.

const api = vi.hoisted(() => ({
	getExerciseTypes: vi.fn(async () => [] as string[]),
	getLastExerciseData: vi.fn(async () => null)
}));
const stores = vi.hoisted(() => ({ auth: null as unknown, page: null as unknown }));

vi.mock('$lib/api', async (original) => ({
	...(await original<typeof import('$lib/api')>()),
	...api
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => undefined), beforeNavigate: vi.fn() }));
vi.mock('$app/state', async () => {
	const { writable, fromStore } = await import('svelte/store');
	stores.page = writable({ params: { id: 'new' } });
	const state = fromStore(stores.page as Writable<{ params: { id: string } }>);
	return {
		page: {
			get params() {
				return state.current.params;
			}
		}
	};
});
vi.mock('$lib/auth', async () => {
	const { writable } = await import('svelte/store');
	stores.auth = writable({ status: 'authenticated', user: null, offline: false });
	return { auth: { state: stores.auth } };
});

import type { Writable } from 'svelte/store';
import { online } from '$lib/stores/network';
import EditorPage from '../routes/templates/[id]/+page.svelte';

const auth = () => stores.auth as Writable<{ status: string; user: unknown; offline: boolean }>;
const page = () => stores.page as Writable<{ params: { id: string } }>;
const signedIn = (offline: boolean) =>
	auth().set({
		status: 'authenticated',
		user: { id: 7, username: 'ada', role: 'user', must_change_password: false },
		offline
	});
const planName = () => screen.getByPlaceholderText('Leg day, Full body A…');

beforeEach(() => {
	page().set({ params: { id: 'new' } });
	online.set(true);
});

describe('The page of the plan editor', () => {
	it('locks the editor when the app opened with no connection and the browser has none', async () => {
		signedIn(true);
		online.set(false);
		render(EditorPage);

		expect(await screen.findByRole('alert')).toHaveTextContent(
			'No connection. A plan is written and saved online.'
		);
		expect(planName()).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Save plan' })).toBeDisabled();
	});

	it('unlocks it when the connection comes back, without loading the app again', async () => {
		signedIn(true);
		online.set(false);
		render(EditorPage);
		await screen.findByRole('alert');

		await fireEvent(window, new Event('online'));

		await waitFor(() => expect(planName()).toBeEnabled());
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Save plan' })).toBeEnabled();
	});

	it('leaves the editor open when the connection drops in the middle: the save finds out', async () => {
		signedIn(false);
		render(EditorPage);
		await waitFor(() => expect(planName()).toBeEnabled());

		await fireEvent(window, new Event('offline'));

		expect(planName()).toBeEnabled();
		expect(screen.getByRole('button', { name: 'Save plan' })).toBeEnabled();
	});

	it('says so for an address that names no plan', () => {
		signedIn(false);
		page().set({ params: { id: '4x' } });
		render(EditorPage);

		expect(screen.getByText('This address names no plan.')).toBeInTheDocument();
	});
});
