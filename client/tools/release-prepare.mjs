// `just release-prepare <version>`: sets the version, dates the "What's new"
// entry, runs the checks and the tests on that commit, pushes `development`
// and opens the release pull request into `main`. It merges nothing.
//
// The commit that sets the version is made before the checks run, so they
// judge what will be released. When they fail it is taken back, and nothing
// has left the machine: the fix lands on `development` like any other.

import fs from 'node:fs';
import path from 'node:path';
import { ROOT, run } from './common.mjs';
import {
	VERSION_FILES,
	WHATS_NEW,
	compareVersions,
	dateEntry,
	entryLines,
	entryList,
	highestVersion,
	readEntry,
	readVersions,
	setVersions,
	tagOf,
	today
} from './release-common.mjs';
import {
	BUMP_SUBJECT,
	DEVELOPMENT,
	MAIN,
	gh,
	git,
	highestTag,
	note,
	refusal,
	releasePull,
	pullsIntoMain,
	push,
	readRemotes,
	releaseTitle,
	requireCleanDevelopment,
	runLoud,
	short,
	versionArgument
} from './release-git.mjs';

const refuse = refusal('release-prepare');
const REMOTE_TIP = `origin/${DEVELOPMENT}`;

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** A run that stopped during its checks leaves its commit here, unpushed. */
function takeBackUnpushedBump() {
	const ahead = git('log', '--format=%s', `${REMOTE_TIP}..HEAD`);
	if (ahead.startsWith(BUMP_SUBJECT) && !ahead.includes('\n')) takeBack();
}

const takeBack = () => git('reset', '--quiet', '--keep', 'HEAD~1');

function requireLevelWithRemote() {
	const [here, there] = git('rev-parse', 'HEAD', REMOTE_TIP).split('\n');
	if (here !== there) {
		refuse(
			DEVELOPMENT,
			`it is at ${short(here)} here and at ${short(there)} on origin. Bring the two level first.`
		);
	}
}

function requireHigherVersion(version, files, remotes) {
	const released = highestTag(remotes[0]);
	if (released && compareVersions(version, released) <= 0) {
		refuse('version', `${version} is not above ${released}, the last release.`);
	}
	const current = highestVersion(Object.values(readVersions(files)).filter(Boolean));
	if (current && compareVersions(version, current) < 0) {
		refuse('version', `${version} is not above ${current}, the version ${DEVELOPMENT} has now.`);
	}
}

function requireNoOtherRelease(version) {
	const merged = releasePull('merged', version);
	if (merged) {
		refuse(
			'release pull request',
			`${merged.url} has merged already. \`just release-publish ${version}\` finishes that release.`
		);
	}
	const other = pullsIntoMain('open').find((pull) => pull.title !== releaseTitle(version));
	if (other) {
		refuse(
			'release pull request',
			`${other.url}, "${other.title}", is open from ${DEVELOPMENT} into ${MAIN}. Finish or close it first.`
		);
	}
}

/** Set the version and the date, in one commit. Nothing to change makes none. */
async function bump(version, files) {
	const changed = {
		...setVersions(files, version),
		[WHATS_NEW]: await dateEntry(read(WHATS_NEW), version, today())
	};
	for (const [file, text] of Object.entries(changed)) fs.writeFileSync(path.join(ROOT, file), text);
	if (!git('status', '--porcelain')) return false;
	const why = `- set the version in the server's and the client's manifest and lock file\n- date the "What's new" entry`;
	try {
		git('commit', '--quiet', '--all', '-m', `${BUMP_SUBJECT}${version}`, '-m', why);
	} catch (error) {
		git('restore', '--staged', '--worktree', ...Object.keys(changed));
		throw error;
	}
	return true;
}

/** The checks and the tests, on the commit that will be released. */
function check(version, bumped) {
	const commit = git('rev-parse', 'HEAD');
	for (const recipe of ['check', 'test']) {
		console.log(`\nRunning \`just ${recipe}\`, which takes some minutes.\n`);
		const status = runLoud('just', [recipe]);
		const changes = git('status', '--porcelain');
		if (changes || git('rev-parse', 'HEAD') !== commit) {
			refuse(
				`just ${recipe}`,
				`it ended with exit code ${status}, but the checkout changed while it ran, so that proves nothing. Nothing was pushed. Put the checkout back as it was and run this again.\n${changes}`
			);
		}
		if (status !== 0) {
			if (bumped) takeBack();
			refuse(
				`just ${recipe}`,
				`it ended with exit code ${status}. Nothing was pushed, and no version changed. Fix it on ${DEVELOPMENT} and run this again.`
			);
		}
	}
	note(version, `checked-${commit}`).write();
}

function openPull(version, entry) {
	const open = releasePull('open', version);
	if (open) return open.url;
	const body = [
		`Releases ${tagOf(version)}: \`${DEVELOPMENT}\` into \`${MAIN}\`, as one commit.`,
		`## What's new\n\n${entryList(entry)}`,
		`\`just check\` and \`just test\` passed on this commit. Nothing else merges into \`${DEVELOPMENT}\` until the release is out. \`just release-publish ${version}\` merges this pull request, on the owner's word.`
	];
	const branches = ['--base', MAIN, '--head', DEVELOPMENT];
	return gh(
		'pr',
		'create',
		...branches,
		'--title',
		releaseTitle(version),
		'--body',
		body.join('\n\n')
	);
}

await run(async (args) => {
	const version = versionArgument(args, refuse);
	requireCleanDevelopment(refuse);
	git('fetch', '--quiet', 'origin');
	takeBackUnpushedBump();
	requireLevelWithRemote();

	const files = Object.fromEntries(VERSION_FILES.map((file) => [file, read(file)]));
	const remotes = readRemotes();
	requireHigherVersion(version, files, remotes);
	const entry = await readEntry(read(WHATS_NEW), version);
	if (!entry) refuse(`"What's new"`, `${WHATS_NEW} has no entry for ${version}.`);
	if (!entryLines(entry).length) {
		refuse(`"What's new"`, `the entry for ${version} in ${WHATS_NEW} has no line yet.`);
	}
	requireNoOtherRelease(version);

	if (note(version, `checked-${git('rev-parse', 'HEAD')}`).exists()) {
		console.log('This commit has passed the checks and the tests already.');
	} else {
		check(version, await bump(version, files));
	}

	for (const remote of remotes) {
		push(remote, `HEAD:refs/heads/${DEVELOPMENT}`);
		console.log(`Pushed ${DEVELOPMENT} to ${remote.name}.`);
	}
	git('fetch', '--quiet', 'origin');
	console.log(`The release pull request: ${openPull(version, entry)}`);
	console.log(`\nNext, and only on the owner's word: \`just release-publish ${version}\`.`);
});
