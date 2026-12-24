// `just screens-same <before> <after>`: names the pictures that differ
// between two folders `just screens` filled, and fails if any do. `just
// screens` writes the same bytes for the same screen, so bytes are compared.
// A picture that only one folder holds counts as a difference.

import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ToolError, run } from './common.mjs';

function pictures(folder) {
	if (!fs.existsSync(folder)) throw new ToolError(`there is no folder at ${folder}`);
	return fs.readdirSync(folder).filter((name) => name.endsWith('.png'));
}

await run((folders) => {
	if (folders.length !== 2) throw new ToolError('usage: just screens-same <before> <after>');
	const [before, after] = folders.map((folder) => path.resolve(ROOT, folder));
	const was = pictures(before);
	const is = pictures(after);
	const names = [...new Set([...was, ...is])].sort();
	if (names.length === 0) throw new ToolError('neither folder holds a picture');

	const differences = names.flatMap((name) => {
		if (!is.includes(name)) return [`${name}: only in ${before}`];
		if (!was.includes(name)) return [`${name}: only in ${after}`];
		const [one, other] = [before, after].map((folder) => fs.readFileSync(path.join(folder, name)));
		return one.equals(other) ? [] : [`${name}: differs`];
	});
	if (differences.length) {
		throw new ToolError(
			`${differences.length} of ${names.length} pictures are not the same:\n${differences.join('\n')}`
		);
	}
	console.log(`all ${names.length} pictures are the same`);
});
