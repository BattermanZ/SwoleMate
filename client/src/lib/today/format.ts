/** How Today writes a number of kilograms, a length of time and a day. */

/** A number with the decimal comma: 27,5. */
export function decimal(value: number): string {
	return String(value).replace('.', ',');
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
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A day as Today names it: Sun 20 Dec. */
export function dayLabel(date: Date): string {
	return `${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}`;
}
