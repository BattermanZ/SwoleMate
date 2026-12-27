// `just screens <folder> <path>…`: a whole-page picture of each path of the
// app on the data copy, at the four sizes every changed screen is judged at,
// as `<folder>/<path>.<size>.png`.
//
// It fails when a page logs a console error, scrolls sideways, sends the
// browser to another page, never stops changing or cannot be photographed.
// Every picture is taken first, so one run reports every fault.
//
//   --session <label>  a session `just dev-session <label>` made. Without it,
//                      the tool signs in by itself, as user4.
//   --webkit           Safari's engine instead of Chrome.
//   --worker           let the service worker run. It is blocked otherwise.
//   --at <moment>      the time the pages believe it is, as 2026-12-24T18:00.
//                      Give two runs the same one to compare them.
//
// The pages' clock stands still, at the start of the run unless `--at` says
// otherwise: a running clock would make every picture different. No request
// leaves this machine: the app's analytics script is answered with an empty
// one, and any other address is refused, which shows as a console error. With
// `--webkit --worker` the script is refused too, and that is no fault, and
// another port of localhost is not refused.

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, ToolError, isInside, run, setting } from './common.mjs';
import { DEFAULT_ACCOUNT, readToken, signIn } from './dev-session.mjs';

const SIZES = [
	[390, 844],
	[768, 1024],
	[1280, 900],
	[1920, 1080]
];

const USAGE =
	'usage: just screens <folder> <path>… [--session <label>] [--webkit] [--worker] [--at <moment>]';

const isAnalytics = (url) => URL.parse(url)?.hostname === 'analytics.battercloud.cc';

/** What the app logs on every page when the worker is blocked: the block itself. */
const WORKER_REFUSED = /ERROR - pwa - sw registration failed/;

/** How long a page gets to stop changing. */
const SETTLE_LIMIT_MS = 30_000;

/** How long no request may be open before a page is looked at. */
const QUIET_MS = 300;

/** `/workouts/12?tab=a` as part of a file name: `workouts-12-tab-a`. */
const slugOf = (route) => route.replace(/[^A-Za-z0-9_]+/g, '-').replace(/^-|-$/g, '') || 'home';

function readArguments(args) {
	let parsed;
	try {
		parsed = parseArgs({
			args,
			allowPositionals: true,
			options: {
				session: { type: 'string' },
				webkit: { type: 'boolean', default: false },
				worker: { type: 'boolean', default: false },
				at: { type: 'string' }
			}
		});
	} catch (error) {
		throw new ToolError(`${error.message}\n${USAGE}`);
	}
	const { values, positionals } = parsed;
	const [folder, ...routes] = positionals;
	if (!folder || routes.length === 0) throw new ToolError(USAGE);
	const stray = routes.find((route) => !route.startsWith('/'));
	if (stray) throw new ToolError(`a path starts with a slash, as in /workouts: ${stray}`);
	const slugs = routes.map(slugOf);
	const twice = routes.find((_, index) => slugs.indexOf(slugs[index]) !== index);
	if (twice) throw new ToolError(`two paths would write the same picture: ${twice}`);
	const at = values.at ? new Date(values.at) : new Date();
	if (Number.isNaN(at.getTime())) throw new ToolError(`--at is not a moment: ${values.at}`);

	const out = path.resolve(ROOT, folder);
	// The pictures show what real people lifted. `.dev/` is ignored by git.
	if (isInside(out, ROOT) && !isInside(out, path.join(ROOT, '.dev'))) {
		throw new ToolError(
			`pictures of the data copy stay out of the repo: use a folder outside it, or under .dev/`
		);
	}
	return { ...values, at, out, routes };
}

/** The token to sign in with, once the app has said it accepts it. */
async function acceptedToken(app, label) {
	if (!label) signIn('screens', DEFAULT_ACCOUNT);
	const token = readToken(label ?? 'screens');
	if (!token) {
		throw new ToolError(`nothing is signed in as ${label}; \`just dev-session ${label}\` does it`);
	}
	const answer = await fetch(`${app}/api/auth/me`, {
		headers: { cookie: `swolemate_session=${token}` }
	}).catch(() => undefined);
	if (!answer) throw new ToolError(`nothing answers at ${app}; \`just copy-start\` starts the app`);
	if (!answer.ok) {
		throw new ToolError(
			`the app at ${app} refused the session (${answer.status}). Is it on the data copy? \`just copy-start\` starts it there.`
		);
	}
	return token;
}

async function openBrowser(webkit) {
	const playwright = await import('playwright');
	// Nothing listens on port 9, so whatever a page asks of another address
	// ends here, even what the service worker asks for out of the routes' sight.
	const proxy = { server: 'http://127.0.0.1:9', bypass: 'localhost' };
	try {
		return webkit
			? await playwright.webkit.launch({ proxy })
			: await playwright.chromium.launch({
					channel: 'chrome',
					proxy,
					args: [
						// Painting part of a tile again changes the shade of smoothed
						// edges from one run to the next.
						'--disable-partial-raster'
					]
				});
	} catch (error) {
		const fix = webkit
			? '`cd client && npx playwright install --no-remove webkit` fetches it'
			: 'install Google Chrome';
		throw new ToolError(`the browser did not start; ${fix}\n${error.message}`);
	}
}

/**
 * Photograph the page once it has stopped changing: no request open, fonts
 * in, and two pictures in a row the same. Comparing pictures sees a chart
 * still being drawn, which nothing in the page's text or requests shows.
 */
