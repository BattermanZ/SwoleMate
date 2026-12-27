import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test, { describe } from 'node:test';
import { chromium, webkit } from 'playwright';
import { ROOT } from './common.mjs';
import { missing, runTool, standInCopy, temporaryFolder } from './stand-in.mjs';

const SIZES = ['390x844', '768x1024', '1280x900', '1920x1080'];

const PAGES = {
	'/fine': '<p>Fine</p>',
	// The app's own page, with what every one of its pages does.
	'/app': `
		<p>Behind the dialog</p>
		<div role="dialog" aria-label="What's New"><button onclick="this.parentNode.remove()">Got it</button></div>
		<script src="https://analytics.battercloud.cc/script.js"></script>
		<script>
			navigator.serviceWorker.register('/worker.js')
				.then((registration) => registration.scope)
				.catch(() => console.error('[now] ERROR - pwa - sw registration failed | {}'));
		</script>`,
	// The app once its worker is in control. It says so in the end, through the
	// one thing the tool repeats: an error, logged when the analytics script has
	// been refused and an answer that takes its time has come after it. Until the
	// worker is in control it counts, so that the tool does not see it stand still.
	'/controlled': `
		<p id="wait"></p>
		<script>
			const wait = document.getElementById('wait');
			const counting = setInterval(() => (wait.textContent = performance.now()), 50);
			const analytics = document.createElement('script');
			analytics.src = 'https://analytics.battercloud.cc/script.js';
			analytics.onerror = () => fetch('/api/slow').then(() => console.error('the slow answer came'));
			const ask = () => {
				if (!navigator.serviceWorker.controller) return;
				clearInterval(counting);
				document.head.append(analytics);
			};
			navigator.serviceWorker.addEventListener('controllerchange', ask);
			navigator.serviceWorker.register('/claims.js').then(ask);
		</script>`,
	'/logs': `<script>console.error('the set was not saved')</script>`,
	'/throws': `<script>null.reps</script>`,
	'/wide': '<div style="width: 1000px">Wide</div>',
	'/moves': `<p id="n"></p><script>history.replaceState(null, '', '/login')</script>`,
	// What SvelteKit shows at an address the app does not have.
	'/missing': '<h1>404</h1> <p>Not Found</p>',
	'/numbered': '<h1>404</h1> <p>An exercise with a number for a name</p>',
	'/elsewhere': '<img src="https://example.com/picture.png" alt="">'
};

const skip = await missing(chromium, 'Google Chrome', { channel: 'chrome' });
const skipWebkit = await missing(webkit, "Playwright's WebKit");

