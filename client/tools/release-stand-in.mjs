// What the release commands' tests share: a small project whose remotes are
// two bare repositories in a temporary folder, with stand-ins for GitHub's
// `gh`, for `just` and for the release hook. No git setting of the machine is
// read, so nothing here can reach a real remote.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before } from 'node:test';
import { PROGRAM_LIMIT_MS, temporaryFolder } from './stand-in.mjs';

const TOOLS = [
	'common.mjs',
	'release-common.mjs',
	'release-git.mjs',
	'release-prepare.mjs',
	'release-publish.mjs'
];

/**
 * GitHub, kept in a JSON file. It squash-merges in the first bare repository
 * the way GitHub does: one commit on `main` with the pull request's content,
 * refused when its branch is no longer at the commit the caller names.
 */
const GH = `#!/usr/bin/env node
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2);
const state = JSON.parse(fs.readFileSync(process.env.STAND_IN_STATE, 'utf8'));
const save = () => fs.writeFileSync(process.env.STAND_IN_STATE, JSON.stringify(state));
const fail = (why) => { console.error(why); process.exit(1); };
const option = (name) => args[args.indexOf(name) + 1];
const field = (name) => args.find((arg) => arg.startsWith(name + '=')).slice(name.length + 1);
const git = (...rest) => execFileSync('git', ['--git-dir', process.env.STAND_IN_FIRST, ...rest], { encoding: 'utf8' }).trim();
if (process.env.STAND_IN_FAIL === args.slice(0, 2).join(' ')) fail('HTTP 502');
if (args[0] === 'pr' && args[1] === 'list') {
	const found = state.pulls.filter((pull) => pull.head === option('--head') && pull.base === option('--base') && pull.state === option('--state'));
	console.log(JSON.stringify(found.map((pull) => ({ ...pull, headRefOid: pull.merged ?? git('rev-parse', pull.head) }))));
} else if (args[0] === 'pr' && args[1] === 'create') {
	const number = state.pulls.length + 1;
	const url = 'https://github.test/pull/' + number;
	state.pulls.push({ number, url, state: 'open', head: option('--head'), base: option('--base'), title: option('--title'), body: option('--body') });
	save();
	console.log(url);
} else if (args[0] === 'api' && option('--method') === 'PUT' && field('merge_method') === 'squash') {
	const number = Number(/^repos\\/\\{owner\\}\\/\\{repo\\}\\/pulls\\/(\\d+)\\/merge$/.exec(args[3])[1]);
	const pull = state.pulls.find((candidate) => candidate.number === number);
	const tip = git('rev-parse', pull.head);
	if (field('sha') !== tip) fail('HTTP 409: Head branch was modified');
	const content = process.env.STAND_IN_OTHER_CONTENT ? git('rev-parse', 'main^{tree}') : git('rev-parse', tip + '^{tree}');
	const sha = git('commit-tree', content, '-p', git('rev-parse', 'main'), '-m', field('commit_title'), '-m', field('commit_message'));
	git('update-ref', 'refs/heads/main', sha);
	Object.assign(pull, { state: 'merged', merged: tip, mergeCommit: { oid: sha } });
	save();
	console.log(JSON.stringify({ sha, merged: true }));
} else {
	fail('the stand-in for gh does not know: ' + args.join(' '));
}
`;

/** `just check` and `just test`: notes the commit it ran on, and ends as it is told to. */
const JUST = `#!/bin/sh
echo "just $1 $(git log -1 --format=%s)" >> "$STAND_IN_LOG"
[ -z "$STAND_IN_TOUCH" ] || echo changed >> "$STAND_IN_TOUCH"
[ "$1" != "$STAND_IN_FAILING_RECIPE" ] || exit 7
`;

const HOOK = `#!/bin/sh
echo "hook $*" >> "$STAND_IN_LOG"
exit "\${STAND_IN_HOOK_EXIT:-0}"
`;

const WHATS_NEW = `export interface Entry { version: string; date: string }
export const CHANGELOG: Entry[] = [
	{
		version: '1.1.0',
		date: '',
		title: 'Two things',
		features: ['A new thing.'],
		fixes: ["An old thing that didn't work."]
	},
	{ version: '1.0.0', date: '2026-01-01', title: 'The start', features: ['Everything.'] }
];
`;

const json = (content) => `${JSON.stringify(content, null, '\t')}\n`;

const PROJECT = {
	'server/Cargo.toml':
		'[package]\nname = "swolemate-server"\nversion = "1.0.0"\n\n[dependencies]\nleft = "1.0.0"\n',
	'server/Cargo.lock':
		'version = 4\n\n[[package]]\nname = "left"\nversion = "1.0.0"\n\n[[package]]\nname = "swolemate-server"\nversion = "1.0.0"\n',
	'client/package.json': json({ name: 'swolemate-client', version: '1.0.0' }),
	'client/package-lock.json': json({
		name: 'swolemate-client',
		version: '1.0.0',
		packages: { '': { version: '1.0.0' }, 'node_modules/left': { version: '1.0.0' } }
	}),
	'client/src/lib/changelog.ts': WHATS_NEW
};

