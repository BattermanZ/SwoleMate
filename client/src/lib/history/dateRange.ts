import { startOfLastDays } from '$lib/sessions/facts';

export type DateRangePreset = 'all' | '30d' | '90d' | '365d' | 'custom';

export type DateRange = {
	startInclusiveMs?: number;
	endExclusiveMs?: number;
};

const PRESET_DAYS = { '30d': 30, '90d': 90, '365d': 365 } as const;

/** Midnight on this device of a day typed as 2026-12-24, or so many days later. */
function dayStart(value: string, daysLater = 0): number | undefined {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
	if (!match) return undefined;
	const [year, month, day] = match.slice(1).map(Number);
	// Counted in days of the calendar: a day has 23 or 25 hours when the clock changes.
	const start = new Date(year, month - 1, day + daysLater).getTime();
	return Number.isFinite(start) ? start : undefined;
}

export function resolveDateRange(
	preset: DateRangePreset,
	from: string,
	to: string,
	nowMs: number = Date.now()
): DateRange {
	if (preset === 'all') return {};
	if (preset === 'custom') {
		return { startInclusiveMs: dayStart(from), endExclusiveMs: dayStart(to, 1) };
	}
	// From the moment the figure "in the last 30 days" starts, so that the two agree.
	return { startInclusiveMs: startOfLastDays(PRESET_DAYS[preset], nowMs) };
}

export function isWithinRange(isoDateTime: string, range: DateRange): boolean {
	const t = new Date(isoDateTime).getTime();
	if (!Number.isFinite(t)) return true;
	if (range.startInclusiveMs !== undefined && t < range.startInclusiveMs) return false;
	if (range.endExclusiveMs !== undefined && t >= range.endExclusiveMs) return false;
	return true;
}
