import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './common.mjs';
import { runTool, temporaryFolder } from './stand-in.mjs';

/** A read-only snapshot, an empty folder to copy it in, and the tool on both. */
function workshop(t) {
	const root = temporaryFolder(t);
	const snapshot = path.join(root, 'snapshot.db');
	fs.writeFileSync(snapshot, 'the snapshot', { mode: 0o444 });
	const folder = path.join(root, 'copy');
	const database = path.join(folder, 'database', 'swolemate.db');
	const dataCopy = (verb, fresh = '', env = {}) =>
		runTool('data-copy.mjs', [verb, snapshot, fresh], {
			SWOLEMATE_COPY_DIR: folder,
			SWOLEMATE_APP_URL: 'http://localhost:2470',
			SWOLEMATE_SERVER_PORT: '2469',
			...env
		});
	return { snapshot, folder, database, dataCopy };
}

const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

test('the copy is kept between runs, and made again on request', async (t) => {
	const { database, dataCopy } = workshop(t);
	assert.equal((await dataCopy('make')).code, 0);
	assert.equal(read(database), 'the snapshot');

	fs.writeFileSync(database, 'a set was logged');
	await dataCopy('make');
	assert.equal(read(database), 'a set was logged');

	fs.writeFileSync(`${database}-wal`, 'left over');
	await dataCopy('make', 'fresh');
	assert.equal(read(database), 'the snapshot');
	assert.equal(fs.existsSync(`${database}-wal`), false);
});

test('auto-closing is off unless this run turns it on', async (t) => {
	const { folder, dataCopy } = workshop(t);
	await dataCopy('make', '', { AUTO_CLOSE_INACTIVITY_MINUTES: '30' });
	assert.match(read(folder, 'server.env'), /^AUTO_CLOSE_INACTIVITY_MINUTES=30$/m);
	await dataCopy('make');
	assert.match(read(folder, 'server.env'), /^AUTO_CLOSE_INACTIVITY_MINUTES=0$/m);
});

test('a folder with a SwoleMate it did not make is left as it is', async (t) => {
	const { folder, database, dataCopy } = workshop(t);
	fs.mkdirSync(path.dirname(database), { recursive: true });
	fs.writeFileSync(database, 'real data');

	for (const verb of ['check', 'make']) {
		const { code, stderr } = await dataCopy(verb, 'fresh');
		assert.equal(code, 1);
		assert.match(stderr, /did not make/);
	}
	assert.equal(read(database), 'real data');
	assert.deepEqual(fs.readdirSync(folder), ['database']);
});

test('the check refuses what the run could not do, and changes nothing', async (t) => {
	const { snapshot, folder, dataCopy } = workshop(t);
	const refusal = async (...args) => {
		const { code, stderr } = await dataCopy('check', ...args);
		assert.equal(code, 1);
		return stderr;
	};
	assert.match(await refusal('Fresh'), /usage: just copy-start \[fresh\]/);
	assert.match(await refusal('', { SWOLEMATE_COPY_DIR: ROOT }), /inside the checkout/);
	fs.rmSync(snapshot);
	assert.match(await refusal(), /there is no snapshot/);
	assert.equal(fs.existsSync(folder), false);
});
