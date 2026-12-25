import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playTimerChime, unlockTimerChime } from '$lib/audio/timerChime';
import { setActiveUserId } from '$lib/auth/scope';
import { restTimer } from '$lib/rest/restTimer.svelte';

// The countdown follows the clock. The tests move the clock, with and without
// the page's own timers running: a locked phone runs none.

vi.mock('$lib/audio/timerChime', () => ({
	playTimerChime: vi.fn(),
	unlockTimerChime: vi.fn(async () => undefined)
}));

const START = new Date('2026-03-02T10:00:00.000Z');

function pageIs(state: 'visible' | 'hidden') {
	vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
}

/** The phone is locked for so long: the clock goes on and no timer of the page runs. */
function locked(seconds: number) {
	vi.setSystemTime(Date.now() + seconds * 1000);
}

/** The page is open for so long. */
const open = (seconds: number) => vi.advanceTimersByTime(seconds * 1000);

describe('the rest countdown', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.setSystemTime(START);
		setActiveUserId(1);
		pageIs('visible');
		restTimer.resume();
	});

	afterEach(() => {
		restTimer.end();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('shows 50 seconds of 90 after the phone was locked for 40', () => {
		restTimer.start('Seated row', 90);
		expect(restTimer.shown).toEqual({
			exercise: 'Seated row',
			over: false,
			seconds: 90,
			share: 1
		});

		locked(40);
		open(0.25);

		expect(restTimer.shown).toMatchObject({ over: false, seconds: 50 });
		expect(restTimer.shown?.share).toBeCloseTo(50 / 90);
	});

	it('says the rest is over past its end, with the time since', () => {
		restTimer.start('Seated row', 90);
		locked(98);
		open(0.25);

		expect(restTimer.shown).toMatchObject({ over: true, seconds: 8, share: 0 });
		open(60);
		expect(restTimer.shown).toMatchObject({ over: true, seconds: 68 });
	});

	it('is still there after a reload, at the right time', () => {
		restTimer.start('Seated row', 90);
		restTimer.addSeconds(15);
		locked(40);
		restTimer.resume();

		expect(restTimer.shown).toMatchObject({ exercise: 'Seated row', over: false, seconds: 65 });
	});

	it('is not there after a reload once it was ended, or hours later', () => {
		restTimer.start('Seated row', 90);
		restTimer.end();
		restTimer.resume();
		expect(restTimer.shown).toBeNull();

		restTimer.start('Seated row', 90);
		locked(3 * 60 * 60);
		restTimer.resume();
		expect(restTimer.shown).toBeNull();
	});

	it('belongs to the account it was started under', () => {
		restTimer.start('Seated row', 90);

		setActiveUserId(2);
		restTimer.resume();
		expect(restTimer.shown).toBeNull();

		setActiveUserId(1);
		restTimer.resume();
		expect(restTimer.shown).toMatchObject({ exercise: 'Seated row', seconds: 90 });
	});

	it('starts nothing from a stored value it cannot read', () => {
		for (const value of ['{', 'null', '{"exercise":"Plank"}', '{"exercise":1,"startedAt":0}']) {
			localStorage.setItem('swolemate:u1:offline.today.restTimer', value);
			restTimer.resume();
			expect(restTimer.shown).toBeNull();
		}
	});

	it('adds 15 seconds, and ends when it is skipped', () => {
		restTimer.start('Seated row', 90);
		open(10);
		restTimer.addSeconds(15);
		expect(restTimer.shown).toMatchObject({ seconds: 95 });

		restTimer.end();
		expect(restTimer.shown).toBeNull();
	});

	it('starts again at the next set, also of another exercise', () => {
		restTimer.start('Seated row', 90);
		open(30);
		restTimer.start('Plank', 60);
		expect(restTimer.shown).toMatchObject({ exercise: 'Plank', seconds: 60 });
	});

	it('does not start for an exercise with no rest timer, and ends the one that ran', () => {
		restTimer.start('Seated row', 90);
		restTimer.start('Cycle warm-up', 0);
		expect(restTimer.shown).toBeNull();
	});

	it('moves to a new rest time while it runs', () => {
		restTimer.start('Seated row', 90);
		open(30);
		restTimer.change('seated ROW ', 120);
		expect(restTimer.shown).toMatchObject({ over: false, seconds: 90 });

		// The time of another exercise is not this rest's.
		restTimer.change('Plank', 30);
		expect(restTimer.shown).toMatchObject({ seconds: 90 });

		restTimer.change('Seated row', 0);
		expect(restTimer.shown).toBeNull();
	});

	it('goes when the set that started it is refused', () => {
		const endThisRest = restTimer.start('Seated row', 90);
		restTimer.addSeconds(15);
		open(2);
		endThisRest();
		expect(restTimer.shown).toBeNull();
	});

	it('does not come back when two sets in a row are refused', () => {
		const endFirst = restTimer.start('Seated row', 90);
		open(1);
		const endSecond = restTimer.start('Plank', 60);
		endFirst();
		endSecond();
		expect(restTimer.shown).toBeNull();
		restTimer.resume();
		expect(restTimer.shown).toBeNull();
	});

	it('is gone at the next sign-in when the refusal signed the person out', () => {
		const endThisRest = restTimer.start('Seated row', 90);
		setActiveUserId(null);
		restTimer.resume();
		endThisRest();
		setActiveUserId(1);
		restTimer.resume();
		expect(restTimer.shown).toBeNull();
	});

	it('is not taken back by a refused set once a later set has started one', () => {
		const takeBack = restTimer.start('Seated row', 90);
		open(2);
		restTimer.start('Plank', 60);
		takeBack();
		expect(restTimer.shown).toMatchObject({ exercise: 'Plank', seconds: 60 });
	});

	it('ends for one exercise only when it is that one that rests', () => {
		restTimer.start('Seated row', 90);
		restTimer.end('Plank');
		expect(restTimer.shown).not.toBeNull();
		restTimer.end('SEATED ROW');
		expect(restTimer.shown).toBeNull();
	});

	it('follows what another tab does with it', () => {
		const key = 'swolemate:u1:offline.today.restTimer';
		const otherTab = (value: string | null) => {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
			window.dispatchEvent(new StorageEvent('storage', { key, newValue: value }));
		};
		restTimer.start('Seated row', 90);
		otherTab(JSON.stringify({ exercise: 'Plank', startedAt: Date.now(), seconds: 60 }));
		expect(restTimer.shown).toMatchObject({ exercise: 'Plank', seconds: 60 });
		otherTab(null);
		expect(restTimer.shown).toBeNull();
	});

	it('is never written under the account another tab signed in to', () => {
		restTimer.start('Seated row', 90);
		setActiveUserId(2);
		restTimer.addSeconds(15);
		expect(localStorage.getItem('swolemate:u2:offline.today.restTimer')).toBeNull();
	});

	describe('the chime', () => {
		it('plays once, at zero, with the app on screen', () => {
			restTimer.start('Seated row', 90);
			open(89);
			expect(playTimerChime).not.toHaveBeenCalled();
			open(1);
			expect(playTimerChime).toHaveBeenCalledTimes(1);
			open(120);
			expect(playTimerChime).toHaveBeenCalledTimes(1);
		});

		it('is not attempted while the page is hidden, nor when it comes back', () => {
			restTimer.start('Seated row', 90);
			pageIs('hidden');
			open(91);
			pageIs('visible');
			open(30);
			expect(playTimerChime).not.toHaveBeenCalled();
		});

		it('is not attempted when the phone slept through the end', () => {
			restTimer.start('Seated row', 90);
			locked(120);
			open(5);
			expect(playTimerChime).not.toHaveBeenCalled();
		});

		it('does not play for a rest that was over before the reload', () => {
			restTimer.start('Seated row', 90);
			locked(91);
			restTimer.resume();
			open(5);
			expect(playTimerChime).not.toHaveBeenCalled();
		});

		it('plays at the new end when 15 seconds were added', () => {
			restTimer.start('Seated row', 90);
			open(80);
			restTimer.addSeconds(15);
			open(20);
			expect(playTimerChime).not.toHaveBeenCalled();
			open(5);
			expect(playTimerChime).toHaveBeenCalledTimes(1);
		});

		it('is allowed again by the first tap after a reload', () => {
			restTimer.start('Seated row', 90);
			restTimer.resume();
			restTimer.resume();
			expect(unlockTimerChime).not.toHaveBeenCalled();
			window.dispatchEvent(new Event('click'));
			window.dispatchEvent(new Event('click'));
			expect(unlockTimerChime).toHaveBeenCalledTimes(1);
		});

		it('never asks for a notification', async () => {
			// One the person already allowed: code that asks first would go on.
			const requestPermission = vi.fn();
			const Notification = Object.assign(vi.fn(), { permission: 'granted', requestPermission });
			const showNotification = vi.fn();
			const registration = { showNotification };
			vi.stubGlobal('navigator', {
				...navigator,
				serviceWorker: {
					ready: Promise.resolve(registration),
					getRegistration: async () => registration
				}
			});
			vi.stubGlobal('Notification', Notification);
			restTimer.start('Seated row', 90);
			pageIs('hidden');
			await vi.advanceTimersByTimeAsync(100_000);
			for (const asked of [Notification, requestPermission, showNotification])
				expect(asked).not.toHaveBeenCalled();
			vi.unstubAllGlobals();
		});
	});
});