async function photographSettled(page, requests) {
	const deadline = Date.now() + SETTLE_LIMIT_MS;
	const whatsNew = page.getByRole('dialog', { name: "What's New" });
	let last;
	let seen = -1;
	for (;;) {
		const late = Date.now() > deadline;
		if (!late && (requests.open.size > 0 || Date.now() - requests.changed < QUIET_MS)) {
			await page.waitForTimeout(50);
			continue;
		}
		if (await whatsNew.isVisible()) {
			await whatsNew.getByRole('button', { name: 'Got it' }).click();
			await whatsNew.waitFor({ state: 'hidden' });
			last = undefined;
		}
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		const picture = await page.screenshot({ fullPage: true, animations: 'disabled' });
		if (last && seen === requests.count && picture.equals(last)) return { picture, settled: true };
		if (late) return { picture, settled: false };
		last = picture;
		seen = requests.count;
		await page.waitForTimeout(QUIET_MS);
	}
}

/** Photograph one path at one size, and return the faults it showed. */
async function takeScreen(context, { app, route, size, file, worker, routed }) {
	const faults = [];
	const fault = (what) => faults.push(`${route} at ${size}: ${what}`);
	const page = await context.newPage();

	page.on('console', (message) => {
		if (message.type() !== 'error') return;
		if (!worker && WORKER_REFUSED.test(message.text())) return;
		const { url } = message.location();
		if (!routed && isAnalytics(url)) return;
		fault(`console error: ${message.text()}${url ? ` (${url})` : ''}`);
	});
	page.on('pageerror', (error) => fault(`uncaught error: ${error.message}`));

	const requests = { open: new Set(), changed: Date.now(), count: 0 };
	page.on('request', (request) => {
		requests.open.add(request);
		requests.changed = Date.now();
		requests.count += 1;
	});
	for (const end of ['requestfinished', 'requestfailed']) {
		page.on(end, (request) => {
			requests.open.delete(request);
			requests.changed = Date.now();
		});
	}

	const waitingOn = () =>
		requests.open.size > 0
			? `, waiting on ${[...requests.open].map((request) => request.url()).join(', ')}`
			: '';
	try {
		await page.goto(app + route);
		const { picture, settled } = await photographSettled(page, requests);
		fs.writeFileSync(file, picture);
		if (!settled) fault(`still changing after ${SETTLE_LIMIT_MS / 1000} s${waitingOn()}`);
		const spill = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		if (spill > 0) fault(`scrolls sideways by ${spill} px`);
		const landed = new URL(page.url()).pathname;
		if (landed !== new URL(app + route).pathname) fault(`the app went to ${landed} instead`);
		// The preview answers every address with the app, which then says itself
		// that it has no such page: SvelteKit's error page is titled by its status.
		const titles = await page.locator('h1').allInnerTexts();
		const status = titles.find((title) => /^[45]\d\d$/.test(title));
		if (status) fault(`the app shows its error page (${status})`);
	} catch (error) {
		fault(`not photographed: ${error.message.split('\n')[0]}${waitingOn()}`);
	} finally {
		await page.close();
	}
	return faults;
}

async function photographAtSize(browser, [width, height], options) {
	const { app, token, routes, out, webkit, worker, at } = options;
	// Once a worker is in control, WebKit's requests skip Playwright's routes,
	// and with routes set Playwright does not report one until it is answered: a
	// page still waiting would pass for a finished one. The closed proxy then
	// does the refusing alone.
	const routed = !(webkit && worker);
	const context = await browser.newContext({
		viewport: { width, height },
		reducedMotion: 'reduce',
		serviceWorkers: worker ? 'allow' : 'block'
	});
	try {
		await context.clock.setFixedTime(at);
		await context.addCookies([
			{ name: 'swolemate_session', value: token, url: app, httpOnly: true, sameSite: 'Lax' }
		]);
		if (routed) {
			await context.route(
				(url) => /^https?:$/.test(url.protocol) && url.origin !== app,
				(route) =>
					isAnalytics(route.request().url())
						? route.fulfill({ contentType: 'text/javascript', body: '' })
						: route.abort()
			);
		}
		const faults = [];
		for (const route of routes) {
			const size = `${width}x${height}`;
			const file = path.join(out, `${slugOf(route)}.${size}.png`);
			// Before anything can fail, so an earlier run's picture never
			// passes for this one's.
			fs.rmSync(file, { force: true });
			faults.push(...(await takeScreen(context, { app, route, size, file, worker, routed })));
		}
		return faults;
	} finally {
		await context.close();
	}
}

await run(async (args) => {
	const { out, routes, session, webkit, worker, at } = readArguments(args);
	const app = new URL(setting('SWOLEMATE_APP_URL')).origin;
	const token = await acceptedToken(app, session);
	fs.mkdirSync(out, { recursive: true });

	const browser = await openBrowser(webkit);
	const faults = [];
	try {
		const options = { app, token, routes, out, webkit, worker, at };
		// One size at a time: side by side they take as long, and starve each
		// other until a page misses its limit.
		for (const size of SIZES) faults.push(...(await photographAtSize(browser, size, options)));
	} finally {
		await browser.close();
	}
	console.log(`${routes.length * SIZES.length} pictures asked for, in ${out}`);
	if (faults.length) throw new ToolError(`${faults.length} fault(s):\n${faults.join('\n')}`);
});
