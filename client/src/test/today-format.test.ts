import { describe, expect, it } from 'vitest';
import { clock, dayLabel, decimal, parseClock } from '$lib/today/format';

describe('how Today writes its figures', () => {
	it('writes half kilos with a comma', () => {
		expect(decimal(62.5)).toBe('62,5');
		expect(decimal(60)).toBe('60');
	});

	it('writes a length as minutes and seconds, under a minute too', () => {
		expect(clock(75)).toBe('1:15');
		expect(clock(45)).toBe('0:45');
		expect(clock(5)).toBe('0:05');
		expect(clock(600)).toBe('10:00');
	});

	it('names a day by its weekday, its number and its month', () => {
		expect(dayLabel(new Date(2026, 11, 20))).toBe('Sun 20 Dec');
		expect(dayLabel(new Date(2027, 0, 1))).toBe('Fri 1 Jan');
	});
});

describe('a length the person types', () => {
	it.each([
		['1:15', 75],
		['0:45', 45],
		['75', 75],
		[' 2 : 05 ', 125],
		// The number keys of a phone have no colon.
		['1.15', 75],
		['1,15', 75]
	])('reads %s as %i seconds', (typed, seconds) => {
		expect(parseClock(typed)).toBe(seconds);
	});

	it.each(['', 'abc', '1:', '-5', '1:2:3'])('reads nothing in "%s"', (typed) => {
		expect(parseClock(typed)).toBeNull();
	});
});
