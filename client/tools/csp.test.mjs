import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { ROOT } from './common.mjs';
import { PROGRAM_LIMIT_MS, missing, temporaryFolder } from './stand-in.mjs';

const CLIENT = path.join(ROOT, 'client');
const VITE = path.join(CLIENT, 'node_modules/vite/bin/vite.js');
const NGINX = fs.readFileSync(path.join(CLIENT, 'nginx.conf'), 'utf8');

const skip = await missing(chromium, 'Google Chrome', { channel: 'chrome' });

/**
 * Build a one-page app with this client's own settings, page template and
 * static files. The whole app takes four times as long to build.
 */
async function buildApp(text) {
	const folder = temporaryFolder({ after });
	for (const name of ['vite.config.ts', 'csp.js', 'package.json', 'static']) {
		fs.cpSync(path.join(CLIENT, name), path.join(folder, name), { recursive: true });
	}
	fs.symlinkSync(fs.realpathSync(path.join(CLIENT, 'node_modules')), `${folder}/node_modules`);
	fs.mkdirSync(path.join(folder, 'src/routes/[id]'), { recursive: true });
	fs.writeFileSync(path.join(folder, 'src/routes/[id]/+page.svelte'), '');
	fs.copyFileSync(path.join(CLIENT, 'src/app.html'), path.join(folder, 'src/app.html'));
	fs.writeFileSync(path.join(folder, 'src/service-worker.js'), '');
	fs.writeFileSync(
		path.join(folder, 'src/routes/+page.svelte'),
		`<script>
			let started = $state(false);
			$effect(() => { started = true; });
		</script>
		<p>{started ? '${text}' : 'not started'}</p>
		<style>p { font: 600 12px/1.3 Onest; font-variant-numeric: tabular-nums; backdrop-filter: blur(3px); }</style>`
	);
	await promisify(execFile)(process.execPath, [VITE, 'build'], {
		cwd: folder,
		timeout: PROGRAM_LIMIT_MS
	});
	return folder;
}

// Two builds whose files have different hashes, shared by the tests below.
const builds = Promise.all(['the first', 'the second'].map(buildApp));

test('built styles keep equal-width digits after the font shorthand', { skip }, async (t) => {
	const { url } = await serve(t, (await builds)[0]);
	const browser = await chromium.launch({ channel: 'chrome' });
	t.after(() => browser.close());
	const page = await browser.newPage();
	await page.goto(url);
	const digits = await page.locator('p').evaluate((p) => getComputedStyle(p).fontVariantNumeric);
	assert.equal(digits, 'tabular-nums');
});

test('built styles keep the prefix Safari before 18 needs for a blur', async () => {
	const assets = path.join((await builds)[0], 'build/_app/immutable/assets');
	const styles = fs.readdirSync(assets).filter((name) => name.endsWith('.css'));
	const css = styles.map((name) => fs.readFileSync(path.join(assets, name), 'utf8')).join('');
	assert.match(css, /-webkit-backdrop-filter: ?blur\(3px\)/);
});

