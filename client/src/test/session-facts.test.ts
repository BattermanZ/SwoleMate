import { describe, expect, it } from 'vitest';
import {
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

	it('has no average when no session counts', () => {
		expect(summariseSessions([autoClosedEmpty, running], Date.now())).toEqual({
			total: 0,
			averageMinutes: null,
			last30: 0
		});
	});
});
