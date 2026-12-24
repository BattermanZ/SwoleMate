import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProject, standInProject } from './release-stand-in.mjs';

const BUMP = 'chore(release): bump client and server to 1.1.0';

buildProject();

function today() {
	const now = new Date();
	const two = (number) => String(number).padStart(2, '0');
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** Refused for the reason given, with nothing changed here, on the remotes or on GitHub. */
function assertRefused(project, before, { code, stderr }, reason) {
	assert.equal(code, 1, stderr);
	assert.match(stderr, /^error: release-prepare refused \(/);
	assert.match(stderr, reason);
	assert.deepEqual(everything(project), before);
}

function everything(project) {
	return {
		here: project.git('for-each-ref'),
		head: project.git('rev-parse', 'HEAD'),
		first: project.at(project.first, 'for-each-ref'),
		second: project.at(project.second, 'for-each-ref'),
		pulls: project.pulls()
	};
}

test('sets the four versions and the date, checks that commit, pushes it everywhere and opens the pull request', (t) => {
	const project = standInProject(t);
	const before = project.git('rev-parse', 'HEAD');

	const { code, stdout, stderr } = project.release('prepare');

	assert.equal(code, 0, stderr);
	assert.equal(project.git('rev-list', '--count', `${before}..HEAD`), '1');
	const diff = project.git('diff', '--unified=0', before, 'HEAD').split('\n');
	assert.deepEqual(
		diff.filter((line) => /^\+[^+]/.test(line)).map((line) => line.slice(1).trim()),
		// In the order of the files' names; the client's lock file says it twice.
		[
			'"version": "1.1.0",',
			'"version": "1.1.0"',
			'"version": "1.1.0"',
			`date: '${today()}',`,
			'version = "1.1.0"',
			'version = "1.1.0"'
		]
	);
	assert.equal(diff.filter((line) => /^-[^-]/.test(line)).length, 6);
	assert.deepEqual(project.log(), [`just check ${BUMP}`, `just test ${BUMP}`]);

	const tip = project.git('rev-parse', 'HEAD');
	for (const bare of [project.first, project.second]) {
		assert.equal(project.at(bare, 'rev-parse', 'development'), tip);
		assert.equal(project.at(bare, 'tag', '--list'), 'v1.0.0');
	}
	const [pull, ...others] = project.pulls();
	assert.deepEqual(others, []);
	assert.deepEqual([pull.title, pull.head, pull.base], ['Release v1.1.0', 'development', 'main']);
	assert.match(pull.body, /- A new thing\.\n- An old thing that didn't work\./);
	assert.match(stdout, /https:\/\/github\.test\/pull\/1/);
	assert.match(stdout, /only on the owner's word/);
});

test('run again after it is done, it repeats nothing', (t) => {
	const project = standInProject(t);
	project.release('prepare');
	const done = everything(project);

	const { code, stdout, stderr } = project.release('prepare');

	assert.equal(code, 0, stderr);
	assert.deepEqual(everything(project), done);
	assert.equal(project.log().length, 2);
	assert.match(stdout, /https:\/\/github\.test\/pull\/1/);
});

test('refuses a tree with changes', (t) => {
	const project = standInProject(t);
	const before = everything(project);
	project.write('left-over.txt', 'mine\n');
	assertRefused(project, before, project.release('prepare'), /\(clean tree\).*\n.*left-over\.txt/);
});

test('refuses off development', (t) => {
	const project = standInProject(t);
	project.git('switch', '--quiet', '--create', 'a-ticket');
	const before = everything(project);
	assertRefused(project, before, project.release('prepare'), /\(branch\).*on a-ticket, not on dev/);
});

test('refuses a development that is not level with origin', (t) => {
	const project = standInProject(t);
	project.write('mine.txt', 'mine\n');
	project.git('add', '.');
	project.git('commit', '--quiet', '-m', 'not pushed');
	const before = everything(project);
	assertRefused(project, before, project.release('prepare'), /\(development\).*level first/);
});

for (const recipe of ['check', 'test']) {
	test(`a failing \`just ${recipe}\` takes the version back and pushes nothing`, (t) => {
		const project = standInProject(t);
		const before = everything(project);

		const failed = project.release('prepare', undefined, { STAND_IN_FAILING_RECIPE: recipe });

		assertRefused(project, before, failed, new RegExp(`\\(just ${recipe}\\).*exit code 7`));
		assert.equal(project.git('status', '--porcelain'), '');
		assert.match(project.read('server/Cargo.toml'), /version = "1\.0\.0"/);
		assert.equal(project.release('prepare').code, 0);
	});
}

test('refuses when the checkout changed while the checks ran', (t) => {
	const project = standInProject(t);
	const result = project.release('prepare', undefined, { STAND_IN_TOUCH: 'README.md' });
	assert.equal(result.code, 1);
	assert.match(result.stderr, /changed while it ran[^]*README\.md/);
	assert.deepEqual(project.pulls(), []);
});

test(`refuses a version without its "What's new" entry, or with an empty one`, (t) => {
	const project = standInProject(t);
	let before = everything(project);
	assertRefused(project, before, project.release('prepare', ['1.2.0']), /no entry for 1\.2\.0/);

	const file = 'client/src/lib/changelog.ts';
	const empty = project.read(file).replace(/features: \['A new.*\n.*fixes: .*/, "fixes: [' ']");
	project.land(file, empty);
	before = everything(project);
	assertRefused(project, before, project.release('prepare'), /entry for 1\.1\.0 .* no line yet/);
});

test('refuses a version that is not above the current one, or is not a version', (t) => {
	const project = standInProject(t);
	const before = everything(project);
	for (const version of ['1.0.0', '0.9.0']) {
		assertRefused(
			project,
			before,
			project.release('prepare', [version]),
			/not above 1\.0\.0, the last/
		);
	}
	for (const args of [['v1.1.0'], ['1.1'], [], ['1.1.0', '1.2.0']]) {
		assertRefused(project, before, project.release('prepare', args), /three plain numbers/);
	}

	const manifest = project.read('server/Cargo.toml').replace('"1.0.0"', '"1.5.0"');
	project.land('server/Cargo.toml', manifest);
	const higher = everything(project);
	assertRefused(project, higher, project.release('prepare'), /not above 1\.5\.0, the version dev/);
});

test('refuses while another release is open, or once this one has merged', (t) => {
	const project = standInProject(t);
	const pull = { number: 1, url: 'https://github.test/pull/1', head: 'development', base: 'main' };
	project.setPulls([{ ...pull, state: 'open', title: 'Release v1.0.5' }]);
	let before = everything(project);
	assertRefused(project, before, project.release('prepare'), /"Release v1\.0\.5", is open/);

	project.setPulls([{ ...pull, state: 'merged', title: 'Release v1.1.0' }]);
	before = everything(project);
	assertRefused(
		project,
		before,
		project.release('prepare'),
		/just release-publish 1\.1\.0.* finishes/
	);
});

test("a fork's pull request is not taken for the release", (t) => {
	const project = standInProject(t);
	const fork = { number: 1, url: 'https://github.test/pull/1', isCrossRepository: true };
	project.setPulls([
		{ ...fork, state: 'open', head: 'development', base: 'main', title: 'Release v1.1.0' }
	]);
	const { code, stdout, stderr } = project.release('prepare');
	assert.equal(code, 0, stderr);
	assert.match(stdout, /https:\/\/github\.test\/pull\/2/);
});

test('a version that cannot be committed leaves the tree as it was', (t) => {
	const project = standInProject(t);
	const before = everything(project);
	project.git('config', 'commit.gpgsign', 'true');
	project.git('config', 'gpg.program', 'false');

	assert.equal(project.release('prepare').code, 1);

	assert.equal(project.git('status', '--porcelain'), '');
	assert.deepEqual(everything(project), before);
});

test('a run that stopped before the pull request opens it when run again, without checking twice', (t) => {
	const project = standInProject(t);
	const stopped = project.release('prepare', undefined, { STAND_IN_FAIL: 'pr create' });
	assert.equal(stopped.code, 1);
	const tip = project.git('rev-parse', 'HEAD');

	assert.equal(project.release('prepare').code, 0);

	assert.equal(project.git('rev-parse', 'HEAD'), tip);
	assert.equal(project.log().length, 2);
	assert.equal(project.pulls().length, 1);
});

test('a run cut off during its checks starts over on what development holds by then', (t) => {
	const project = standInProject(t);
	// What such a run leaves: its commit, unpushed.
	project.write('server/Cargo.toml', '[package]\nversion = "1.1.0"\n');
	project.git('commit', '--quiet', '--all', '-m', BUMP);
	const left = project.git('rev-parse', 'HEAD');
	project.git('switch', '--quiet', '--detach', 'origin/development');
	project.write('fix.txt', 'a fix\n');
	project.git('add', '.');
	project.git('commit', '--quiet', '-m', 'a fix');
	project.git('push', '--quiet', 'origin', 'HEAD:development');
	project.git('switch', '--quiet', 'development');

	// It is gone, and what is left to do is an ordinary pull.
	assert.match(project.release('prepare').stderr, /level first/);
	project.git('pull', '--quiet', '--ff-only', 'origin', 'development');
	const { code, stderr } = project.release('prepare');

	assert.equal(code, 0, stderr);
	assert.equal(project.read('fix.txt'), 'a fix\n');
	assert.throws(() => project.git('merge-base', '--is-ancestor', left, 'HEAD'));
	assert.match(project.read('server/Cargo.toml'), /name = "swolemate-server"/);
});

test('a fix that lands after the preparation is checked before it can be released', (t) => {
	const project = standInProject(t);
	project.release('prepare');
	const fix = project.land('fix.txt', 'a fix\n');

	assert.equal(project.release('prepare').code, 0);

	assert.deepEqual(project.log().slice(2), [
		'just check change fix.txt',
		'just test change fix.txt'
	]);
	assert.equal(project.git('rev-parse', 'HEAD'), fix);
	assert.equal(project.pulls().length, 1);
});
