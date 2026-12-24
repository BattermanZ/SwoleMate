import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './common.mjs';
import { runTool, standInCopy } from './stand-in.mjs';

const hashOf = (token) => crypto.createHash('sha256').update(token).digest('hex');

/** The accounts signed in on the copy, by the hash of their token. */
const signedIn = (db) =>
	Object.fromEntries(
		db
			.prepare(
				`SELECT session_hash, username FROM sessions JOIN users ON users.id = user_id
				 WHERE revoked_at IS NULL`
			)
			.all()
			.map((row) => [row.session_hash, row.username])
	);

test('signing in prints the path of a private cookie file and nothing else', async (t) => {
	const { folder, db } = standInCopy(t);
	const env = { SWOLEMATE_COPY_DIR: folder };

	const { code, stdout, stderr } = await runTool('dev-session.mjs', ['start', 'check'], env);

	const file = path.join(folder, 'sessions', 'check.cookie');
	assert.deepEqual({ code, stdout, stderr }, { code: 0, stdout: `${file}\n`, stderr: '' });
	assert.equal(fs.statSync(file).mode & 0o777, 0o600);
	const token = fs.readFileSync(file, 'utf8').trim();
	assert.deepEqual(signedIn(db), { [hashOf(token)]: 'user4' });
});

test('a session outlives the 30 days within which the server would replace it', async (t) => {
	const { folder, db } = standInCopy(t);
	await runTool('dev-session.mjs', ['start', 'check'], { SWOLEMATE_COPY_DIR: folder });

	const { expires_at: expires } = db.prepare('SELECT expires_at FROM sessions').get();
	assert.match(expires, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00$/);
	const days = (new Date(expires).getTime() - Date.now()) / 86_400_000;
	assert.ok(days > 60 && days < 90, `${days} days`);
});

test('a label keeps its session until another account is asked for', async (t) => {
	const { folder, db } = standInCopy(t);
	const env = { SWOLEMATE_COPY_DIR: folder };
	const start = (...args) => runTool('dev-session.mjs', ['start', 'check', ...args], env);

	await start('user1');
	const first = signedIn(db);
	await start('');
	assert.deepEqual(signedIn(db), first);

	await start('user4');
	assert.deepEqual(Object.values(signedIn(db)), ['user4']);
});

test('a label signed in on a copy since rebuilt is signed in again', async (t) => {
	const { folder, db } = standInCopy(t);
	const env = { SWOLEMATE_COPY_DIR: folder };
	await runTool('dev-session.mjs', ['start', 'check'], env);
	db.exec('DELETE FROM sessions');

	await runTool('dev-session.mjs', ['start', 'check'], env);

	assert.deepEqual(Object.values(signedIn(db)), ['user4']);
});

test('ending a label ends its session and no other', async (t) => {
	const { folder, db } = standInCopy(t);
	const env = { SWOLEMATE_COPY_DIR: folder };
	await runTool('dev-session.mjs', ['start', 'one', 'user1'], env);
	await runTool('dev-session.mjs', ['start', 'two', 'user4'], env);

	const { code } = await runTool('dev-session.mjs', ['end', 'one'], env);

	assert.equal(code, 0);
	assert.deepEqual(Object.values(signedIn(db)), ['user4']);
	assert.deepEqual(fs.readdirSync(path.join(folder, 'sessions')), ['two.cookie']);
});

test('it refuses an unknown account, a label that is a path, and a copy in the repo', async (t) => {
	const { folder } = standInCopy(t);
	const refusal = async (args, copy = folder) => {
		const { code, stderr } = await runTool('dev-session.mjs', args, { SWOLEMATE_COPY_DIR: copy });
		assert.equal(code, 1);
		return stderr;
	};
	assert.match(await refusal(['start', 'check', 'nobody']), /no account named nobody/);
	assert.match(await refusal(['start', '../check']), /a label is letters/);
	assert.match(await refusal(['start', 'check'], path.join(ROOT, '.dev')), /inside the checkout/);
	assert.match(await refusal(['end', 'check']), /nothing is signed in under the label check/);
	// A SwoleMate that `just copy-start` did not make may hold real accounts.
	fs.rmSync(path.join(folder, '.data-copy'));
	assert.match(await refusal(['start', 'check']), /there is no data copy/);
});
