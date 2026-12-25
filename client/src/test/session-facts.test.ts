import { describe, expect, it } from 'vitest';
import {
	byMinutes,
	lengthText,
	sessionCounts,
	sessionIsRunning,
	sessionMinutes,
	summariseSessions
} from '$lib/sessions/facts';
import type { Workout } from '$lib/types';

// What the server sends for four kinds of session. The three facts are the
// server's: the client reads them and never compares the times itself.
const endedByHand: Workout = {
	id: 1,
	date: '2026-05-04T17:00:00Z',
	start_time: '2026-05-04T17:00:00Z',
	end_time: '2026-05-04T17:40:00Z',
	running: false,
	counts: true,
	duration_minutes: 40
};
const autoClosed: Workout = {
	id: 2,
	date: '2026-05-20T17:00:00Z',
	start_time: '2026-05-20T17:00:00Z',
	end_time: '2026-05-20T17:51:00Z',
	auto_closed_at: '2026-05-20T18:21:30Z',
	running: false,
	counts: true,
	duration_minutes: 51
};
// Closed by the app with nothing logged: it ends when it started.
const autoClosedEmpty: Workout = {
	id: 3,
	date: '2026-05-21T17:00:00Z',
	start_time: '2026-05-21T17:00:00Z',
	end_time: '2026-05-21T17:00:00Z',
	auto_closed_at: '2026-05-21T17:30:30Z',
	running: false,
	counts: false,
	duration_minutes: null
};
const running: Workout = {
	id: 4,
	date: '2026-05-22T17:00:00Z',
	start_time: '2026-05-22T17:00:00Z',
	end_time: '2026-05-22T17:00:00Z',
	running: true,
	counts: false,
	duration_minutes: null
};

describe('session facts', () => {
	it('a session the app closed with nothing logged is not running', () => {
		expect(sessionIsRunning(autoClosedEmpty)).toBe(false);
		expect(sessionIsRunning(running)).toBe(true);
		expect(sessionIsRunning(endedByHand)).toBe(false);
	});

	it('its length reads in words, also when it has none', () => {
		expect([endedByHand, autoClosedEmpty, running].map(lengthText)).toEqual([
			'40 min',
			'no length',
			'still running'
		]);
	});

	it('only an ended session with a length counts, and only it has minutes', () => {
		expect([endedByHand, autoClosed, autoClosedEmpty, running].map(sessionCounts)).toEqual([
			true,
			true,
			false,
			false
		]);
		expect([endedByHand, autoClosed, autoClosedEmpty, running].map(sessionMinutes)).toEqual([
			40,
			51,
			null,
			null
		]);
	});

	it('summarises the sessions that count: how many, their average length, the last 30 days', () => {
		const now = new Date('2026-06-10T12:00:00Z').getTime();
		// 40 and 51 minutes: 45.5 on average, shown as 46. The session of 4 May is
		// more than 30 days before 10 June.
		expect(summariseSessions([endedByHand, autoClosed, autoClosedEmpty, running], now)).toEqual({
			total: 2,
			averageMinutes: 46,
			last30: 1
		});
	});

	it('starts the last 30 days at midnight, 29 days before today', () => {
		// Times of this device, as the page reads them.
		const now = new Date(2026, 5, 10, 12, 0).getTime();
		const startingAt = (...at: [number, number, number, number, number]): Workout => ({
			...endedByHand,
			start_time: new Date(...at).toISOString()
		});
		const justInside = startingAt(2026, 4, 12, 0, 30);
		// Less than 30 times 24 hours before now, yet on the day before the window.
		const justOutside = startingAt(2026, 4, 11, 23, 30);

		expect(summariseSessions([justInside, justOutside], now).last30).toBe(1);
	});

	it('sorts by length with the sessions that have none last, either way', () => {
		const sessions = [autoClosedEmpty, endedByHand, running, autoClosed];
		const ids = (order: 'longest' | 'shortest') =>
			[...sessions].sort(byMinutes(order)).map((session) => session.id);

		expect(ids('longest')).toEqual([2, 1, 3, 4]);
		expect(ids('shortest')).toEqual([1, 2, 3, 4]);
	});

	it('has no average when no session counts', () => {
		expect(summariseSessions([autoClosedEmpty, running], Date.now())).toEqual({
			total: 0,
			averageMinutes: null,
			last30: 0
		});
	});
});
