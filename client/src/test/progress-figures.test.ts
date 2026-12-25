import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { progressFigures } from '$lib/progress/figures';
import { summariseSessions } from '$lib/sessions/facts';
import type { Workout } from '$lib/types';

// What Progress works out from the listed sessions. Times are of this device,
// as the page reads them. 10 June 2026 is a Wednesday.
const NOW = new Date(2026, 5, 10, 12, 0).getTime();

let id = 0;
/** A session that started so many days before 10 June, at eight in the morning. */
function session(daysAgo: number, over: Partial<Workout> = {}): Workout {
	const start = new Date(2026, 5, 10 - daysAgo, 8, 0).toISOString();
	id += 1;
	return {
		id,
		date: start,
		start_time: start,
		end_time: start,
		running: false,
		counts: true,
		duration_minutes: 50,
		exercise_count: 4,
		set_count: 12,
		...over
	};
}
const running = (daysAgo: number) =>
	session(daysAgo, { running: true, counts: false, duration_minutes: null });

describe('the figures of Progress', () => {
	it('gives the total and the average History gives', () => {
		const sessions = [
			session(0),
			session(100, { duration_minutes: 41 }),
			session(300, { duration_minutes: 60 }),
			running(0)
		];
		const history = summariseSessions(sessions, NOW);
		const figures = progressFigures(sessions, NOW);
		expect(figures.total).toBe(3);
		expect([figures.total, figures.averageMinutes]).toEqual([
			history.total,
			history.averageMinutes
		]);
		expect(figures.last30.sessions).toBe(history.last30);
	});

	it('counts sessions per week over four whole weeks, today included', () => {
		const sessions = [session(0), session(0), session(13), session(27), session(28)];
		expect(progressFigures(sessions, NOW).perWeek).toBe(1);
	});

	it('counts a day once, however many sessions it had', () => {
		const sessions = [session(0), session(0), session(29), session(30), running(3)];
		expect(progressFigures(sessions, NOW).daysTrained).toBe(2);
	});

	it('puts the 30 days before against the last 30', () => {
		const sessions = [
			session(0),
			session(29, { duration_minutes: 30, set_count: 5 }),
			session(30, { duration_minutes: 45, set_count: 7 }),
			session(59),
			session(60),
			// Its sets are logged; the session itself does not count yet.
			{ ...running(0), set_count: 3 }
		];
		const { last30, before } = progressFigures(sessions, NOW);
		expect(last30).toEqual({ sessions: 2, minutes: 80, sets: 20 });
		expect(before).toEqual({ sessions: 2, minutes: 95, sets: 19 });
	});

	it('lists six months, this one last, also over a new year', () => {
		const january = new Date(2027, 0, 31, 12, 0).getTime();
		const at = (...when: [number, number, number, number, number]) =>
			session(0, { start_time: new Date(...when).toISOString() });
		const sessions = [
			at(2027, 0, 1, 0, 10),
			at(2026, 11, 31, 23, 50),
			at(2026, 11, 1, 0, 0),
			at(2026, 7, 1, 0, 0),
			at(2026, 6, 31, 23, 50)
		];
		expect(progressFigures(sessions, january).months).toEqual([
			{ label: 'Aug', count: 1 },
			{ label: 'Sep', count: 0 },
			{ label: 'Oct', count: 0 },
			{ label: 'Nov', count: 0 },
			{ label: 'Dec', count: 2 },
			{ label: 'Jan', count: 1 }
		]);
	});

	it('draws half a year of days in whole weeks up to today, darker with more exercises', () => {
		const { calendar } = progressFigures(
			[
				session(0, { exercise_count: 3 }),
				session(1, { exercise_count: 4 }),
				session(2, { exercise_count: 3 }),
				session(2, { exercise_count: 3 }),
				session(3, { exercise_count: 0 }),
				running(4)
			],
			NOW
		);
		expect(calendar[0].date.getDay()).toBe(1);
		expect(calendar.length).toBeGreaterThanOrEqual(182);
		expect(calendar.length).toBeLessThan(189);
		expect(calendar[calendar.length - 1].date.toDateString()).toBe(new Date(NOW).toDateString());
		expect(calendar.slice(-6).map((day) => day.level)).toEqual([0, 0, 1, 3, 2, 1]);
	});

	it('has nothing to say of an account without a session that counts', () => {
		const figures = progressFigures([running(0)], NOW);
		expect(figures).toMatchObject({ total: 0, averageMinutes: null, perWeek: 0, daysTrained: 0 });
	});

	describe('where the clock changes', () => {
		const zone = process.env.TZ;
		beforeEach(() => {
			process.env.TZ = 'Europe/Amsterdam';
		});
		afterEach(() => {
			if (zone === undefined) delete process.env.TZ;
			else process.env.TZ = zone;
		});

		// The clock goes forward on 29 March 2026: that day has 23 hours.
		const april = () => new Date(2026, 3, 10, 12, 0).getTime();

		it('draws every day of the calendar once', () => {
			// Else the test runs where no clock changes, and proves nothing.
			expect(new Date(2026, 2, 28).getTimezoneOffset()).not.toBe(
				new Date(2026, 2, 30).getTimezoneOffset()
			);
			const { calendar } = progressFigures([], april());
			for (const [i, { date }] of calendar.entries()) {
				const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
				const following = calendar[i + 1]?.date ?? new Date(2026, 3, 11);
				expect(following.toDateString()).toBe(next.toDateString());
			}
		});

		it('starts the last 30 days at midnight', () => {
			const at = (day: number, hour: number, minute: number) =>
				session(0, { start_time: new Date(2026, 2, day, hour, minute).toISOString() });
			const { last30, before } = progressFigures([at(12, 0, 10), at(11, 23, 30)], april());
			expect([last30.sessions, before.sessions]).toEqual([1, 1]);
		});
	});
});
