// What `just release-prepare` and `just release-publish` do with git and
// GitHub. Where a release stands is read from there on every run, so a run
// that stopped half way is finished by running it again.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ToolError } from './common.mjs';
import { highestVersion, parseVersion, tagOf, versionOf } from './release-common.mjs';

export const DEVELOPMENT = 'development';
export const MAIN = 'main';

/** The first line of the commit that sets a version. */
export const BUMP_SUBJECT = 'chore(release): bump client and server to ';

/** How one of the two commands says no: which check failed, and why. */
export const refusal = (command) => (check, detail) => {
	throw new ToolError(`${command} refused (${check}): ${detail}`);
};

export const short = (commit) => commit.slice(0, 12);

function start(command, args, options) {
	const result = spawnSync(command, args, { cwd: ROOT, ...options });
	if (result.error) throw new ToolError(`${command} could not be started: ${result.error.message}`);
	return result;
}

const run = (command, args) => start(command, args, { encoding: 'utf8' });

function checked(command, args) {
	const { status, stdout, stderr } = run(command, args);
	if (status !== 0) {
		const why = stderr.trim() || stdout.trim() || `exit ${status}`;
		throw new ToolError(`${command} ${args.slice(0, 2).join(' ')} failed: ${why}`);
	}
	return stdout.trim();
}

export const git = (...args) => checked('git', args);
export const gh = (...args) => checked('gh', args);

/** Run a program with its output on the screen, and give back its exit code. */
export const runLoud = (command, args) => start(command, args, { stdio: 'inherit' }).status ?? 1;

/** The one argument both commands take. */
export function versionArgument(args, refuse) {
	if (args.length !== 1 || !parseVersion(args[0])) {
		refuse('version', `give one version as three plain numbers, such as 3.4.0, not "${args}".`);
	}
	return args[0];
}

export function requireCleanDevelopment(refuse) {
	const changes = git('status', '--porcelain');
	if (changes) refuse('clean tree', `commit, stash or remove these first:\n${changes}`);
	const branch = git('branch', '--show-current');
	if (branch !== DEVELOPMENT) {
		refuse('branch', `this checkout is on ${branch || 'no branch'}, not on ${DEVELOPMENT}.`);
	}
}

/** Whether `ancestor` is `commit` or in its history. Both must be here. */
export const contains = (commit, ancestor) =>
	run('git', ['merge-base', '--is-ancestor', ancestor, commit]).status === 0;

// ── The remotes ──────────────────────────────────────────────────────────────

/**
 * Every address a push of this checkout can reach, each once, with the
 * branches and tags it holds now. One remote can push to several addresses,
 * and two remotes can share one. The first is where `origin` is read from,
 * which is where the pull requests are. Call it again for a fresh look.
 */
export function readRemotes() {
	// One line for each address: its remote, the address, and `(fetch)` or `(push)`.
	const lines = git('remote', '--verbose').split('\n');
	const all = lines.map((line) => /^(\S+)\t(.+) \((fetch|push)\)/.exec(line).slice(1));
	const [, first] = all.find(([remote, , use]) => remote === 'origin' && use === 'fetch');
	const found = new Map([[first, 'origin']]);
	for (const [remote, url, use] of all) {
		if (use === 'push' && !found.has(url)) {
			const taken = [...found.values()].includes(remote);
			found.set(url, taken ? `${remote}, second address` : remote);
		}
	}
	return [...found].map(([url, name]) => ({ url, name, ...refsAt(url) }));
}

function refsAt(url) {
	const refs = { heads: new Map(), tags: new Map() };
	for (const line of git('ls-remote', '--heads', '--tags', url).split('\n')) {
		const [, commit, kind, name] = /^(\w+)\trefs\/(heads|tags)\/(.+)$/.exec(line) ?? [];
		if (name) refs[kind].set(name, commit);
	}
	return refs;
}

/** The highest version that has its tag at an address. */
export const highestTag = ({ tags }) => highestVersion([...tags.keys()].map(versionOf));

/** The commit of a remote's branch, fetched when it is not here yet. Null without the branch. */
export function branchAt(remote, branch) {
	const commit = remote.heads.get(branch);
	if (!commit) return null;
	if (run('git', ['cat-file', '-e', `${commit}^{commit}`]).status !== 0) {
		git('fetch', '--quiet', remote.url, `refs/heads/${branch}`);
	}
	return commit;
}

/**
 * Push one thing to one remote, and nothing with it: a machine may be set to
 * send along every tag that is lying in the checkout.
 */
export function push({ url }, what, ...options) {
	git('push', '--quiet', '--no-follow-tags', ...options, url, what);
}

// ── The release pull request ─────────────────────────────────────────────────

export const releaseTitle = (version) => `Release ${tagOf(version)}`;

/**
 * The pull requests from `development` into `main` in one state, newest first.
 * A fork may have a `development` too, and its pull requests are not ours.
 */
export function pullsIntoMain(state) {
	const fields = 'number,url,title,headRefOid,mergeCommit,isCrossRepository';
	const scope = ['--head', DEVELOPMENT, '--base', MAIN, '--state', state, '--limit', '100'];
	const pulls = JSON.parse(gh('pr', 'list', ...scope, '--json', fields));
	return pulls.filter((pull) => !pull.isCrossRepository);
}

export const releasePull = (state, version) =>
	pullsIntoMain(state).find((pull) => pull.title === releaseTitle(version));

// ── What git and GitHub do not show ──────────────────────────────────────────

/**
 * A step that leaves no trace in git or on GitHub, noted in this checkout's
 * git folder: the commit that passed the checks, and the hook that ran.
 */
export function note(version, step) {
	const file = path.resolve(
		ROOT,
		git('rev-parse', '--git-path', `release/${tagOf(version)}/${step}`)
	);
	return {
		exists: () => fs.existsSync(file),
		write: () => {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, '');
		}
	};
}
