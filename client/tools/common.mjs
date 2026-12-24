// What the tools behind the `just` recipes share. The justfile holds the
// ports and the folder of the data copy, and hands them over as environment
// variables, so each is written once.

import fs from 'node:fs';
import path from 'node:path';

/** The checkout. A relative path given to a recipe is read from here. */
export const ROOT = path.resolve(import.meta.dirname, '../..');

/** Something the person running the recipe can put right. Printed without a stack. */
export class ToolError extends Error {}

/** Run a tool's `main`, and end the process on what it found. */
export async function run(main) {
	try {
		await main(process.argv.slice(2));
	} catch (error) {
		if (!(error instanceof ToolError)) throw error;
		console.error(`error: ${error.message}`);
		process.exitCode = 1;
	}
}

/** A setting the justfile passes on. */
export function setting(name) {
	const value = process.env[name];
	if (!value) throw new ToolError(`${name} is not set; run this through its \`just\` recipe`);
	return value;
}

/** Whether `inner` is `outer` or somewhere below it, links followed. */
export function isInside(inner, outer) {
	const relative = path.relative(realPath(outer), realPath(inner));
	return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** `file` with its links followed, as far down as it exists. */
function realPath(file) {
	const whole = path.resolve(file);
	if (fs.existsSync(whole)) return fs.realpathSync(whole);
	return path.join(realPath(path.dirname(whole)), path.basename(whole));
}
