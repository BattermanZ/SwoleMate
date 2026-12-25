import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runTool, temporaryFolder } from './stand-in.mjs';

/**
 * Stands in for cargo. `cargo run` makes the database it is given. `cargo
 * check` writes what `queries.json` says the queries need, when that database
 * is there. Each notes the settings it was started with.
 */
const CARGO = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const { DATABASE_URL, SQLX_OFFLINE, SQLX_OFFLINE_DIR, STAND_IN_LOG, STAND_IN_FAILS } = process.env;
const [verb] = process.argv.slice(2);
fs.appendFileSync(STAND_IN_LOG, JSON.stringify({ verb, DATABASE_URL, SQLX_OFFLINE, SQLX_OFFLINE_DIR }) + '\\n');
if (verb === STAND_IN_FAILS) process.exit(101);
if (verb === 'run') fs.writeFileSync(process.argv.at(-1), '');
if (verb === 'check') {
	fs.accessSync(decodeURI(DATABASE_URL.slice('sqlite:'.length)));
	const queries = JSON.parse(fs.readFileSync('queries.json', 'utf8'));
	for (const [name, content] of Object.entries(queries)) {
		fs.writeFileSync(path.join(SQLX_OFFLINE_DIR, name), content);
	}
}
`;

/** A checkout whose queries need `needed` and whose server/.sqlx holds `present`. */
function standIn(t, needed, present) {
	const root = temporaryFolder(t);
	const inside = (name) => path.join(root, name);
	const data = inside('checkout/server/.sqlx');
	// A space, which the address of a database cannot hold as it is.
	const temporary = inside('scratch folders');
	for (const folder of [inside('bin'), data, temporary]) fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(inside('bin/cargo'), CARGO, { mode: 0o755 });
	fs.writeFileSync(inside('checkout/server/queries.json'), JSON.stringify(needed));
	const source = inside('checkout/server/src/lib.rs');
	fs.mkdirSync(path.dirname(source));
	fs.writeFileSync(source, '');
	fs.utimesSync(source, 1000, 1000);
	for (const [name, content] of Object.entries(present)) {
		fs.writeFileSync(path.join(data, name), content);
	}
	return {
		run: (verb, env = {}) =>
			runTool('sqlx-data.mjs', [verb, inside('checkout')], {
				PATH: `${inside('bin')}${path.delimiter}${process.env.PATH}`,
				TMPDIR: temporary,
				STAND_IN_LOG: inside('log'),
				...env
			}),
		/** What server/.sqlx holds now. */
		data: () =>
			Object.fromEntries(
				fs.readdirSync(data).map((name) => [name, fs.readFileSync(path.join(data, name), 'utf8')])
			),
		calls: () => fs.readFileSync(inside('log'), 'utf8').trim().split('\n').map(JSON.parse),
		left: () => fs.readdirSync(temporary),
		/** Whether cargo will compile the server again, in every build made before. */
		compilesAgain: () => fs.statSync(source).mtimeMs > 1_000_000
	};
}

const NEEDED = { 'query-a.json': 'a', 'query-b.json': 'b', 'query-c.json': 'c' };
const BEHIND = { 'query-a.json': 'a', 'query-b.json': 'older', 'query-gone.json': 'gone' };

test('the refresh leaves exactly the files the queries need', async (t) => {
	const project = standIn(t, NEEDED, BEHIND);

	const { code, stdout, stderr } = await project.run('refresh');

	assert.equal(code, 0, stderr);
	assert.deepEqual(project.data(), NEEDED);
	assert.match(stdout, /the 3 files the queries need: 1 added, 1 replaced, 1 removed/);
	assert.deepEqual(project.left(), []);
	assert.equal((await project.run('check')).code, 0);
});

test('the check names each file that differs and the recipe, and changes nothing', async (t) => {
	const project = standIn(t, NEEDED, BEHIND);

	const { code, stderr } = await project.run('check');

	assert.equal(code, 1);
	assert.match(stderr, /`just sqlx-refresh` puts it right/);
	assert.match(stderr, /query-b\.json: out of date/);
	assert.match(stderr, /query-c\.json: missing/);
	assert.match(stderr, /query-gone\.json: no query needs it/);
	assert.doesNotMatch(stderr, /query-a\.json/);
	assert.deepEqual(project.data(), BEHIND);
	assert.deepEqual(project.left(), []);
});

test('a refresh that changed something has the server compiled again', async (t) => {
	const behind = standIn(t, NEEDED, BEHIND);
	const level = standIn(t, NEEDED, NEEDED);

	for (const project of [behind, level]) assert.equal((await project.run('refresh')).code, 0);

	assert.equal(behind.compilesAgain(), true);
	assert.equal(level.compilesAgain(), false);
});

for (const [what, present] of [
	['one file too many', { ...NEEDED, 'query-gone.json': 'gone' }],
	['one file missing', { 'query-a.json': 'a', 'query-b.json': 'b' }]
]) {
	test(`the check fails for ${what} alone`, async (t) => {
		assert.equal((await standIn(t, NEEDED, present).run('check')).code, 1);
	});
}

test('no database the shell names is read', async (t) => {
	const project = standIn(t, NEEDED, NEEDED);

	const { code, stderr } = await project.run('check', {
		DATABASE_URL: 'sqlite:/real/data.db',
		SQLX_OFFLINE: 'true',
		SQLX_OFFLINE_DIR: '/real/folder'
	});

	assert.equal(code, 0, stderr);
	const calls = project.calls();
	assert.deepEqual(
		calls.map(({ verb, SQLX_OFFLINE }) => [verb, SQLX_OFFLINE]),
		[
			['run', 'false'],
			['check', 'false']
		]
	);
	for (const call of calls) assert.doesNotMatch(JSON.stringify(call), /real/);
});

for (const [verb, why] of [
	['run', /the schema setup did not run/],
	['check', /does not compile against the current schema/]
]) {
	test(`the refresh changes nothing when \`cargo ${verb}\` fails`, async (t) => {
		const project = standIn(t, NEEDED, BEHIND);

		const { code, stderr } = await project.run('refresh', { STAND_IN_FAILS: verb });

		assert.equal(code, 1);
		assert.match(stderr, why);
		assert.deepEqual(project.data(), BEHIND);
		assert.deepEqual(project.left(), []);
	});
}

test('a build that wrote no query data removes nothing', async (t) => {
	const project = standIn(t, {}, BEHIND);

	const { code, stderr } = await project.run('refresh');

	assert.equal(code, 1);
	assert.match(stderr, /wrote no query data/);
	assert.deepEqual(project.data(), BEHIND);
});
