import assert from 'node:assert/strict';
import test from 'node:test';
import { TAG, assertRefused, buildPrepared, prepared, refs } from './release-stand-in.mjs';

buildPrepared();

test('a hook that cannot run is refused before anything is merged', (t) => {
	const project = prepared(t);
	const before = refs(project);
	assertRefused(
		project.publish({ SWOLEMATE_RELEASE_HOOK: `${project.hook}-missing` }),
		/\(release hook\).*not a program/
	);
	assert.deepEqual(refs(project), before);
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
	assertRefused(project.publish(), /\(development\).*on origin, second address/);
	project.at(project.second, 'update-ref', 'refs/heads/development', project.tip);

	// On one remote is enough: a push after the merge would be refused there.
	for (const bare of project.remotes) {
		project.landElsewhere(bare, 'main', 'only-on-main.txt');
		const before = refs(project);
		assertRefused(project.publish(), /\(main\)/);
		assert.deepEqual(refs(project), before);
		project.at(bare, 'update-ref', 'refs/heads/main', project.oldMain);
	}
});

test('refuses a second main that the first lacks, even when development has it', (t) => {
	const project = prepared(t);
	project.landElsewhere(project.second, 'main', 'only-there.txt');
	project.git('pull', '--quiet', '--no-rebase', '--no-edit', 'second', 'main');
	project.git('push', '--quiet', 'origin', 'development');
	assert.equal(project.release('prepare').code, 0);
	const before = refs(project);

	assertRefused(project.publish(), /\(main\).*on origin, second address/);
	assert.deepEqual(refs(project), before);
});

test('never moves a tag that is there already', (t) => {
	const project = prepared(t);
	project.git('tag', '--annotate', TAG, project.oldMain, '-m', 'elsewhere');
	project.git('push', '--quiet', 'second', TAG);
	const before = refs(project);
	assertRefused(project.publish(), /\(tag\).*in this checkout already/);
	project.git('tag', '--delete', TAG);
	assertRefused(project.publish(), /\(tag\).*on origin, second address already/);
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
