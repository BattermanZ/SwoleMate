/**
 * Where the page of an exercise lives. The name is a parameter and not a part
 * of the path: it can be any text, and a path loses a name such as "." and
 * misreads one with a slash.
 */
export function exerciseAddress(name: string): string {
	return `/exercise?name=${encodeURIComponent(name)}`;
}