/** Serve a built app as nginx.conf does: a file, or the page, always with the policy. */
async function serve(t, folder) {
	const written = fs.readFileSync(path.join(folder, '.svelte-kit/nginx/csp.conf'), 'utf8');
	const [, policy] = /^set \$csp "([^"$\\]+)";$/m.exec(written);
	const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' };
	const server = http.createServer((request, response) => {
		const { pathname } = new URL(request.url, 'http://localhost');
		const asked = path.join(folder, 'build', pathname);
		const file = fs.statSync(asked, { throwIfNoEntry: false })?.isFile()
			? asked
			: path.join(folder, 'build/index.html');
		response.setHeader('content-security-policy', policy);
		response.setHeader('content-type', types[path.extname(file)] ?? 'application/octet-stream');
		response.end(fs.readFileSync(file));
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	t.after(() => {
		server.closeAllConnections();
		server.close();
	});
	return { policy, url: `http://localhost:${server.address().port}` };
}

test('two builds with different files both start under the policy', { skip }, async (t) => {
	const [first, second] = await Promise.all((await builds).map((folder) => serve(t, folder)));
	assert.notEqual(first.policy, second.policy, 'the builds have different start scripts');

	const browser = await chromium.launch({ channel: 'chrome' });
	t.after(() => browser.close());
	for (const [{ url }, text] of [
		[first, 'the first'],
		[second, 'the second']
	]) {
		const page = await browser.newPage({ colorScheme: 'dark' });
		const errors = [];
		page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
		await page.goto(url);
		await page.getByText(text).waitFor({ timeout: 30_000 });
		// The page template's own script, which sets the theme before the first paint.
		assert.equal(await page.locator('html.dark').count(), 1, 'the theme script ran');

		await page.goto(`${url}/offline.html`);
		const again = page.waitForEvent('load', { timeout: 30_000 });
		await page.getByText('Reload', { exact: true }).click();
		await again;
		assert.deepEqual(errors, []);
	}
});

/** Start `npm run preview` on a built app, and give back its address. */
async function startPreview(t, folder) {
	const args = [VITE, 'preview', '--host', '127.0.0.1', '--port', '0'];
	const env = { ...process.env, NO_COLOR: '1' };
	const preview = spawn(process.execPath, args, { cwd: folder, env });
	t.after(() => preview.kill());
	return new Promise((resolve, reject) => {
		let said = '';
		preview.stdout.on('data', (data) => {
			said += data;
			const [found] = /http:\/\/127\.0\.0\.1:\d+/.exec(said) ?? [];
			if (found) resolve(found);
		});
		preview.on('close', () => reject(new Error(`the preview stopped: ${said}`)));
	});
}

test('the preview sends the policy with a page, a file and the worker', async (t) => {
	const url = await startPreview(t, (await builds)[0]);

	for (const address of ['/', '/logo.svg', '/service-worker.js', '/offline.html']) {
		const answer = await fetch(url + address);
		const policy = answer.headers.get('content-security-policy') ?? '';
		assert.equal(answer.status, 200, address);
		assert.match(policy, /default-src 'self'/, address);
		assert.match(policy, /frame-ancestors 'none'/, address);
		assert.match(policy, /script-src 'self' [^;]*'sha256-/, address);
		assert.doesNotMatch(policy, /script-src[^;]*'unsafe-/, address);
		// With it the browser does not find the worker's copy of a script offline.
		assert.doesNotMatch(answer.headers.get('vary') ?? '', /origin/i, address);
	}
});

test('a page the browser asks for again still starts on the preview', async (t) => {
	const url = await startPreview(t, (await builds)[0]);
	const first = await fetch(url);
	const kept = { policy: first.headers.get('content-security-policy'), page: await first.text() };
	// Without an etag the browser has nothing to ask again with, and gets the page.
	const etag = first.headers.get('etag') ?? '"none"';

	for (const known of [etag, `W/${etag}`]) {
		const again = await fetch(url, { headers: { 'if-none-match': known } });
		// After a 304 the browser shows the page it kept, under the new answer's
		// policy when that sends one.
		const page = again.status === 304 ? kept.page : await again.text();
		const policy = again.headers.get('content-security-policy') ?? kept.policy;
		const [, script] = /<script>([^<]*import\([\s\S]*?)<\/script>/.exec(page) ?? [];
		assert.ok(script, 'the page has a start script');
		const hash = createHash('sha256').update(script).digest('base64');
		assert.ok(policy.includes(`'sha256-${hash}'`), `${again.status} for ${known}: ${policy}`);
	}
});

test('the preview sends the built page for every address that is not a file', async (t) => {
	const [folder] = await builds;
	const url = await startPreview(t, folder);
	const built = fs.readFileSync(path.join(folder, 'build/index.html'), 'utf8');
	// The worker keeps the page of "/", and shows it at the others.
	for (const address of [
		'/',
		'/workouts',
		'/templates/3',
		'/templates/a.b',
		'/index.html',
		'/exercise?name=a.b'
	]) {
		const answer = await fetch(url + address);
		assert.equal(answer.status, 200, address);
		assert.match(answer.headers.get('content-type'), /^text\/html/, address);
		assert.equal(await answer.text(), built, address);
	}
	// Else a broken picture or sound would pass unseen.
	for (const address of ['/_app/immutable/gone.js', '/gone.png', '/sounds/gone.wav']) {
		const answer = await fetch(url + address);
		assert.equal(answer.status, 404, address);
		assert.equal(await answer.text(), built, address);
	}
});

test('nginx adds its headers in one place, and no location drops them', () => {
	// Without the texts between quotes, which may hold braces.
	const settings = NGINX.replaceAll(/#.*$/gm, '').replaceAll(/'[^']*'/g, "''");
	const locations = [...settings.matchAll(/location\s([^{]+)\{([^}]*)\}/g)].map(
		([, address, body]) => ({ address: address.trim(), body })
	);
	assert.ok(locations.length >= 8, 'the locations are found');

	// A location with an add_header of its own loses every one of the server's.
	const adding = locations.filter(({ body }) => /\badd_header\b/.test(body));
	assert.deepEqual(adding, []);
	assert.match(settings, /add_header Content-Security-Policy \$csp always;/);

	// The agent sign-in page states a policy of its own, and no other answer does.
	const without = locations.filter(({ body }) => /set \$csp "";/.test(body));
	assert.deepEqual(
		without.map(({ address }) => address),
		['/oauth/']
	);

	// The image puts the policy of the build where nginx.conf reads it.
	const dockerfile = fs.readFileSync(path.join(CLIENT, 'Dockerfile'), 'utf8');
	const [, included] = /^\s*include (\S+);/m.exec(settings);
	assert.ok(
		dockerfile.includes(`COPY --from=builder /app/.svelte-kit/nginx/csp.conf ${included}\n`),
		included
	);
});

test('nginx lets nobody keep the service worker, and says what the timer sound is', () => {
	// Without the "=" the pattern for .js files wins, and its 30 days with it.
	const [, worker] = /location = \/service-worker\.js \{([^}]*)\}/.exec(NGINX) ?? [];
	assert.match(worker ?? '', /set \$cache_control "no-cache";/);
	assert.doesNotMatch(worker, /expires/);

	// nginx knows no .wav, and `nosniff` tells the browser not to guess.
	assert.match(NGINX, /location ~\* \\\.wav\$ \{[^}]*audio\/wav wav;/);
});

test('the policy is written in csp.js alone', () => {
	for (const name of ['nginx.conf', 'vite.config.ts', 'src/app.html']) {
		const text = fs.readFileSync(path.join(CLIENT, name), 'utf8');
		assert.doesNotMatch(text, /\b[a-z]+-src\b|sha256-/, name);
	}
});