/** A server with the pages above, which accepts any session. */
async function standInApp(t) {
	const server = http.createServer((request, response) => {
		if (request.url === '/api/auth/me') return response.end('{}');
		if (request.url === '/favicon.ico') return response.writeHead(204).end();
		if (request.url === '/worker.js') {
			return response.writeHead(200, { 'content-type': 'text/javascript' }).end();
		}
		if (request.url === '/api/slow') return setTimeout(() => response.end('{}'), 3000);
		if (request.url === '/claims.js') {
			response.writeHead(200, { 'content-type': 'text/javascript' });
			return response.end(`
				addEventListener('activate', (event) => event.waitUntil(clients.claim()));
				addEventListener('fetch', () => {});
			`);
		}
		const page = PAGES[request.url];
		response.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
		response.end(`<!doctype html><meta name="viewport" content="width=device-width">${page}`);
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(() => server.close());
	return `http://localhost:${server.address().port}`;
}

async function screens(t, ...args) {
	const env = {
		SWOLEMATE_COPY_DIR: standInCopy(t).folder,
		SWOLEMATE_APP_URL: await standInApp(t)
	};
	const out = path.join(temporaryFolder(t), 'out');
	return { out, ...(await runTool('screens.mjs', [out, ...args], env)) };
}

// Two at a time: each spends most of its time waiting for pages to stand still.
// The longest one comes first, so that the others fill the time beside it.
describe('photographs in a real browser', { concurrency: 2 }, () => {
	test(
		'with the worker in control it waits for every answer, and the analytics script is no fault',
		{ skip: skipWebkit },
		async (t) => {
			const pages = ['/controlled', '/elsewhere'];
			const { code, stderr } = await screens(t, ...pages, '--webkit', '--worker');

			assert.equal(code, 1);
			for (const size of SIZES) {
				assert.ok(
					stderr.includes(`/controlled at ${size}: console error: the slow answer`),
					stderr
				);
				assert.match(stderr, new RegExp(`/elsewhere at ${size}: console error: .*example\\.com`));
			}
			assert.match(stderr, /^error: 8 fault\(s\)/, 'nothing else is a fault');
		}
	);

	test(
		'each path is photographed at the four sizes, the same on every run',
		{ skip },
		async (t) => {
			const { out, code, stderr } = await screens(t, '/fine', '/app');

			assert.equal(stderr, '');
			assert.equal(code, 0);
			const expected = SIZES.flatMap((size) => [`app.${size}.png`, `fine.${size}.png`]);
			assert.deepEqual(fs.readdirSync(out).sort(), expected.sort());
			for (const name of expected) {
				// A PNG states its width in the four bytes from the 16th on.
				const width = fs.readFileSync(path.join(out, name)).readUInt32BE(16);
				assert.equal(width, Number(name.split('.')[1].split('x')[0]), name);
			}

			const again = await screens(t, '/fine', '/app');
			const same = await runTool('screens-same.mjs', [out, again.out]);
			assert.equal(same.stdout, 'all 8 pictures are the same\n', same.stderr);
		}
	);

	test('a console error fails the run, and the message names the page', { skip }, async (t) => {
		const { out, code, stderr } = await screens(t, '/fine', '/logs', '/throws');

		assert.equal(code, 1);
		for (const size of SIZES) {
			assert.ok(stderr.includes(`/logs at ${size}: console error: the set was not saved`), stderr);
			assert.ok(stderr.includes(`/throws at ${size}: uncaught error:`), stderr);
		}
		assert.ok(!stderr.includes('/fine'), stderr);
		assert.equal(fs.readdirSync(out).length, 12, 'every picture is still taken');
	});

	test('a sideways scroll fails the run, at the sizes that scroll', { skip }, async (t) => {
		const { code, stderr } = await screens(t, '/wide');

		assert.equal(code, 1);
		assert.match(stderr, /\/wide at 390x844: scrolls sideways by \d+ px/);
		assert.match(stderr, /\/wide at 768x1024: scrolls sideways by \d+ px/);
		assert.ok(!stderr.includes('1280x900') && !stderr.includes('1920x1080'), stderr);
	});

	test(
		'it fails on a page that is missing, goes elsewhere or asks another address',
		{ skip },
		async (t) => {
			const { code, stderr } = await screens(t, '/missing', '/numbered', '/moves', '/elsewhere');

			assert.equal(code, 1);
			assert.match(stderr, /\/missing at 390x844: the app shows its error page \(404\)/);
			assert.ok(!stderr.includes('/numbered'), stderr);
			assert.match(stderr, /\/moves at 390x844: the app went to \/login instead/);
			assert.match(stderr, /\/elsewhere at 390x844: console error: .*example\.com/);
		}
	);
});

test('it takes no picture into the repo, whose folder `.dev` is ignored', async () => {
	for (const folder of ['client/pictures', '.', path.join(ROOT, 'docs')]) {
		const { code, stderr } = await runTool('screens.mjs', [folder, '/fine']);
		assert.equal(code, 1);
		assert.match(stderr, /stay out of the repo/);
	}
});

test('screens-same names the pictures that differ', async (t) => {
	const [before, after] = [temporaryFolder(t), temporaryFolder(t)];
	const write = (folder, name, text) => fs.writeFileSync(path.join(folder, name), text);
	write(before, 'same.png', 'a');
	write(after, 'same.png', 'a');
	write(before, 'changed.png', 'a');
	write(after, 'changed.png', 'b');
	write(before, 'gone.png', 'a');
	write(after, 'new.png', 'a');

	const { code, stderr } = await runTool('screens-same.mjs', [before, after]);

	assert.equal(code, 1);
	assert.match(stderr, /3 of 4 pictures are not the same/);
	assert.match(stderr, /changed\.png: differs/);
	assert.match(stderr, /gone\.png: only in/);
	assert.match(stderr, /new\.png: only in/);
	assert.ok(!stderr.includes('same.png'), stderr);
});
