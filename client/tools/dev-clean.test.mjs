import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './common.mjs';
import { PROGRAM_LIMIT_MS, runTool, temporaryFolder } from './stand-in.mjs';

/**
 * A program with one test file, `tests/api.rs`, as the server and some of its
 * neighbours have. It needs nothing, so it builds in a second and offline.
 */
function project(folder, name, testName = 'api') {
	fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
	fs.mkdirSync(path.join(folder, 'tests'));
	fs.writeFileSync(
		path.join(folder, 'Cargo.toml'),
		`[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n\n[workspace]\n\n` +
			`[[test]]\nname = "${testName}"\npath = "tests/api.rs"\n`
	);
	fs.writeFileSync(path.join(folder, 'tests', 'api.rs'), '#[test]\nfn passes() {}\n');
	fs.writeFileSync(path.join(folder, 'src', 'main.rs'), 'fn main() {}\n');
	return folder;
}

function build(folder, env, ...flags) {
	execFileSync('cargo', ['build', '--all-targets', '--offline', '--quiet', ...flags], {
		cwd: folder,
		env: { ...process.env, ...env },
		timeout: PROGRAM_LIMIT_MS
	});
}

/** Every file below a folder, except the ones cargo keeps for the folder as a whole. */
const filesIn = (folder) =>
	fs
		.readdirSync(folder, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
		.filter((file) => !/(^|\/)(\.cargo-[\w-]*lock|\.rustc_info\.json|CACHEDIR\.TAG)$/.test(file))
		.sort();

test('a shared build folder keeps what other projects built', async (t) => {
	const root = temporaryFolder(t);
	const shared = path.join(root, 'shared');
	const env = { CARGO_TARGET_DIR: shared };
	const checkout = path.join(root, 'checkout');
	const server = project(path.join(checkout, 'server'), 'swolemate-server', 'swolemate_server_api');
	// One neighbour's name starts with this project's.
	for (const name of ['neighbour', 'swolemate-server-extras']) {
		const folder = project(path.join(root, name), name);
		build(folder, env);
		build(folder, env, '--release');
	}
	const others = filesIn(shared);
	build(server, env);
	build(server, env, '--release');
	assert.ok(filesIn(shared).length > others.length);

	const { code, stderr } = await runTool('dev-clean.mjs', [checkout], env);

	assert.equal(code, 0, stderr);
	assert.deepEqual(filesIn(shared), others);
	assert.ok(fs.existsSync(path.join(shared, 'debug', 'neighbour')));
});

test("a test file named like a neighbour's is refused in a shared folder", async (t) => {
	const root = temporaryFolder(t);
	const env = { CARGO_TARGET_DIR: path.join(root, 'shared') };
	const checkout = path.join(root, 'checkout');
	build(project(path.join(checkout, 'server'), 'swolemate-server', 'api'), env);
	const before = filesIn(env.CARGO_TARGET_DIR);

	const { code, stderr } = await runTool('dev-clean.mjs', [checkout], env);

	assert.equal(code, 1);
	assert.match(stderr, /another project may have a "api" too/);
	assert.deepEqual(filesIn(env.CARGO_TARGET_DIR), before);
});

test('every program and test file of the real server is named after it', () => {
	const about = execFileSync(
		'cargo',
		['metadata', '--no-deps', '--offline', '--format-version', '1'],
		{ cwd: path.join(ROOT, 'server'), encoding: 'utf8', timeout: PROGRAM_LIMIT_MS }
	);
	for (const { name } of JSON.parse(about).packages[0].targets) {
		assert.match(name, /^swolemate[-_]server/, `name ${name} in server/Cargo.toml`);
	}
});

test('a build folder inside the checkout is emptied', async (t) => {
	const checkout = temporaryFolder(t);
	const env = { CARGO_TARGET_DIR: path.join(checkout, 'server', 'target') };
	build(project(path.join(checkout, 'server'), 'swolemate-server'), env);

	const { code, stderr } = await runTool('dev-clean.mjs', [checkout], env);

	assert.equal(code, 0, stderr);
	assert.equal(fs.existsSync(env.CARGO_TARGET_DIR), false);
});
