// `just release-publish <version>`: merges the release pull request as one
// commit, tags it, keeps a backup branch of `development`, puts `development`
// level with `main` on every remote, then runs the release hook.
//
// It runs only on the owner's word. Nothing here can check that.
//
// Every step looks first whether it is done, on each remote, so a run that
// stopped half way is finished by running it again. No tag is ever moved, and
// `development` is only moved off commits that the backup branch holds: work
// that landed after the merge stays on it.

import fs from 'node:fs';
import { run } from './common.mjs';
import {
	WHATS_NEW,
	compareVersions,
	entryList,
	readEntry,
	tagOf,
	today
} from './release-common.mjs';
import {
	DEVELOPMENT,
	MAIN,
	branchAt,
	contains,
	gh,
	git,
	highestTag,
	note,
	push,
	readRemotes,
	refusal,
	releasePull,
	releaseTitle,
	requireCleanDevelopment,
	runLoud,
	short,
	versionArgument
} from './release-git.mjs';

const HOOK = 'SWOLEMATE_RELEASE_HOOK';
const refuse = refusal('release-publish');

/** The program that builds and switches the live app, when there is one. */
function hookProgram() {
	const program = process.env[HOOK];
	if (!program) return null;
	try {
		fs.accessSync(program, fs.constants.X_OK);
		if (fs.statSync(program).isFile()) return fs.realpathSync(program);
	} catch {
		// Said below, with the other way it can be wrong.
	}
	return refuse('release hook', `${HOOK} names ${program}, which is not a program that can run.`);
}

const localTag = (tag) => git('for-each-ref', '--format=%(objectname)', `refs/tags/${tag}`);

// ── Before the merge ─────────────────────────────────────────────────────────

/** Everything that must hold before the merge, since nothing takes it back. */
function requireReady(version, remotes, pull) {
	const again = `Run \`just release-prepare ${version}\` again.`;
	const [tag, tip] = [tagOf(version), pull.headRefOid];
	const at = `at ${short(tip)}, the commit of ${pull.url}`;
	if (git('rev-parse', 'HEAD') !== tip) refuse(DEVELOPMENT, `here it is not ${at}. ${again}`);
	if (!note(version, `checked-${tip}`).exists()) {
		refuse('checks', `${short(tip)} has not passed them in this checkout. ${again}`);
	}
	if (localTag(tag)) {
		refuse('tag', `${tag} is in this checkout already, and nothing has merged. No tag is moved.`);
	}
	for (const remote of remotes) {
		if (remote.heads.get(DEVELOPMENT) !== tip) {
			refuse(DEVELOPMENT, `on ${remote.name} it is not ${at}. ${again}`);
		}
		if (remote.tags.has(tag)) {
			refuse(
				'tag',
				`${tag} is on ${remote.name} already, and nothing has merged. No tag is moved.`
			);
		}
		// The merge goes on top of the first remote's `main`, so another remote
		// takes it only when its own `main` holds nothing more.
		const isFirst = remote === remotes[0];
		const main = branchAt(remote, MAIN);
		if (main && !contains(isFirst ? tip : branchAt(remotes[0], MAIN), main)) {
			const other = isFirst ? DEVELOPMENT : `${MAIN} on ${remotes[0].name}`;
			refuse(MAIN, `on ${remote.name} it holds commits that ${other} does not.`);
		}
	}
}

/** GitHub refuses when `development` has moved since the checks above. */
async function merge(version, pull) {
	const text = git('show', `${pull.headRefOid}:${WHATS_NEW}`);
	const fields = {
		merge_method: 'squash',
		sha: pull.headRefOid,
		commit_title: `chore(release): ${tagOf(version)} (#${pull.number})`,
		commit_message: entryList(await readEntry(text, version))
	};
	const answer = gh(
		'api',
		'--method',
		'PUT',
		`repos/{owner}/{repo}/pulls/${pull.number}/merge`,
		...Object.entries(fields).flatMap(([name, value]) => ['-f', `${name}=${value}`])
	);
	const { sha } = JSON.parse(answer);
	console.log(`Merged ${pull.url} into ${MAIN} as ${short(sha)}.`);
	return sha;
}

// ── After the merge ──────────────────────────────────────────────────────────
//
// `tip` is the commit of `development` that was released, and `commit` the
// one commit on `main` it became.

