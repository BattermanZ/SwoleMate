// `just sqlx-refresh` and the part of `just check-server` that looks at the
// same files: `server/.sqlx`, what the checked queries (`query!` and its
// variants) are compiled from when there is no database.
//
// Both work out what the queries need now, in a scratch folder:
//
// 1. a new database at the current schema, with nobody's data in it. The
//    server's schema setup makes it, built without the rest of the server
//    (`server/examples/swolemate_server_empty_database.rs`), because the rest
//    does not compile while its queries do not match `server/.sqlx`.
// 2. a check of the whole server against that database, during which each
//    query writes its file into an empty folder.
//
// `refresh` makes `server/.sqlx` hold exactly those files. `check` changes
// nothing there, and names each file that differs.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, ToolError, run } from './common.mjs';

/** The address of a database file, with what an address cannot hold escaped. */
const addressOf = (file) => `sqlite:${pathToFileURL(file).pathname}`;

/** The files of a folder and what each holds. A folder that is not there holds none. */
function filesOf(folder) {
	if (!fs.existsSync(folder)) return new Map();
	const names = fs.readdirSync(folder).sort();
	return new Map(names.map((name) => [name, fs.readFileSync(path.join(folder, name), 'utf8')]));
}

/** What the queries need now, by file name. */
function neededBy(server, scratch) {
	const cargo = (args, env, why) => {
		// Named in full, so that no setting of the shell or of a `.env` decides
		// which database is read.
		const { status, signal, error } = spawnSync('cargo', args, {
			cwd: server,
			stdio: 'inherit',
			env: { ...process.env, SQLX_OFFLINE: 'false', SQLX_OFFLINE_DIR: undefined, ...env }
		});
		if (error) throw new ToolError(`cargo did not start: ${error.message}`);
		if (signal) throw new ToolError(`cargo was stopped (${signal}). Nothing was changed.`);
		if (status !== 0) throw new ToolError(why);
	};

	const database = path.join(scratch, 'empty.db');
	const written = path.join(scratch, 'sqlx');
	fs.mkdirSync(written);

	console.log('Making an empty database at the current schema');
	cargo(
		[
			...['run', '--locked', '--no-default-features'],
			...['--example', 'swolemate_server_empty_database', '--', database]
		],
		// No such file: a checked query in the schema setup fails here every time,
		// and not only once it differs from `server/.sqlx`.
		{ DATABASE_URL: addressOf(path.join(server, 'no-checked-query-in-the-schema-setup')) },
		'the schema setup did not run. It is built without the rest of the server: ' +
			'`setup_schema` in server/src/schema.rs says what it may use. Nothing was changed.'
	);

	console.log('Checking every query against it');
	cargo(
		['check', '--locked', '--all-targets'],
		{ DATABASE_URL: addressOf(database), SQLX_OFFLINE_DIR: written },
		'the server does not compile against the current schema. Nothing was changed.'
	);

	const needed = filesOf(written);
	if (needed.size === 0) {
		throw new ToolError(
			'the build wrote no query data, so there is nothing to compare with. ' +
				'server/src/lib.rs names the variables that make cargo compile the queries again.'
		);
	}
	return needed;
}

/** Each file that is not as the queries need it, with what is wrong. */
function differences(present, needed) {
	const names = [...new Set([...present.keys(), ...needed.keys()])].sort();
	return names.flatMap((name) => {
		if (!present.has(name)) return [{ name, wrong: 'missing' }];
		if (!needed.has(name)) return [{ name, wrong: 'no query needs it' }];
		return present.get(name) === needed.get(name) ? [] : [{ name, wrong: 'out of date' }];
	});
}

function refresh(server, folder, needed, found) {
	fs.mkdirSync(folder, { recursive: true });
	for (const { name } of found) {
		const file = path.join(folder, name);
		if (needed.has(name)) fs.writeFileSync(file, needed.get(name));
		else fs.rmSync(file);
	}
	if (found.length > 0) {
		// Cargo does not know that the server is compiled from these files. With
		// a source newer than its builds, the next one takes the new files in.
		const now = new Date();
		fs.utimesSync(path.join(server, 'src', 'lib.rs'), now, now);
	}
	const count = (kind) => found.filter(({ wrong }) => wrong === kind).length;
	console.log(
		`server/.sqlx holds the ${needed.size} files the queries need: ${count('missing')} added, ` +
			`${count('out of date')} replaced, ${count('no query needs it')} removed`
	);
}

function check(needed, found) {
	if (found.length === 0) {
		console.log(`server/.sqlx matches the queries (${needed.size} files)`);
		return;
	}
	const lines = found.map(({ name, wrong }) => `  ${name}: ${wrong}`);
	throw new ToolError(
		`server/.sqlx does not match the queries; \`just sqlx-refresh\` puts it right\n${lines.join('\n')}`
	);
}

await run(([verb, checkout = ROOT]) => {
	if (verb !== 'refresh' && verb !== 'check') throw new ToolError('say `refresh` or `check`');
	const server = path.join(checkout, 'server');
	const folder = path.join(server, '.sqlx');

	// Ctrl+C reaches cargo too. This process waits for cargo to end, then clears up.
	for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {});
	const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'swolemate-sqlx-'));
	try {
		const needed = neededBy(server, scratch);
		const found = differences(filesOf(folder), needed);
		if (verb === 'refresh') refresh(server, folder, needed, found);
		else check(needed, found);
	} finally {
		fs.rmSync(scratch, { recursive: true, force: true });
	}
});
