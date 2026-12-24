import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './common.mjs';
import {
	WHATS_NEW,
	VERSION_FILES,
	compareVersions,
	dateEntry,
	entryLines,
	highestVersion,
	parseVersion,
	readEntry,
	readVersions,
	setVersions
} from './release-common.mjs';

const real = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** The lines two texts of the same length differ in, as [before, after]. */
function changedLines(before, after) {
	const [old, now] = [before.split('\n'), after.split('\n')];
	assert.equal(now.length, old.length);
	return old.flatMap((line, index) => (line === now[index] ? [] : [[line, now[index]]]));
}

test('a version is three plain numbers', () => {
	for (const good of ['3.4.0', '0.0.1', '10.20.30']) assert.ok(parseVersion(good), good);
	for (const bad of ['v3.4.0', '3.4', '3.04.0', '3.4.0-rc1', ' 3.4.0', '']) {
		assert.equal(parseVersion(bad), null, bad);
	}
});

test('versions compare as numbers', () => {
	assert.ok(compareVersions('3.10.0', '3.9.0') > 0);
	assert.ok(compareVersions('3.3.9', '3.4.0') < 0);
	assert.equal(compareVersions('3.4.0', '3.4.0'), 0);
	assert.equal(highestVersion(['3.9.0', '3.10.0', 'nightly', '3.1.2']), '3.10.0');
	assert.equal(highestVersion(['nightly']), null);
});

test("the version is set in the server's and the client's real files, and nothing else moves", () => {
	const files = Object.fromEntries(VERSION_FILES.map((file) => [file, real(file)]));

	const bumped = setVersions(files, '98.7.6');

	assert.deepEqual([...new Set(Object.values(readVersions(bumped)))], ['98.7.6']);
	const changes = VERSION_FILES.map((file) => changedLines(files[file], bumped[file]));
	// The client's lock file says it twice.
	assert.deepEqual(
		changes.map((lines) => lines.length),
		[1, 1, 1, 2]
	);
	for (const [, after] of changes.flat())
		assert.match(after, /^\s*"?version"?\s*[=:] "98\.7\.6",?$/);
});

test('a file with no version to set is named', () => {
	const files = Object.fromEntries(VERSION_FILES.map((file) => [file, real(file)]));
	files['server/Cargo.lock'] = 'version = 4\n';
	assert.throws(() => setVersions(files, '98.7.6'), /server\/Cargo\.lock/);
});

test('the date goes into the entry of the version in the real "What\'s new", and nowhere else', async () => {
	const text = real(WHATS_NEW);
	const version = /version: '([\d.]+)'/.exec(text)[1];

	const dated = await dateEntry(text, version, '2031-02-03');

	assert.equal((await readEntry(dated, version)).date, '2031-02-03');
	const changes = changedLines(text, dated);
	assert.equal(changes.length, 1);
	assert.equal(changes[0][1].trim(), "date: '2031-02-03',");
});

test('a date that cannot be set in the right entry is refused', async () => {
	const text = `export const CHANGELOG = [
		{ version: '2.0.0', title: 'No date', fixes: ['One.'] },
		{ version: '1.0.0', date: '2026-01-01', title: 'Old', fixes: ['Two.'] }
	];\n`;
	await assert.rejects(dateEntry(text, '2.0.0', '2031-02-03'), /2\.0\.0/);
});

test('an entry counts the lines people read', async () => {
	const text = `export interface Entry { version: string }
	export const CHANGELOG: Entry[] = [
		{ version: '3.0.0', date: '', title: 'Three', features: ['New.'], fixes: ['Fixed.'] },
		{ version: '2.0.0', date: '', title: 'Two', features: [], fixes: ['  '] }
	];\n`;
	assert.deepEqual(entryLines(await readEntry(text, '3.0.0')), ['New.', 'Fixed.']);
	assert.deepEqual(entryLines(await readEntry(text, '2.0.0')), []);
	assert.equal(await readEntry(text, '1.0.0'), null);
});
