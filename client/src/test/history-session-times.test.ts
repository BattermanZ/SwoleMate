import { afterEach, describe, expect, it, vi } from 'vitest';
import { readTypedTimes, typedTimesOf } from '$lib/history/sessionTimes';
import type { Workout } from '$lib/types';

const NOW = new Date(2026, 11, 24, 18).getTime();
const START = new Date(2026, 11, 20, 10, 40, 17, 250);
const END = new Date(2026, 11, 20, 11, 40, 42);

const SESSION: Workout = {
	id: 9,
	date: START.toISOString(),
	start_time: START.toISOString(),
	end_time: END.toISOString(),
	running: false,
	counts: true,
	duration_minutes: 60
};
const read = (typed: Partial<{ start: string; end: string }>, now = NOW) =>
	readTypedTimes({ ...typedTimesOf(SESSION), ...typed }, SESSION, now);

describe('the times a person types for a session', () => {
	it('start from those of the session, to the minute, on the clock of the device', () => {
		expect(typedTimesOf(SESSION)).toEqual({ start: '2026-12-20T10:40', end: '2026-12-20T11:40' });
	});

	it('are sent as moments, and a field nobody touched keeps its seconds', () => {
		expect(read({ end: '2026-12-20T11:55' })).toEqual({
			times: {
				start_time: START.toISOString(),
				end_time: new Date(2026, 11, 20, 11, 55).toISOString()
			}
		});
	});

	it('may cross midnight', () => {
		expect(read({ start: '2026-12-20T23:30', end: '2026-12-21T00:20' })).toHaveProperty('times');
	});

	it.each([
		['before the start', '2026-12-20T10:39'],
		['at the start', '2026-12-20T10:40'],
		['on a day before', '2026-12-19T11:40']
	])('are refused with an end %s', (_, end) => {
		expect(read({ end })).toEqual({ refusal: 'The end must be after the start.' });
	});

	it('are refused for a session longer than a day, and taken for a day exactly', () => {
		const start = '2026-12-20T10:00';
		expect(read({ start, end: '2026-12-21T10:01' })).toEqual({
			refusal: 'A session cannot be longer than a day. Check the dates.'
		});
		expect(read({ start, end: '2026-12-21T10:00' })).toHaveProperty('times');
	});

	it('are refused with an end that is still to come', () => {
		const typed = { start: '2026-12-24T17:30', end: '2026-12-24T18:30' };
		expect(read(typed)).toEqual({ refusal: 'The end is still to come.' });
	});

	it('are refused with an empty field', () => {
		expect(read({ start: '' })).toEqual({ refusal: 'Fill in both the start and the end.' });
	});

	describe('in the hour that comes twice', () => {
		afterEach(() => vi.unstubAllEnvs());

		it('stay in the turn of that hour the session was in', () => {
			vi.stubEnv('TZ', 'Europe/Amsterdam');
			// 02:30 for the second time that night, to 03:10: 40 minutes.
			const night: Workout = {
				...SESSION,
				start_time: '2026-10-25T01:30:00.000Z',
				end_time: '2026-10-25T02:10:00.000Z'
			};
			expect(typedTimesOf(night)).toEqual({ start: '2026-10-25T02:30', end: '2026-10-25T03:10' });
			const times = { start: '2026-10-25T02:20', end: '2026-10-25T02:50' };
			expect(readTypedTimes(times, night, NOW)).toEqual({
				times: { start_time: '2026-10-25T01:20:00.000Z', end_time: '2026-10-25T01:50:00.000Z' }
			});
			// A day on the other side of the change is read by its own clock.
			const before = { start: '2026-10-20T10:00', end: '2026-10-20T11:00' };
			expect(readTypedTimes(before, night, NOW)).toEqual({
				times: { start_time: '2026-10-20T08:00:00.000Z', end_time: '2026-10-20T09:00:00.000Z' }
			});
		});
	});
});