const REMOTES = { first: '../first.git', second: '../second.git' };

/** The things a test asks of the project in a folder. */
function projectIn(folder) {
	const inside = (name) => path.join(folder, name);
	const [root, first, second, bin] = ['work', 'first.git', 'second.git', 'bin'].map(inside);
	// A git hook that runs the tests names its own repository in GIT_DIR.
	const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'));
	const env = {
		...Object.fromEntries(inherited),
		PATH: `${bin}${path.delimiter}${process.env.PATH}`,
		GIT_CONFIG_GLOBAL: '/dev/null',
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_ALLOW_PROTOCOL: 'file',
		// Nothing here has to survive a power cut, or grows old enough to tidy.
		GIT_CONFIG_COUNT: '2',
		GIT_CONFIG_KEY_0: 'core.fsync',
		GIT_CONFIG_VALUE_0: 'none',
		GIT_CONFIG_KEY_1: 'maintenance.auto',
		GIT_CONFIG_VALUE_1: 'false',
		STAND_IN_STATE: inside('github.json'),
		STAND_IN_LOG: inside('log'),
		STAND_IN_FIRST: first,
		SWOLEMATE_RELEASE_HOOK: ''
	};
	for (const who of ['AUTHOR', 'COMMITTER']) {
		env[`GIT_${who}_NAME`] = 'Release Test';
		env[`GIT_${who}_EMAIL`] = 'release@test.invalid';
	}

	const project = {
		root,
		first,
		second,
		bin,
		hook: inside('hook'),
		git: (...args) => {
			const { status, stdout, stderr } = spawnSync('git', args, {
				cwd: root,
				env,
				encoding: 'utf8',
				timeout: PROGRAM_LIMIT_MS
			});
			if (status !== 0) throw new Error(`git ${args.join(' ')}: ${stderr}`);
			return stdout.trim();
		},
		/** What a bare repository answers. Nothing when it has no such thing. */
		at: (bare, ...args) =>
			spawnSync('git', ['--git-dir', bare, ...args], {
				env,
				encoding: 'utf8',
				timeout: PROGRAM_LIMIT_MS
			}).stdout.trim(),
		write: (file, text) => {
			fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
			fs.writeFileSync(path.join(root, file), text);
		},
		read: (file) => fs.readFileSync(path.join(root, file), 'utf8'),
		/** A change that lands on `development` everywhere, as a merged ticket does. */
		land: (file, text) => {
			project.write(file, text);
			project.git('add', '.');
			project.git('commit', '--quiet', '-m', `change ${file}`);
			project.git('push', '--quiet', 'origin', 'development');
			return project.git('rev-parse', 'HEAD');
		},
		/** A change that lands on one remote from another checkout, unseen by this one. */
		landElsewhere: (bare, branch, file) => {
			const other = fs.mkdtempSync(inside('other-'));
			const git = (...args) => project.git('-C', other, ...args);
			git('clone', '--quiet', '--branch', branch, bare, '.');
			fs.writeFileSync(path.join(other, file), `${file}\n`);
			git('add', '.');
			git('commit', '--quiet', '-m', `change ${file}`);
			git('push', '--quiet', 'origin', branch);
			return project.at(bare, 'rev-parse', branch);
		},
		/** What `just` and the hook were asked to do, in order. */
		log: () =>
			fs.existsSync(env.STAND_IN_LOG)
				? fs.readFileSync(env.STAND_IN_LOG, 'utf8').trim().split('\n')
				: [],
		/** Make a bare repository refuse the pushes to one ref, or, with null, none. */
		refuse: (bare, ref) => {
			const hook = path.join(bare, 'hooks', 'update');
			if (!ref) return fs.rmSync(hook);
			const script = `#!/bin/sh\ncase "$1" in ${ref}) echo 'stopped here on purpose' >&2; exit 1 ;; esac\n`;
			fs.mkdirSync(path.dirname(hook), { recursive: true });
			fs.writeFileSync(hook, script, { mode: 0o755 });
		},
		pulls: () => JSON.parse(fs.readFileSync(env.STAND_IN_STATE, 'utf8')).pulls,
		setPulls: (pulls) => fs.writeFileSync(env.STAND_IN_STATE, JSON.stringify({ pulls })),
		/** Run one of the two commands, as its recipe does. */
		release: (command, args = ['1.1.0'], extra = {}) => {
			const { status, stdout, stderr } = spawnSync(
				process.execPath,
				['--disable-warning=ExperimentalWarning', `client/tools/release-${command}.mjs`, ...args],
				{ cwd: root, env: { ...env, ...extra }, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS }
			);
			return { code: status, stdout, stderr };
		}
	};
	return project;
}

