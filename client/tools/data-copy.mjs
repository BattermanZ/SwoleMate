// The working copy of the data that live acceptance runs on: where it is, and
// making it. `just copy-start` calls this twice, so that a refusal comes
// before anything is built or stopped:
//
//   data-copy.mjs check <snapshot> [fresh]
//   data-copy.mjs make <snapshot> [fresh]

import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ToolError, isInside, run, setting } from './common.mjs';

/** Says the folder holds a copy, so its database may be replaced. */
const MARK = '.data-copy';

export function copyFolder() {
	const folder = setting('SWOLEMATE_COPY_DIR');
	if (isInside(folder, ROOT)) {
		throw new ToolError(`the data copy cannot be inside the checkout: ${folder}`);
	}
	return folder;
}

const databaseFile = () => path.join(copyFolder(), 'database', 'swolemate.db');

/** The copy's database, once `just copy-start` has made it. */
export function madeCopy() {
	const folder = copyFolder();
	const file = databaseFile();
	if (!fs.existsSync(path.join(folder, MARK)) || !fs.existsSync(file)) {
		throw new ToolError(`there is no data copy in ${folder}; \`just copy-start\` makes it`);
	}
	return file;
}

/** The settings the server reads from the copy's folder, written each time. */
function settings() {
	const app = new URL(setting('SWOLEMATE_APP_URL'));
	return [
		`SERVER_PORT=${setting('SWOLEMATE_SERVER_PORT')}`,
		'DATABASE_URL=sqlite:database/swolemate.db',
		`FRONTEND_URL=${app.origin}`,
		'APP_ENV=development',
		`AUTO_CLOSE_INACTIVITY_MINUTES=${process.env.AUTO_CLOSE_INACTIVITY_MINUTES || 0}`,
		''
	].join('\n');
}

if (process.argv[1] === import.meta.filename) {
	await run(([verb, snapshot, fresh]) => {
		if (!['check', 'make'].includes(verb) || (fresh && fresh !== 'fresh')) {
			throw new ToolError('usage: just copy-start [fresh]');
		}
		const folder = copyFolder();
		const database = databaseFile();
		const environment = path.join(folder, 'server.env');
		const mark = path.join(folder, MARK);
		if (!fs.existsSync(mark) && (fs.existsSync(database) || fs.existsSync(environment))) {
			throw new ToolError(
				`${folder} holds a SwoleMate that \`just copy-start\` did not make, and would overwrite. ` +
					`If it is a copy you can lose, say so with \`touch ${mark}\`.`
			);
		}
		const remake = fresh || !fs.existsSync(database);
		if (remake && !fs.existsSync(snapshot)) {
			throw new ToolError(`there is no snapshot at ${snapshot}`);
		}
		if (verb === 'check') return;

		fs.mkdirSync(path.dirname(database), { recursive: true });
		fs.writeFileSync(mark, '');
		if (remake) {
			for (const end of ['', '-wal', '-shm']) fs.rmSync(database + end, { force: true });
			fs.copyFileSync(snapshot, database);
			// The snapshot is read-only, and the server has to write to its copy.
			fs.chmodSync(database, 0o600);
			console.log(`made the working copy again from ${snapshot}`);
		}
		fs.writeFileSync(environment, settings());
	});
}
