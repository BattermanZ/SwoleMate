/** How the screens write a number of kilograms, reps, a length of time, a day and a time of day. */

/** A number with the decimal comma: 27,5. With `places`, always that many decimals: 2,0. */
export function decimal(value: number, places?: number): string {
	return (places === undefined ? String(value) : value.toFixed(places)).replace('.', ',');
}

/** A number of reps in words: 12 reps, 1 rep. */
export function repsText(reps: number): string {
	return `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
}

/** Minutes and seconds: 1:15, 0:45. */
export function clock(seconds: number): string {
	const whole = Math.max(0, Math.round(seconds));
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * What the person typed for a length: 1:15, or a number of seconds. A phone's
 * number keys have no colon, so 1.15 and 1,15 read as 1:15 too.
 */
export function parseClock(text: string): number | null {
	const match = /^\s*(?:(\d+)\s*[:.,]\s*)?(\d+)\s*$/.exec(text);
	if (!match) return null;
	return Number(match[1] ?? 0) * 60 + Number(match[2]);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS = [
	'Jan',
	'Feb',
	'Mar',
	'Apr',
	'May',
	'Jun',
	'Jul',
	'Aug',
	'Sep',
	'Oct',
	'Nov',
	'Dec'
];

/** A day as Today names it: Sun 20 Dec. */
export function dayLabel(date: Date): string {
	return `${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}

/** The same, with the year when it is not this year's: Mon 3 Nov 2025. */
export function dayAndYearLabel(date: Date): string {
	const year = date.getFullYear();
	return year === new Date().getFullYear() ? dayLabel(date) : `${dayLabel(date)} ${year}`;
}

/** A time of day as the screens draw it, whatever the device's own form: 18:10. */
export function clockTime(date: Date): string {
	return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** A day in numbers, on this device's clock, as a date field holds it: 2026-12-20. */
export function dayNumbers(date: Date): string {
	const [month, day] = [date.getMonth() + 1, date.getDate()];
	return [
		String(date.getFullYear()).padStart(4, '0'),
		String(month).padStart(2, '0'),
		String(day).padStart(2, '0')
	].join('-');
}

const LONG_MONTHS = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December'
];

/** A month and its year, as the heading over its sessions: December 2026. */
export function monthLabel(date: Date): string {
	return `${LONG_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}
