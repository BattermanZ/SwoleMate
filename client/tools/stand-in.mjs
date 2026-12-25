// What the tools' tests share: a stand-in for the data copy, and a way to run
// a tool as its recipe does. Everything lives in a temporary folder.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * How long a program a test starts may run, under the 5 minutes a test gets
 * (`justfile`). The runner cannot stop a test that waits for a program without
 * letting go, and would leave the program running after any other.
 */
export const PROGRAM_LIMIT_MS = 240_000;

/** A temporary folder, removed when the test ends. */
export function temporaryFolder(t) {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'swolemate-tools-'));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	return folder;
}

/**
 * A data copy with two accounts and nobody signed in. Its tables hold the
 * columns the tools use, named as in server/src/schema.rs.
 */
export function standInCopy(t) {
	const folder = temporaryFolder(t);
	fs.mkdirSync(path.join(folder, 'database'));
	fs.writeFileSync(path.join(folder, '.data-copy'), '');
	const db = new DatabaseSync(path.join(folder, 'database', 'swolemate.db'));
	db.exec(`
		CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL);
		CREATE TABLE sessions (
			id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, session_hash TEXT NOT NULL UNIQUE,
			expires_at DATETIME NOT NULL, revoked_at DATETIME, user_agent TEXT
		);
		INSERT INTO users VALUES (1, 'user1'), (4, 'user4');
	`);
	t.after(() => db.close());
	return { folder, db };
}

/** Why a test that needs this browser is skipped, or false when it starts. */
export const missing = (engine, name, options) =>
	engine
		.launch(options)
		.then((opened) => opened.close().then(() => false))
		.catch(() => `${name} does not start here`);

/** Run a tool, and give back how it ended and what it said. */
export function runTool(name, args, env = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(
			process.execPath,
			['--disable-warning=ExperimentalWarning', path.join(import.meta.dirname, name), ...args],
			{ env: { ...process.env, ...env }, timeout: PROGRAM_LIMIT_MS }
		);
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (data) => (stdout += data));
		child.stderr.on('data', (data) => (stderr += data));
		child.on('error', reject);
		child.on('close', (code) => resolve({ code, stdout, stderr }));
	});
}
