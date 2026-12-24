import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProject, standInProject } from './release-stand-in.mjs';

const TAG = 'v1.1.0';
const BACKUP = /^backup\/development-pre-v1\.1\.0-\d{8}$/;

buildProject((project) => {
	const { code, stderr } = project.release('prepare');
	assert.equal(code, 0, stderr);
});

/** A project whose release is prepared: the pull request is open. */
function prepared(t) {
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

const branches = (project, bare) =>
	project.at(bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n');

const refs = (project) => project.remotes.map((bare) => project.at(bare, 'for-each-ref'));

/** Every remote holds the whole release, and nothing was lost on the way. */
function assertReleased(project) {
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

function assertRefused({ code, stderr }, reason) {
	assert.equal(code, 1, stderr);
	assert.match(stderr, /^error: release-publish refused \(/m);
	assert.match(stderr, reason);
}

test('merges as one commit, tags, backs up and realigns every remote, then runs the hook', (t) => {
	const project = prepared(t);

	const { code, stdout, stderr } = project.publish();

	assert.equal(code, 0, stderr);
	assert.match(stdout.split('\n')[0], /only on the owner's word/);
	const release = assertReleased(project);
	const message = project.git('log', '-1', '--format=%B', release);
	assert.match(message, /^chore\(release\): v1\.1\.0 \(#1\)\n\n- A new thing\.\n- An old thing/);
	assert.deepEqual(project.hooks(), ['hook 1.1.0']);
});

test('run again after it is done, it changes nothing and leaves the hook alone', (t) => {
	const project = prepared(t);
	project.publish();
	const done = refs(project);

	const { code, stderr } = project.publish();

	assert.equal(code, 0, stderr);
	assert.deepEqual(refs(project), done);
	assert.deepEqual(project.hooks(), ['hook 1.1.0']);
});

test('without a hook the release is complete, and says that nothing was built', (t) => {
	const project = prepared(t);
	const { code, stdout, stderr } = project.publish({ SWOLEMATE_RELEASE_HOOK: '' });
	assert.equal(code, 0, stderr);
	assertReleased(project);
	assert.match(stdout, /SWOLEMATE_RELEASE_HOOK is not set/);
	assert.deepEqual(project.hooks(), []);
});

test('a failing hook fails the release, and running it again runs only the hook', (t) => {
	const project = prepared(t);

	assertRefused(project.publish({ STAND_IN_HOOK_EXIT: '4' }), /\(release hook\).*exit code 4/);
	assertReleased(project);
	const done = refs(project);

	assert.equal(project.publish().code, 0);
	assert.deepEqual(refs(project), done);
	assert.deepEqual(project.hooks(), ['hook 1.1.0', 'hook 1.1.0']);
});

test('a hook that cannot run is refused before anything is merged', (t) => {
	const project = prepared(t);
	const before = refs(project);
	assertRefused(
		project.publish({ SWOLEMATE_RELEASE_HOOK: `${project.hook}-missing` }),
		/\(release hook\).*not a program/
	);
	assert.deepEqual(refs(project), before);
});

// Each stops the run at one push, by a remote that refuses it, and leaves
// what came before done.
for (const [stop, bare, ref] of [
	['main on the second remote', 'second', 'refs/heads/main'],
	['the tag on the first remote', 'first', `refs/tags/${TAG}`],
	['the tag on the second remote', 'second', `refs/tags/${TAG}`],
	['the backup on the second remote', 'second', 'refs/heads/backup/*'],
	['development on the first remote', 'first', 'refs/heads/development'],
	['development on the second remote', 'second', 'refs/heads/development']
]) {
	test(`a run stopped at ${stop} is finished by running it again`, (t) => {
		const project = prepared(t);
		project.refuse(project[bare], ref);
		const stopped = project.publish();
		assert.equal(stopped.code, 1);
		assert.match(stopped.stderr, /stopped here on purpose/);
		assert.deepEqual(project.hooks(), []);
		project.refuse(project[bare], null);

		const { code, stderr } = project.publish();

		assert.equal(code, 0, stderr);
		assertReleased(project);
		assert.deepEqual(project.hooks(), ['hook 1.1.0']);
	});
}

test('work that lands on development after the release stays there when it is run again', (t) => {
	const project = prepared(t);
	project.publish({ STAND_IN_HOOK_EXIT: '4' });
	const later = project.land('later.txt', 'later\n');

	const { code, stderr } = project.publish();

	assert.equal(code, 0, stderr);
	for (const bare of project.remotes) {
		assert.equal(project.at(bare, 'rev-parse', 'development'), later);
	}
	assert.equal(project.git('rev-parse', 'HEAD'), later);
});

test('work that lands between the merge and the realignment is refused, not lost', (t) => {
	const project = prepared(t);
	project.refuse(project.first, `refs/tags/${TAG}`);
	project.publish();
	project.refuse(project.first, null);
	const late = project.land('late.txt', 'late\n');

	assertRefused(project.publish(), /\(development\).*not in this release/);
	assert.equal(project.at(project.first, 'rev-parse', 'development'), late);
	assert.deepEqual(project.hooks(), []);

	// The way out that the message names.
	project.git('fetch', '--quiet', 'origin');
	project.git('merge', '--quiet', '--strategy', 'ours', '--no-edit', 'origin/main');
	project.git('push', '--quiet', 'origin', 'development');
	assert.equal(project.publish().code, 0);
	assert.equal(project.read('late.txt'), 'late\n');
});

test('refuses a tip that release-prepare did not check, and a pull request that is not there', (t) => {
	const project = prepared(t);
	project.land('fix.txt', 'a fix\n');
	const before = refs(project);
	assertRefused(project.publish(), /\(checks\).*just release-prepare 1\.1\.0/);

	project.setPulls([]);
	assertRefused(project.publish(), /\(release pull request\).*just release-prepare 1\.1\.0/);
	assert.deepEqual(refs(project), before);
});

test('refuses when the remotes do not hold the same development, or main holds something else', (t) => {
	const project = prepared(t);
	project.at(project.second, 'update-ref', 'refs/heads/development', project.oldMain);
	assertRefused(project.publish(), /\(development\).*second|\(development\).*push address 2/);
	project.at(project.second, 'update-ref', 'refs/heads/development', project.tip);

	project.git('switch', '--quiet', '--detach', project.oldMain);
	project.git('commit', '--quiet', '--allow-empty', '-m', 'only on main');
	project.git('push', '--quiet', 'origin', 'HEAD:main');
	project.git('switch', '--quiet', 'development');
	const before = refs(project);
	assertRefused(project.publish(), /\(main\)/);
	assert.deepEqual(refs(project), before);
});

test('never moves a tag that is there already', (t) => {
	const project = prepared(t);
	project.git('tag', '--annotate', TAG, project.oldMain, '-m', 'elsewhere');
	project.git('push', '--quiet', 'second', TAG);
	const before = refs(project);
	assertRefused(project.publish(), /\(tag\)/);
	assert.deepEqual(refs(project), before);
});

test('stops after a merge that holds something else than was checked', (t) => {
	const project = prepared(t);
	assertRefused(project.publish({ STAND_IN_OTHER_CONTENT: '1' }), /\(merge commit\)/);
	for (const bare of project.remotes) {
		assert.equal(project.at(bare, 'rev-parse', 'development'), project.tip);
		assert.equal(project.at(bare, 'tag', '--list'), 'v1.0.0');
	}
});

test('refuses a version when a higher one is out', (t) => {
	const project = prepared(t);
	project.publish();
	project.git('tag', '--annotate', 'v1.2.0', '-m', 'v1.2.0');
	project.git('push', '--quiet', 'origin', 'v1.2.0');
	assertRefused(project.publish(), /\(version\).*1\.2\.0/);
	assert.deepEqual(project.hooks(), ['hook 1.1.0']);
});

test('refuses with changes in the tree, or off development', (t) => {
	const project = prepared(t);
	project.write('mine.txt', 'mine\n');
	assertRefused(project.publish(), /\(clean tree\)/);
	project.git('switch', '--quiet', '--create', 'a-ticket');
	project.git('add', '.');
	project.git('commit', '--quiet', '-m', 'mine');
	assertRefused(project.publish(), /\(branch\)/);
});