/** The merge must be one commit on `main`, holding exactly what was checked. */
function requireSquash({ commit, tip }) {
	const trees = git('rev-parse', `${commit}^{tree}`, `${tip}^{tree}`).split('\n');
	const parents = git('rev-parse', `${commit}^@`).split('\n');
	if (!contains(`origin/${MAIN}`, commit) || trees[0] !== trees[1] || parents.length !== 1) {
		refuse(
			'merge commit',
			`${short(commit)} is not one commit on ${MAIN} with the content of ${short(tip)}. Nothing was tagged or moved; look at what landed on ${MAIN}.`
		);
	}
}

function pushMain(remotes, { commit }) {
	for (const remote of remotes) {
		const main = branchAt(remote, MAIN);
		if (main && contains(main, commit)) continue;
		push(remote, `${commit}:refs/heads/${MAIN}`);
		console.log(`Pushed ${MAIN} to ${remote.name}.`);
	}
}

/**
 * The same tag everywhere. One that a remote has already is taken from there,
 * once it is known to name the release: a remote lists the commit an
 * annotated tag names beside the tag, as `<tag>^{}`.
 */
function pushTag(remotes, { tag, commit }) {
	const no = (where) =>
		refuse('tag', `${tag} ${where} is not the tag of ${short(commit)}. No tag is moved.`);

	const mine = localTag(tag);
	if (mine && (mine === commit || git('rev-parse', `${mine}^{commit}`) !== commit)) {
		no('in this checkout');
	}
	const stray = remotes.find(({ tags }) => tags.has(tag) && tags.get(`${tag}^{}`) !== commit);
	if (stray) no(`on ${stray.name}`);
	const holder = remotes.find((remote) => remote.tags.has(tag));
	if (holder) {
		git('fetch', '--quiet', '--no-tags', holder.url, `+refs/tags/${tag}:refs/tags/${tag}`);
	} else if (!mine) {
		git('tag', '--annotate', tag, commit, '-m', `SwoleMate ${tag}`);
		console.log(`Tagged ${short(commit)} as ${tag}.`);
	}
	const here = localTag(tag);
	for (const remote of remotes) {
		const there = remote.tags.get(tag);
		if (there && there !== here) no(`on ${remote.name}`);
		if (there) continue;
		push(remote, `refs/tags/${tag}`);
		console.log(`Pushed ${tag} to ${remote.name}.`);
	}
}

/** The branch that keeps `development` as it was. A run that stopped may have made it. */
function pushBackup(remotes, { tag, tip }) {
	const prefix = `backup/${DEVELOPMENT}-pre-${tag}-`;
	const isBackup = ([name, commit]) => name.startsWith(prefix) && commit === tip;
	const found = remotes.map((remote) => [...remote.heads].find(isBackup)?.[0]);
	const backup = found.find(Boolean) ?? prefix + today().replaceAll('-', '');
	remotes.forEach((remote, index) => {
		if (found[index]) return;
		push(remote, `${tip}:refs/heads/${backup}`);
		console.log(`Kept ${DEVELOPMENT} as ${backup} on ${remote.name}.`);
	});
	return backup;
}

/**
 * Where `development` belongs now, on every remote: on the release. Work that
 * landed on one of them since the merge stays. What holds the release already
 * is right as it is, and what was added to the released commit gets the
 * release as a second parent. Its content is right then, because the released
 * commit and the release hold the same files.
 */
function developmentAfter(remotes, { commit, tip, tag }) {
	let target = commit;
	for (const remote of remotes) {
		const now = branchAt(remote, DEVELOPMENT);
		if (!now || contains(tip, now) || contains(target, now)) continue;
		if (contains(now, target)) {
			target = now;
		} else if (target === commit && contains(now, tip)) {
			const message = `chore(release): join ${tag} to the work that landed after it`;
			target = git('commit-tree', `${now}^{tree}`, '-p', now, '-p', commit, '-m', message);
		} else {
			refuse(
				DEVELOPMENT,
				`on ${remote.name} it holds commits that belong neither to this release nor after it on every remote. It was moved nowhere. Someone has to look at them first.`
			);
		}
	}
	return target;
}

