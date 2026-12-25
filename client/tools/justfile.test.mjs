import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './common.mjs';
import { PROGRAM_LIMIT_MS, temporaryFolder } from './stand-in.mjs';

/** Notes what it was given, whole, and stays up as a server does. */
const VITE = `#!/bin/sh
[ "$1" != build ] || exit 0
echo "$*" > "$STAND_IN/vite.tmp" && mv "$STAND_IN/vite.tmp" "$STAND_IN/vite"
exec sleep 300
`;

/** `cargo run` stays up, and `cargo metadata` names the build folder. */
const CARGO = `#!/bin/sh
case "$1" in
	metadata) echo "{\\"target_directory\\":\\"$STAND_IN/target\\"}" ;;
	run) exec sleep 300 ;;
esac
`;

/**
 * A checkout with the real justfile and the client's real npm scripts, read by
 * the real just and npm. What they start is a stand-in. The stand-in for
 * `fuser` finds nobody, so the pair that runs on this machine is left alone,
 * and the one for `curl` gets an answer once the client has started.
 */
function standInCheckout(t) {
	// Hooks run in the order they are added: this one needs the folder.
	t.after(() => succeeds('dev-stop'));
	const root = temporaryFolder(t);
	const write = (name, text) => {
		const file = path.join(root, name);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, text, { mode: 0o755 });
	};
	write('justfile', fs.readFileSync(path.join(ROOT, 'justfile')));
	write('client/package.json', fs.readFileSync(path.join(ROOT, 'client/package.json')));
	write('client/package-lock.json', '');
	write('client/node_modules/.package-lock.json', '');
	write('client/node_modules/.bin/vite', VITE);
	write('client/node_modules/.bin/svelte-kit', '#!/bin/sh\n');
	write('client/tools/data-copy.mjs', '');
	write('bin/cargo', CARGO);
	write('bin/fuser', '#!/bin/sh\nexit 1\n');
	write('bin/curl', '#!/bin/sh\n[ -e "$STAND_IN/vite" ]\n');
	write('target/debug/swolemate-server', '#!/bin/sh\nexec sleep 300\n');
	fs.mkdirSync(path.join(root, 'server'));
	fs.mkdirSync(path.join(root, 'copy'));

	const env = {
		...process.env,
		PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`,
		STAND_IN: root,
		SWOLEMATE_COPY_DIR: path.join(root, 'copy'),
		// npm would ask the network whether a newer npm is out.
		NPM_CONFIG_UPDATE_NOTIFIER: 'false',
		// With it, a runner that `just test-client` starts runs no test.
		NODE_TEST_CONTEXT: undefined
	};
	const just = (...args) => {
		const { status, stdout, stderr } = spawnSync('just', args, {
			cwd: root,
			env,
			encoding: 'utf8',
			timeout: PROGRAM_LIMIT_MS
		});
		return { code: status, said: stdout + stderr };
	};
	const succeeds = (...args) => {
		const { code, said } = just(...args);
		assert.equal(code, 0, said);
	};
	return {
		write,
		just,
		succeeds,
		vite: () => fs.readFileSync(path.join(root, 'vite'), 'utf8').trim()
	};
}

for (const [recipe, options] of [
	['dev-start', 'dev --host 0.0.0.0 --port 2470 --strictPort'],
	['copy-start', 'preview --host 127.0.0.1 --port 2470 --strictPort']
]) {
	test(`\`just ${recipe}\` hands the client its address and port`, (t) => {
		const checkout = standInCheckout(t);

		checkout.succeeds(recipe);
		checkout.succeeds('dev-wait');

		assert.equal(checkout.vite(), options);
	});
}

for (const [app, tools] of [
	[0, 0],
	[1, 0],
	[0, 1]
]) {
	test(`\`just test-client\` runs both halves, which end with ${app} and ${tools}`, (t) => {
		const checkout = standInCheckout(t);
		checkout.write('bin/npx', `#!/bin/sh\necho 'the tests of the app'\nexit ${app}\n`);
		checkout.write(
			'client/tools/one.test.mjs',
			`console.log('the tests of the tools'); process.exitCode = ${tools};`
		);

		const { code, said } = checkout.just('test-client');

		assert.equal(code === 0, app === 0 && tools === 0, said);
		assert.match(said, /the tests of the app\n[^]*the tests of the tools/);
	});
}
