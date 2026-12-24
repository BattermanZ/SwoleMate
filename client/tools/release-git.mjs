// What `just release-prepare` and `just release-publish` do with git and
// GitHub. Where a release stands is read from there on every run, so a run
// that stopped half way is finished by running it again.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ToolError } from './common.mjs';
import { highestVersion, parseVersion } from './release-common.mjs';

export const DEVELOPMENT = 'development';
export const MAIN = 'main';

/** The first line of the commit that sets a version. */
export const BUMP_SUBJECT = 'chore(release): bump client and server to ';

/** How one of the two commands says no: which check failed, and why. */
export const refusal = (command) => (check, detail) => {
	throw new ToolError(`${command} refused (${check}): ${detail}`);
};

export const short = (commit) => commit.slice(0, 12);

function run(command, args) {
	const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' });
	if (result.error) throw new ToolError(`${command} could not be started: ${result.error.message}`);
	return result;
}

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
export function runLoud(command, args) {
	const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
	if (result.error) throw new ToolError(`${command} could not be started: ${result.error.message}`);
	return result.status ?? 1;
}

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
 * Every address a push of this checkout can reach, each once. One remote can
 * push to several addresses, and two remotes can share one. The first is
 * where `origin` is read from, which is where the pull requests are.
 */
export function addresses() {
	const found = new Map([[git('remote', 'get-url', 'origin'), 'origin']]);
	for (const remote of git('remote').split('\n')) {
		const urls = git('remote', 'get-url', '--push', '--all', remote).split('\n');
		urls.forEach((url, index) => {
			if (!found.has(url)) found.set(url, index ? `${remote}, push address ${index + 1}` : remote);
		});
	}
	return [...found].map(([url, name]) => ({ url, name }));
}

/** What an address holds now: each branch and tag by its short name. */
export function refsAt({ url }) {
	const refs = { heads: new Map(), tags: new Map() };
	for (const line of git('ls-remote', '--heads', '--tags', url).split('\n')) {
		const [, commit, kind, name] = /^(\w+)\trefs\/(heads|tags)\/(.+)$/.exec(line) ?? [];
		if (name) refs[kind].set(name, commit);
	}
	return refs;
}

/** The highest version that has its tag at an address. */
export const highestTag = ({ tags }) =>
	highestVersion([...tags.keys()].filter((tag) => tag[0] === 'v').map((tag) => tag.slice(1)));

/** Make sure a commit that an address names on a branch is in this checkout too. */
export function bring({ url }, branch, commit) {
	if (run('git', ['cat-file', '-e', `${commit}^{commit}`]).status !== 0) {
		git('fetch', '--quiet', url, `refs/heads/${branch}`);
	}
}

// ── The release pull request ─────────────────────────────────────────────────

export const releaseTitle = (version) => `Release v${version}`;

/** The pull requests from `development` into `main` in one state, newest first. */
export function releasePulls(state) {
	const fields = 'number,url,title,headRefOid,mergeCommit';
	const scope = ['--head', DEVELOPMENT, '--base', MAIN, '--state', state, '--limit', '100'];
	return JSON.parse(gh('pr', 'list', ...scope, '--json', fields));
}

export const releasePull = (state, version) =>
	releasePulls(state).find((pull) => pull.title === releaseTitle(version));

// ── What git and GitHub do not show ──────────────────────────────────────────

/**
 * A step that leaves no trace in git or on GitHub, noted in this checkout's
 * git folder: the commit that passed the checks, and the hook that ran.
 */
export function note(version, step) {
	const file = path.resolve(ROOT, git('rev-parse', '--git-path', `release/v${version}/${step}`));
	return {
		exists: () => fs.existsSync(file),
		write: () => {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, '');
		}
	};
}
