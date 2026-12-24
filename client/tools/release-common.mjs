// The text handling of the two release commands, `just release-prepare` and
// `just release-publish`: version strings, the files that hold the version,
// and the "What's new" entry. release-git.mjs holds what they do with git and
// GitHub.

import { stripTypeScriptTypes } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { ToolError } from './common.mjs';

// ── Versions ─────────────────────────────────────────────────────────────────

/** `3.4.0` as three numbers. Anything else, such as `v3.4.0` or `3.04.0`, is null. */
export function parseVersion(text) {
	const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text);
	return match ? match.slice(1).map(Number) : null;
}

/** Above 0 when `left` is the higher version, 0 when they are the same. */
export function compareVersions(left, right) {
	const [a, b] = [parseVersion(left), parseVersion(right)];
	return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** The highest of a list, or null. What is not a version is passed over. */
export function highestVersion(list) {
	return list.filter(parseVersion).sort(compareVersions).at(-1) ?? null;
}

/** The tag of a version, and the version of a tag. */
export const tagOf = (version) => `v${version}`;
export const versionOf = (tag) => (tag.startsWith('v') ? tag.slice(1) : '');

/** Today where this runs, not in Greenwich, as `2026-12-24`. */
export function today() {
	const now = new Date();
	const two = (number) => String(number).padStart(2, '0');
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// ── The files that hold the version ──────────────────────────────────────────

export const VERSION_FILES = [
	'server/Cargo.toml',
	'server/Cargo.lock',
	'client/package.json',
	'client/package-lock.json'
];

const MANIFEST_VERSION = /^(\[package\]\n(?:(?!\[).*\n)*?version = ")([^"]*)(")/m;
const LOCK_VERSION = /^(\[\[package\]\]\nname = "swolemate-server"\nversion = ")([^"]*)(")/m;

/** Every version the four files say, by where it stands. */
export function readVersions(files) {
	const lock = JSON.parse(files['client/package-lock.json']);
	return {
		'server/Cargo.toml': MANIFEST_VERSION.exec(files['server/Cargo.toml'])?.[2],
		'server/Cargo.lock': LOCK_VERSION.exec(files['server/Cargo.lock'])?.[2],
		'client/package.json': JSON.parse(files['client/package.json']).version,
		'client/package-lock.json': lock.version,
		'client/package-lock.json, packages[""]': lock.packages?.['']?.version
	};
}

/** The four files with their version set. */
export function setVersions(files, version) {
	for (const [place, found] of Object.entries(readVersions(files))) {
		if (!found) throw new ToolError(`${place} has no version to set`);
	}
	const set = (_, before, old, after) => before + version + after;
	const json = (file, change) => {
		const content = JSON.parse(files[file]);
		change(content);
		return `${JSON.stringify(content, null, '\t')}\n`;
	};
	return {
		'server/Cargo.toml': files['server/Cargo.toml'].replace(MANIFEST_VERSION, set),
		'server/Cargo.lock': files['server/Cargo.lock'].replace(LOCK_VERSION, set),
		'client/package.json': json('client/package.json', (manifest) => {
			manifest.version = version;
		}),
		'client/package-lock.json': json('client/package-lock.json', (lock) => {
			lock.version = version;
			lock.packages[''].version = version;
		})
	};
}

// ── "What's new" ─────────────────────────────────────────────────────────────

export const WHATS_NEW = 'client/src/lib/changelog.ts';

/** The entries, as the app itself would read them. */
async function readEntries(text) {
	const code = stripTypeScriptTypes(text);
	return (await import(`data:text/javascript,${encodeURIComponent(code)}`)).CHANGELOG;
}

/** The entry of one version, or null. */
export async function readEntry(text, version) {
	return (await readEntries(text)).find((entry) => entry.version === version) ?? null;
}

/** What people read in an entry: its new features, then its fixes. */
export function entryLines(entry) {
	return [...(entry.features ?? []), ...(entry.fixes ?? [])].filter((line) => line.trim());
}

/** The same lines, as a list for GitHub. */
export const entryList = (entry) =>
	entryLines(entry)
		.map((line) => `- ${line}`)
		.join('\n');

/** The text with the date of one version's entry set, and nothing else changed. */
export async function dateEntry(text, version, date) {
	const start = text.search(new RegExp(`version: (['"])${version.replaceAll('.', '\\.')}\\1`));
	const dated =
		text.slice(0, start) + text.slice(start).replace(/(\bdate: )(['"]).*?\2/, `$1'${date}'`);
	const expected = (await readEntries(text)).map((entry) =>
		entry.version === version ? { ...entry, date } : entry
	);
	if (start === -1 || !isDeepStrictEqual(await readEntries(dated), expected)) {
		throw new ToolError(`the date of the ${version} entry in ${WHATS_NEW} could not be set`);
	}
	return dated;
}
