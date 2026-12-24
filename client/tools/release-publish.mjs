// `just release-publish <version>`: merges the release pull request as one
// commit, tags it, keeps a backup branch of `development`, puts `development`
// level with `main` on every remote, then runs the release hook.
//
// It runs only on the owner's word. Nothing here can check that.
//
// Every step looks first whether it is done, on each remote, so a run that
// stopped half way is finished by running it again. No tag is ever moved, and
// `development` is only moved off commits that the backup branch holds.

import fs from 'node:fs';
import { run } from './common.mjs';
import { WHATS_NEW, compareVersions, entryLines, readEntry } from './release-common.mjs';
import {
	DEVELOPMENT,
	MAIN,
	addresses,
	bring,
	contains,
	gh,
	git,
	highestTag,
	note,
	refsAt,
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
function requireReady(version, tag, remotes, pull) {
	const tip = pull.headRefOid;
	for (const remote of remotes) {
		const { heads, tags } = refsAt(remote);
		if (heads.get(DEVELOPMENT) !== tip) {
			refuse(
				DEVELOPMENT,
				`on ${remote.name} it is not at ${short(tip)}, the commit of ${pull.url}. Run \`just release-prepare ${version}\` again.`
			);
		}
		if (tags.has(tag)) {
			refuse(
				'tag',
				`${tag} is on ${remote.name} already, and nothing has merged. No tag is moved.`
			);
		}
	}
	if (localTag(tag)) {
		refuse('tag', `${tag} is in this checkout already, and nothing has merged. No tag is moved.`);
	}
	if (git('rev-parse', 'HEAD') !== tip) {
		refuse(DEVELOPMENT, `here it is not at ${short(tip)}, the commit of ${pull.url}.`);
	}
	if (!note(version, `checked-${tip}`).exists()) {
		refuse(
			'checks',
			`${short(tip)} has not passed them in this checkout. Run \`just release-prepare ${version}\` again.`
		);
	}
	if (!contains(tip, `origin/${MAIN}`)) {
		refuse(
			MAIN,
			`it holds commits that ${DEVELOPMENT} does not. Merge ${MAIN} into ${DEVELOPMENT} first.`
		);
	}
}

/** GitHub refuses when `development` has moved since the checks above. */
async function merge(version, pull) {
	const text = git('show', `${pull.headRefOid}:${WHATS_NEW}`);
	const lines = entryLines(await readEntry(text, version)).map((line) => `- ${line}`);
	const fields = {
		merge_method: 'squash',
		sha: pull.headRefOid,
		commit_title: `chore(release): v${version} (#${pull.number})`,
		commit_message: lines.join('\n')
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

/** The merge must be one commit on `main`, holding exactly what was checked. */
function requireSquash(release, tip) {
	const trees = git('rev-parse', `${release}^{tree}`, `${tip}^{tree}`).split('\n');
	const parents = git('rev-parse', `${release}^@`).split('\n');
	if (!contains(`origin/${MAIN}`, release) || trees[0] !== trees[1] || parents.length !== 1) {
		refuse(
			'merge commit',
			`${short(release)} is not one commit on ${MAIN} with the content of ${short(tip)}. Nothing was tagged or moved; look at what landed on ${MAIN}.`
		);
	}
}

function pushMain(remotes, release) {
	for (const remote of remotes) {
		const main = refsAt(remote).heads.get(MAIN);
		if (main) bring(remote, MAIN, main);
		if (main && contains(main, release)) continue;
		git('push', '--quiet', remote.url, `${release}:refs/heads/${MAIN}`);
		console.log(`Pushed ${MAIN} to ${remote.name}.`);
	}
}

function pushTag(remotes, tag, release) {
	const holders = remotes.filter((remote) => refsAt(remote).tags.has(tag));
	if (!localTag(tag)) {
		if (holders.length) {
			git('fetch', '--quiet', holders[0].url, `refs/tags/${tag}:refs/tags/${tag}`);
		} else {
			git('tag', '--annotate', tag, release, '-m', `SwoleMate ${tag}`);
			console.log(`Tagged ${short(release)} as ${tag}.`);
		}
	}
	const local = localTag(tag);
	const strays = holders.filter((remote) => refsAt(remote).tags.get(tag) !== local);
	if (strays.length || git('rev-parse', `${tag}^{commit}`) !== release) {
		const where = strays.length ? strays[0].name : 'this checkout';
		refuse('tag', `${tag} in ${where} is not the tag of ${short(release)}. No tag is moved.`);
	}
	for (const remote of remotes.filter((each) => !holders.includes(each))) {
		git('push', '--quiet', remote.url, `refs/tags/${tag}`);
		console.log(`Pushed ${tag} to ${remote.name}.`);
	}
}

/** The branch that keeps `development` as it was. A run that stopped may have made it. */
function pushBackup(remotes, tag, tip) {
	const prefix = `backup/${DEVELOPMENT}-pre-${tag}-`;
	const isBackup = ([name, commit]) => name.startsWith(prefix) && commit === tip;
	const found = remotes.map((remote) => [...refsAt(remote).heads].find(isBackup)?.[0]);
	const day = new Date().toLocaleDateString('sv').replaceAll('-', '');
	const backup = found.find(Boolean) ?? prefix + day;
	remotes.forEach((remote, index) => {
		if (found[index]) return;
		git('push', '--quiet', remote.url, `${tip}:refs/heads/${backup}`);
		console.log(`Kept ${DEVELOPMENT} as ${backup} on ${remote.name}.`);
	});
	return backup;
}

/** Whether `development` still has to move. Commits that no backup holds stop the release. */
function mustMove(commit, release, tip, where) {
	if (contains(commit, release)) return false;
	if (!contains(tip, commit)) {
		refuse(
			DEVELOPMENT,
			`${where} it holds commits that are not in this release. To keep them, run \`git merge --strategy ours origin/${MAIN}\` on ${DEVELOPMENT}, push it, and run this again.`
		);
	}
	return true;
}

function realign(remotes, release, tip) {
	for (const remote of remotes) {
		const commit = refsAt(remote).heads.get(DEVELOPMENT);
		bring(remote, DEVELOPMENT, commit);
		if (!mustMove(commit, release, tip, `on ${remote.name}`)) continue;
		// The lease: it moves only if it is still where it was just seen.
		const lease = `--force-with-lease=refs/heads/${DEVELOPMENT}:${commit}`;
		git('push', '--quiet', lease, remote.url, `${release}:refs/heads/${DEVELOPMENT}`);
		console.log(`Put ${DEVELOPMENT} level with ${MAIN} on ${remote.name}.`);
	}
	if (mustMove(git('rev-parse', 'HEAD'), release, tip, 'here')) {
		git('reset', '--quiet', '--keep', release);
	}
}

/** Read every remote once more, and say what it holds. */
function verify(remotes, { release, tag, tip, backup }) {
	for (const remote of remotes) {
		const { heads, tags } = refsAt(remote);
		for (const branch of [MAIN, DEVELOPMENT]) {
			const commit = heads.get(branch);
			if (commit) bring(remote, branch, commit);
			if (!commit || !contains(commit, release)) {
				refuse('remotes', `${branch} on ${remote.name} does not hold the release. Run this again.`);
			}
		}
		if (tags.get(tag) !== localTag(tag) || heads.get(backup) !== tip) {
			refuse('remotes', `${remote.name} lacks ${tag} or ${backup}. Run this again.`);
		}
		const [main, development] = [MAIN, DEVELOPMENT].map((branch) => short(heads.get(branch)));
		console.log(
			`${remote.name}: ${MAIN} ${main}, ${DEVELOPMENT} ${development}, ${tag}, ${backup}`
		);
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
	const tag = `v${version}`;
	requireCleanDevelopment(refuse);
	const hook = hookProgram();
	const remotes = addresses();
	const highest = highestTag(refsAt(remotes[0]));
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
	const tip = pull.headRefOid;
	if (!merged) requireReady(version, tag, remotes, pull);
	const release = merged ? merged.mergeCommit.oid : await merge(version, pull);

	git('fetch', '--quiet', 'origin');
	requireSquash(release, tip);
	pushMain(remotes, release);
	pushTag(remotes, tag, release);
	const backup = pushBackup(remotes, tag, tip);
	realign(remotes, release, tip);
	verify(remotes, { release, tag, tip, backup });
	for (const remote of git('remote').split('\n')) git('fetch', '--quiet', remote);

	runHook(hook, version);
	console.log(`\n${tag} is released.`);
});
