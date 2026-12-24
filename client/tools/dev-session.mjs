// `just dev-session <label> [account]` and `just dev-session-end <label>`:
// sign a test browser in to the app on the data copy, where no password works.
//
// Starting puts a session in the copy's database and its token in
// `<copy>/sessions/<label>.cookie`, readable by this user alone. It prints
// that path and nothing else. Hand the path to a script, which sets the
// cookie `swolemate_session` for `localhost` itself. The database holds only
// the token's hash, as it does for a real sign-in.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, ToolError, isInside, run, setting } from './common.mjs';

/** The account that logs the most now, so the one to judge a screen by. */
const DEFAULT_ACCOUNT = 'user4';

/** SQLite's words for a moment, written the way the server writes one. */
const moment = (shift) => `strftime('%Y-%m-%dT%H:%M:%f+00:00', 'now', '${shift}')`;

const hashOf = (token) => crypto.createHash('sha256').update(token).digest('hex');

function copyFolder() {
	const folder = setting('SWOLEMATE_COPY_DIR');
	if (isInside(folder, ROOT)) {
		throw new ToolError(`the data copy cannot be inside the checkout: ${folder}`);
	}
	return folder;
}

function openCopy() {
	const file = path.join(copyFolder(), 'database', 'swolemate.db');
	if (!fs.existsSync(file)) {
		throw new ToolError(`there is no data copy at ${file}; \`just copy-start\` makes it`);
	}
	const db = new DatabaseSync(file);
	db.exec('PRAGMA busy_timeout = 5000');
	return db;
}

function cookieFile(label) {
	if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(label ?? '')) {
		throw new ToolError(
			'a label is letters, digits, dots, dashes and underscores, since it names a file'
		);
	}
	return path.join(copyFolder(), 'sessions', `${label}.cookie`);
}

/** The token of a label that was signed in, or nothing. */
export function readToken(label) {
	const file = cookieFile(label);
	return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : undefined;
}

const revoke = (db, token) =>
	db
		.prepare(`UPDATE sessions SET revoked_at = ${moment('+0 days')} WHERE session_hash = ?`)
		.run(hashOf(token));

/**
 * Sign in under a label and return its cookie file. A label that is still
 * signed in is handed back as it is, unless another account is asked for.
 */
export function signIn(label, account) {
	const file = cookieFile(label);
	const db = openCopy();
	try {
		const held = readToken(label);
		if (held) {
			// The server replaces a session with under 30 days to go, and the
			// cookie in the file would stop working half way through a pass.
			const session = db
				.prepare(
					`SELECT username FROM sessions JOIN users ON users.id = sessions.user_id
					 WHERE session_hash = ? AND revoked_at IS NULL AND expires_at > ${moment('+31 days')}`
				)
				.get(hashOf(held));
			if (session && (!account || account === session.username)) return file;
			revoke(db, held);
		}

		const wanted = account || DEFAULT_ACCOUNT;
		const user = db.prepare('SELECT id FROM users WHERE username = ?').get(wanted);
		if (!user) throw new ToolError(`the data copy has no account named ${wanted}`);

		const token = crypto.randomBytes(32).toString('hex');
		db.prepare(
			`INSERT INTO sessions (user_id, session_hash, expires_at, user_agent)
			 VALUES (?, ?, ${moment('+85 days')}, ?)`
		).run(user.id, hashOf(token), `just dev-session ${label}`);
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		fs.rmSync(file, { force: true });
		fs.writeFileSync(file, `${token}\n`, { mode: 0o600 });
		return file;
	} finally {
		db.close();
	}
}

function signOut(label) {
	const token = readToken(label);
	if (!token) throw new ToolError(`nothing is signed in under the label ${label}`);
	const db = openCopy();
	try {
		revoke(db, token);
	} finally {
		db.close();
	}
	fs.rmSync(cookieFile(label));
}

if (process.argv[1] === import.meta.filename) {
	await run(([verb, label, account]) => {
		if (verb === 'start') console.log(signIn(label, account));
		else if (verb === 'end') signOut(label);
		else throw new ToolError('usage: dev-session.mjs start|end <label> [account]');
	});
}
