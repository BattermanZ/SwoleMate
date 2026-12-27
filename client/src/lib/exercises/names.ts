/**
 * When two names are the same exercise.
 *
 * The one rule, as the server states it in `server/src/exercise_names.rs`:
 * capitals and spaces at the ends make no difference, anything else does. A
 * space inside the name counts.
 *
 * Every comparison of two exercise names in the client goes through here. The
 * cases both sides are tested against are in
 * `server/src/exercise_names.cases.json`.
 */

/**
 * The spaces at the ends of a name: what `trim` takes off, and the next-line
 * character it leaves, so that the server takes off the same characters.
 */
const END_SPACES = /^[\s\u0085]+|[\s\u0085]+$/g;

/** What two names share when they are the same exercise. Never shown. */
export function nameKey(name: string): string {
	return name.replace(END_SPACES, '').toLowerCase();
}

export function sameExercise(a: string, b: string): boolean {
	return nameKey(a) === nameKey(b);
}

/** Suggestions only. A separator still distinguishes two exercises. */
export function likelyTwin(name: string, entries: { name: string }[]): string | undefined {
	const compact = (s: string) => nameKey(s).replace(/[\s-]/gu, '');
	return entries.find((e) => !sameExercise(e.name, name) && compact(e.name) === compact(name))
		?.name;
}
