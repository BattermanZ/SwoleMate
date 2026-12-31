import { waitFor } from '@testing-library/svelte';
import { nameKey } from '$lib/exercises/names';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseRestTime as send, getRestTimes, type ApiError } from '$lib/api';
import { setActiveUserId } from '$lib/auth/scope';
import {
	chooseRestTime,
	followRestTimes,
	loadRestTimes,
	restSecondsOf,
	restTimes,
	syncRestTimes
} from '$lib/rest/restTimes';
import type { RestTime } from '$lib/types';

vi.mock('$lib/api', () => ({ chooseRestTime: vi.fn(), getRestTimes: vi.fn() }));

const NO_NETWORK = new TypeError('Failed to fetch');

/** The server's copy, which every device reads. */
let server: RestTime[] = [];

function online() {
	vi.mocked(getRestTimes).mockImplementation(async () => [...server]);
	vi.mocked(send).mockImplementation(async (choice) => {
		const time = { exercise_key: nameKey(choice.exercise_type), rest_seconds: choice.rest_seconds };
		server = [...server.filter((other) => other.exercise_key !== time.exercise_key), time];
		return time;
	});
}

function offline() {
	vi.mocked(getRestTimes).mockRejectedValue(NO_NETWORK);
	vi.mocked(send).mockRejectedValue(NO_NETWORK);
}

const rest = (exercise: string) => restSecondsOf(get(restTimes), exercise);

/** A page opened anew: only what the device stores is left. */
function reload() {
	loadRestTimes();
}

describe('the rest time of an exercise', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		server = [];
		setActiveUserId(1);
		loadRestTimes();
		online();
	});
	it('uses the renamed rest even if the list refresh fails', async () => {
		server = [{ exercise_key: 'front plank', rest_seconds: 45 }];
		await syncRestTimes();
		offline();
		await chooseRestTime('Plank', 120);
		vi.mocked(send).mockResolvedValue({ exercise_key: 'front plank', rest_seconds: 120 });
		await syncRestTimes();
		reload();
		expect(rest('Front plank')).toBe(120);
	});
	it('sends a long name as typed after a disconnected choice', async () => {
		const name = 'İ' + 'a'.repeat(79);
		offline();
		await chooseRestTime(name, 60);
		reload();
		online();
		await syncRestTimes();
		expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ exercise_type: name }));
		expect(get(restTimes).unsent).toEqual([]);
	});

	it('is 1:30 until the person chooses, for a name like "constructor" too', () => {
		expect(rest('Never seen')).toBe(90);
		expect(rest('constructor')).toBe(90);
	});

	it('is remembered under the one rule for names', async () => {
		await chooseRestTime('Seated row', 120);
		expect(rest(' SEATED ROW')).toBe(120);
		expect(rest('Seated  row')).toBe(90);
		await chooseRestTime('seated Row', 0);
		expect(rest('Seated row')).toBe(0);
		expect(server).toEqual([{ exercise_key: 'seated row', rest_seconds: 0 }]);
	});

	it('is offered on a browser that never chose it', async () => {
		server = [{ exercise_key: 'plank', rest_seconds: 45 }];
		await syncRestTimes();
		expect(rest('Plank')).toBe(45);
		offline();
		reload();
		expect(rest('Plank')).toBe(45);
	});

	it('is kept when chosen offline, across a reload, and sent with its own time', async () => {
		offline();
		const before = Date.now();
		await chooseRestTime('Plank', 180);
		reload();
		expect(rest('Plank')).toBe(180);
		expect(server).toEqual([]);

		online();
		await syncRestTimes();
		expect(server).toEqual([{ exercise_key: 'plank', rest_seconds: 180 }]);
		const sent = vi.mocked(send).mock.lastCall![0];
		expect(new Date(sent.chosen_at).getTime()).toBeGreaterThanOrEqual(before);

		// Sent once, not at every start.
		vi.mocked(send).mockClear();
		await syncRestTimes();
		expect(send).not.toHaveBeenCalled();
	});

	it('gives way to a newer choice the server already has', async () => {
		offline();
		await chooseRestTime('Plank', 180);
		online();
		server = [{ exercise_key: 'plank', rest_seconds: 60 }];
		vi.mocked(send).mockResolvedValue({ exercise_key: 'plank', rest_seconds: 60 });
		await syncRestTimes();
		expect(rest('Plank')).toBe(60);
	});

	it('keeps the last of two quick choices while the first is on its way', async () => {
		const first = chooseRestTime('Plank', 60);
		const second = chooseRestTime('Plank', 300);
		expect(rest('Plank')).toBe(300);
		await Promise.all([first, second]);
		expect(rest('Plank')).toBe(300);
		expect(server).toEqual([{ exercise_key: 'plank', rest_seconds: 300 }]);
	});

	it('sends the others when the server refuses one', async () => {
		offline();
		await chooseRestTime('Plank', 60);
		await chooseRestTime('Row', 45);
		online();
		const refusal = Object.assign(new Error('Bad request'), { status: 400 }) as ApiError;
		vi.mocked(send).mockRejectedValueOnce(refusal);
		await syncRestTimes();
		expect(server).toEqual([{ exercise_key: 'row', rest_seconds: 45 }]);
		expect(rest('Plank')).toBe(60);
	});

	it('is not shown to another account, nor written under it by a late answer', async () => {
		await chooseRestTime('Plank', 60);
		let answer: (list: RestTime[]) => void = () => {};
		vi.mocked(getRestTimes).mockReturnValue(new Promise((resolve) => (answer = resolve)));
		const asked = syncRestTimes();
		await waitFor(() => expect(getRestTimes).toHaveBeenCalledTimes(2));

		setActiveUserId(2);
		reload();
		expect(rest('Plank')).toBe(90);
		answer([{ exercise_key: 'plank', rest_seconds: 60 }]);
		await asked;
		expect(rest('Plank')).toBe(90);
		expect(localStorage.getItem('swolemate:u2:offline.today.restTimes')).toBeNull();
	});

	it('does not lose what another tab kept meanwhile', async () => {
		offline();
		const other = {
			saved: [],
			unsent: [{ key: 'row', seconds: 45, chosenAt: '2026-03-02T10:00:00.000Z' }]
		};
		localStorage.setItem('swolemate:u1:offline.today.restTimes', JSON.stringify(other));
		await chooseRestTime('Plank', 60);
		reload();
		expect([rest('Row'), rest('Plank')]).toEqual([45, 60]);
	});

	it('is sent by whatever page is open, when the connection or the app comes back', async () => {
		offline();
		const stop = followRestTimes();
		await chooseRestTime('Plank', 60);
		online();
		window.dispatchEvent(new Event('online'));
		await waitFor(() => expect(server).toHaveLength(1));

		// Changed on another device while this one was in the pocket.
		server = [{ exercise_key: 'plank', rest_seconds: 300 }];
		document.dispatchEvent(new Event('visibilitychange'));
		await waitFor(() => expect(rest('Plank')).toBe(300));

		stop();
		vi.mocked(getRestTimes).mockClear();
		window.dispatchEvent(new Event('online'));
		document.dispatchEvent(new Event('visibilitychange'));
		await syncRestTimes();
		expect(getRestTimes).toHaveBeenCalledTimes(1);
	});

	it('still reaches the server when the device has no room to keep it', async () => {
		await syncRestTimes();
		const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new DOMException('full', 'QuotaExceededError');
		});
		await chooseRestTime('Plank', 60);
		full.mockRestore();
		expect(server).toEqual([{ exercise_key: 'plank', rest_seconds: 60 }]);
		expect(rest('Plank')).toBe(60);
	});
});
