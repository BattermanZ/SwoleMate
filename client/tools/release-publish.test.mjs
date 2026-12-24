import assert from 'node:assert/strict';
import test from 'node:test';
import {
	TAG,
	assertRefused,
	assertReleased,
	buildPrepared,
	prepared,
	refs
} from './release-stand-in.mjs';

buildPrepared();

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

/** A pull request merged on GitHub, which this checkout has not seen. */
function landElsewhere(project, bare, file) {
	const parent = project.at(bare, 'rev-parse', 'development');
	project.git('fetch', '--quiet', bare, 'development');
	project.git('switch', '--quiet', '--detach', parent);
	project.write(file, 'late\n');
	project.git('add', '.');
	project.git('commit', '--quiet', '-m', `change ${file}`);
	project.git('push', '--quiet', bare, 'HEAD:refs/heads/development');
	const commit = project.git('rev-parse', 'HEAD');
	project.git('switch', '--quiet', 'development');
	return commit;
}

test('work that lands between the merge and the realignment stays on development', (t) => {
	const project = prepared(t);
	project.refuse(project.first, `refs/tags/${TAG}`);
	project.publish();
	project.refuse(project.first, null);
	const late = landElsewhere(project, project.first, 'late.txt');

	const { code, stderr } = project.publish();

	assert.equal(code, 0, stderr);
	const release = project.at(project.first, 'rev-parse', 'main');
	for (const bare of project.remotes) {
		const parents = project.at(bare, 'rev-parse', 'development^@').split('\n');
		assert.deepEqual(parents, [late, release]);
		// The release, and the late file: nothing undone, nothing else in it.
		assert.equal(project.at(bare, 'diff', '--name-only', 'main', 'development'), 'late.txt');
	}
	assert.equal(project.read('late.txt'), 'late\n');
	assert.equal(
		project.git('rev-parse', 'HEAD'),
		project.at(project.first, 'rev-parse', 'development')
	);
});

test('a checkout left on an older development follows, and one with work of its own is refused', (t) => {
	const project = prepared(t);
	project.publish();
	const done = refs(project);
	project.git('reset', '--quiet', '--hard', project.tip);

	assert.equal(project.publish().code, 0);
	assertReleased(project);

	project.git('reset', '--quiet', '--hard', project.tip);
	project.git('commit', '--quiet', '--allow-empty', '-m', 'mine alone');
	const mine = project.git('rev-parse', 'HEAD');
	assertRefused(project.publish(), /\(development\).*no remote has/);
	assert.equal(project.git('rev-parse', 'HEAD'), mine);
	assert.deepEqual(refs(project), done);
});

test('takes the tag another checkout pushed, but not one without a message', (t) => {
	const project = prepared(t);
	project.refuse(project.first, `refs/tags/${TAG}`);
	project.publish();
	project.refuse(project.first, null);
	const release = project.at(project.first, 'rev-parse', 'main');
	// Both checkouts tagged the release; the other one's tag got out first.
	project.git('tag', '--delete', TAG);
	project.git('tag', '--annotate', TAG, release, '-m', 'the other checkout');
	const theirs = project.git('rev-parse', TAG);
	project.git('push', '--quiet', 'second', TAG);
	project.git('tag', '--force', '--annotate', TAG, release, '-m', 'this checkout');

	assert.equal(project.publish().code, 0);
	for (const bare of project.remotes) assert.equal(project.at(bare, 'rev-parse', TAG), theirs);

	// A wrong one on a remote is not taken over the right one here.
	project.at(project.second, 'tag', '--force', '--annotate', TAG, project.tip, '-m', 'wrong');
	assertRefused(project.publish(), /\(tag\).*on origin, second address/);
	assert.equal(project.git('rev-parse', TAG), theirs);

	for (const bare of project.remotes) project.at(bare, 'tag', '--delete', TAG);
	project.git('tag', '--force', TAG, release);
	assertRefused(project.publish(), /\(tag\)/);
	assert.equal(project.at(project.first, 'tag', '--list', TAG), '');
});

test('pushes no other tag that is lying in the checkout', (t) => {
	const project = prepared(t);
	project.git('tag', '--annotate', 'mine', '-m', 'not for others');
	project.git('config', 'push.followTags', 'true');
	assert.equal(project.publish().code, 0);
	for (const bare of project.remotes) assert.equal(project.at(bare, 'tag', '--list', 'mine'), '');
});