function build(folder) {
	const project = projectIn(folder);
	const { root, bin, git } = project;
	fs.mkdirSync(bin);
	fs.mkdirSync(root);
	for (const [file, text] of [
		[path.join(bin, 'gh'), GH],
		[path.join(bin, 'just'), JUST],
		[project.hook, HOOK]
	]) {
		fs.writeFileSync(file, text, { mode: 0o755 });
	}
	project.setPulls([]);
	const init = ['init', '--quiet', '--template=', '--initial-branch=main'];
	for (const url of Object.values(REMOTES)) git(...init, '--bare', url);
	git(...init);
	for (const [file, text] of Object.entries(PROJECT)) project.write(file, text);
	for (const tool of TOOLS) {
		project.write(`client/tools/${tool}`, fs.readFileSync(path.join(import.meta.dirname, tool)));
	}
	git('add', '.');
	git('commit', '--quiet', '-m', 'v1.0.0');
	git('tag', '--annotate', 'v1.0.0', '-m', 'v1.0.0');
	git('remote', 'add', 'origin', REMOTES.first);
	git('remote', 'set-url', '--add', '--push', 'origin', REMOTES.first);
	git('remote', 'set-url', '--add', '--push', 'origin', REMOTES.second);
	git('remote', 'add', 'second', REMOTES.second);
	git('switch', '--quiet', '--create', 'development');
	git('push', '--quiet', 'origin', 'main', 'development', 'v1.0.0');
	project.land('README.md', 'A change.\n');
	git('fetch', '--quiet', '--all');
	return project;
}

let original;

/**
 * Before the tests of a file: build the project once, and do with it what
 * they all start from. Each test then gets a copy.
 */
export function buildProject(start = () => {}) {
	before(() => {
		original = fs.mkdtempSync(path.join(os.tmpdir(), 'swolemate-release-'));
		start(build(original));
	});
	after(() => fs.rmSync(original, { recursive: true, force: true }));
}

/**
 * A checkout on `development`, one commit after v1.0.0. `origin` pushes to two
 * addresses, and the second one also has a remote of its own.
 */
export function standInProject(t) {
	const folder = temporaryFolder(t);
	fs.cpSync(original, folder, { recursive: true });
	return projectIn(folder);
}

// ── For release-publish ──────────────────────────────────────────────────────

export const TAG = 'v1.1.0';

/** Before the tests of a file: a project whose release is prepared. */
export const buildPrepared = () =>
	buildProject((project) => {
		const { code, stderr } = project.release('prepare');
		assert.equal(code, 0, stderr);
	});

/** A copy of it: the release pull request is open. */
export function prepared(t) {
	const project = standInProject(t);
	return {
		...project,
		remotes: [project.first, project.second],
		tip: project.git('rev-parse', 'HEAD'),
		oldMain: project.at(project.first, 'rev-parse', 'main'),
		hooks: () => project.log().filter((line) => line.startsWith('hook')),
		publish: (extra = {}) =>
			project.release('publish', ['1.1.0'], { SWOLEMATE_RELEASE_HOOK: project.hook, ...extra })
	};
}

/** Everything both remotes hold. */
export const refs = (project) => project.remotes.map((bare) => project.at(bare, 'for-each-ref'));

export function assertRefused({ code, stderr }, reason) {
	assert.equal(code, 1, stderr);
	assert.match(stderr, /^error: release-publish refused \(/m);
	assert.match(stderr, reason);
}

const BACKUP = /^backup\/development-pre-v1\.1\.0-\d{8}$/;

const branches = (project, bare) =>
	project.at(bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n');

/** Every remote holds the whole release, and nothing was lost on the way. */
export function assertReleased(project) {
	const release = project.at(project.first, 'rev-parse', 'main');
	assert.equal(project.at(project.first, 'rev-parse', `${release}^@`), project.oldMain);
	assert.equal(
		project.at(project.first, 'rev-parse', `${release}^{tree}`),
		project.git('rev-parse', `${project.tip}^{tree}`)
	);
	for (const bare of project.remotes) {
		assert.equal(project.at(bare, 'rev-parse', 'main'), release);
		assert.equal(project.at(bare, 'rev-parse', 'development'), release);
		assert.equal(project.at(bare, 'cat-file', '-t', TAG), 'tag');
		assert.equal(project.at(bare, 'rev-parse', `${TAG}^{commit}`), release);
		const backups = branches(project, bare).filter((name) => name.startsWith('backup/'));
		assert.equal(backups.length, 1);
		assert.match(backups[0], BACKUP);
		assert.equal(project.at(bare, 'rev-parse', backups[0]), project.tip);
	}
	assert.equal(project.git('rev-parse', 'development'), release);
	assert.equal(project.git('status', '--porcelain'), '');
	return release;
}