function realign(remotes, release) {
	const target = developmentAfter(remotes, release);
	for (const remote of remotes) {
		const now = branchAt(remote, DEVELOPMENT);
		if (now === target) continue;
		// The lease: it moves only if it is still where it was just seen.
		const lease = `--force-with-lease=refs/heads/${DEVELOPMENT}:${now ?? ''}`;
		push(remote, `${target}:refs/heads/${DEVELOPMENT}`, lease);
		console.log(`Put ${DEVELOPMENT} at ${short(target)} on ${remote.name}.`);
	}
}

/** This checkout's own `development`. It moves only off commits that a remote has. */
function realignHere({ commit }) {
	if (contains('HEAD', commit)) return;
	if (!git('branch', '--remotes', '--contains', 'HEAD')) {
		refuse(
			DEVELOPMENT,
			`here it holds commits that no remote has. Every remote is done; keep those commits on a branch of their own, put ${DEVELOPMENT} back on origin's, and run this again.`
		);
	}
	git('reset', '--quiet', '--keep', `origin/${DEVELOPMENT}`);
}

/** Read every remote once more, and say what it holds. */
function verify({ commit, tag, tip }, backup) {
	const tagHere = localTag(tag);
	for (const remote of readRemotes()) {
		const branches = [MAIN, DEVELOPMENT].map((name) => ({ name, at: branchAt(remote, name) }));
		const lacking = branches.find(({ at }) => !at || !contains(at, commit));
		if (lacking) {
			refuse('remotes', `${lacking.name} on ${remote.name} lacks the release. Run this again.`);
		}
		if (remote.tags.get(tag) !== tagHere || remote.heads.get(backup) !== tip) {
			refuse('remotes', `${remote.name} lacks ${tag} or ${backup}. Run this again.`);
		}
		const [main, development] = branches.map(({ name, at }) => `${name} ${short(at)}`);
		console.log(`${remote.name}: ${main}, ${development}, ${tag}, ${backup}`);
	}
}

function runHook(hook, version) {
	const ran = note(version, 'hook-done');
	if (!hook) {
		console.log(`${HOOK} is not set, so nothing was built and the live app was not touched.`);
	} else if (ran.exists()) {
		console.log('The release hook has run for this version already.');
	} else {
		console.log(`\nRunning the release hook, ${hook}.\n`);
		const status = runLoud(hook, [version]);
		if (status !== 0) {
			refuse(
				'release hook',
				`it ended with exit code ${status}. The code is released, the live app may not be. Fix the cause and run \`just release-publish ${version}\` again: only the hook is left.`
			);
		}
		ran.write();
	}
}

await run(async (args) => {
	console.log(
		"This runs only on the owner's word, given for this release. Nothing here can check that."
	);
	const version = versionArgument(args, refuse);
	requireCleanDevelopment(refuse);
	const hook = hookProgram();
	const before = readRemotes();
	const highest = highestTag(before[0]);
	if (highest && compareVersions(highest, version) > 0) {
		refuse('version', `${highest} is out already, and it is above ${version}.`);
	}
	git('fetch', '--quiet', 'origin');

	const merged = releasePull('merged', version);
	const pull = merged ?? releasePull('open', version);
	if (!pull) {
		refuse(
			'release pull request',
			`none is open from ${DEVELOPMENT} into ${MAIN} with the title "${releaseTitle(version)}". \`just release-prepare ${version}\` opens it.`
		);
	}
	if (merged && !merged.mergeCommit) {
		refuse('merge commit', `GitHub does not name the one of ${merged.url} yet. Run this again.`);
	}
	if (!merged) requireReady(version, before, pull);
	const release = {
		tag: tagOf(version),
		tip: pull.headRefOid,
		commit: merged ? merged.mergeCommit.oid : await merge(version, pull)
	};

	git('fetch', '--quiet', 'origin');
	requireSquash(release);
	const remotes = readRemotes();
	pushMain(remotes, release);
	pushTag(remotes, release);
	const backup = pushBackup(remotes, release);
	realign(remotes, release);
	for (const remote of git('remote').split('\n')) git('fetch', '--quiet', remote);
	realignHere(release);
	verify(release, backup);

	runHook(hook, version);
	console.log(`\n${release.tag} is released.`);
});
