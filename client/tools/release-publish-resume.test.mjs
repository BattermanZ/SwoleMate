import assert from 'node:assert/strict';
import test from 'node:test';
import { TAG, assertReleased, buildPrepared, prepared } from './release-stand-in.mjs';

buildPrepared();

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
