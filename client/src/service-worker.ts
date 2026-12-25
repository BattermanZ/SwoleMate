/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { build, files, prerendered, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;

// `version` busts the cache on every deploy automatically. The cache holds the
// app's own files and nothing a person did, so signing out leaves it alone.
const CACHE = `swolemate-cache-${version}`;

// Deterministic precache of the *entire* build: every hashed JS/CSS chunk for
// all routes (`build`), everything in static/ (`files`, includes offline.html,
// icons, manifest, sounds, the fonts), and any prerendered pages. This replaces the old
// approach of regex-scraping `/` for chunk URLs, which silently cached nothing
// if that fetch was intercepted and never cached lazy chunks for unvisited
// routes — leaving those routes blank offline.
//
// The page of the app, "/", is one of them, and is stored here only, together
// with the files it loads. An answer to a navigation never takes its place: that
// can be an error of the proxy, a file opened by its address, or the page of a
// newer version whose files are not on the device yet.
const PRECACHE = [...build, ...files, ...prerendered, '/'];

const isFull = async () => !!(await (await caches.open(CACHE)).match('/'));

// All of them or none. A cache that was emptied is filled again: 3.3.0 and older
// did that when someone signed out, also to a worker that was still waiting.
// `no-cache` asks the server about each file. Otherwise the browser gives the
// ones it kept, also after a release, beside the new version's page.
async function fillCache(): Promise<void> {
	if (await isFull()) return;
	const cache = await caches.open(CACHE);
	await cache.addAll(PRECACHE.map((address) => new Request(address, { cache: 'no-cache' })));
}

// NOTE: we deliberately do NOT skipWaiting() here. Activating a new worker
// mid-session would delete the previous version's cache (see the activate
// handler) out from under the running page, 404-ing the lazy chunks it still
// needs and breaking an in-progress workout (F-MED-9). The new worker instead
// waits until every tab is closed, or until the client explicitly opts in via
// the SKIP_WAITING message below.
sw.addEventListener('install', (event) => {
	event.waitUntil(fillCache());
});

// Let the page opt in to an immediate update once it's safe to do so (e.g. the
// user taps an "update available" prompt). Without this message the new worker
// stays in `waiting` until all controlled tabs are gone, so a deploy never
// yanks assets from under an active session.
sw.addEventListener('message', (event) => {
	if (event.data === 'SKIP_WAITING') {
		void sw.skipWaiting();
	}
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			// The older version is all there is to open offline while the own cache
			// is empty. What stays then goes when the next version takes over.
			for (const key of (await isFull()) ? await caches.keys() : []) {
				if (key !== CACHE) await caches.delete(key);
			}
			await sw.clients.claim();
		})()
	);
});

// The page to open with no connection: of the newest version whose files are all
// here, which can be the one that waits to take over.
async function keptPage(): Promise<Response | undefined> {
	for (const name of (await caches.keys()).reverse()) {
		const page = await (await caches.open(name)).match('/');
		if (page) return page;
	}
}

async function cacheFirst(request: Request): Promise<Response> {
	const cache = await caches.open(CACHE);
	// The page can be of a newer version than this worker, which stays until every
	// tab is closed. The worker of that version has a cache of its own by then,
	// with the files this one does not know.
	const cached = (await cache.match(request)) ?? (await caches.match(request));
	if (cached) return cached;
	const response = await fetch(request);
	if (response.ok && response.type === 'basic') cache.put(request, response.clone());
	return response;
}

sw.addEventListener('fetch', (event) => {
	const url = new URL(event.request.url);

	// Don't interfere with cross-origin requests (e.g. an API on another origin).
	if (url.origin !== sw.location.origin) return;
	if (event.request.method !== 'GET') return;

	// Never let the service worker touch backend responses: they carry
	// per-identity, potentially authenticated data and must never be stored in the
	// single shared cache (which is keyed only by URL) or served to a later request
	// — including a different user on a shared device. This covers the whole
	// backend seam exposed same-origin via the proxy, not just /api/ (F-LOW-6).
	if (
		url.pathname.startsWith('/api/') ||
		url.pathname.startsWith('/oauth') ||
		url.pathname.startsWith('/mcp') ||
		url.pathname.startsWith('/.well-known')
	) {
		return;
	}

	// SvelteKit asks this file which version is out, and loads the page again when
	// it is not the one running. A kept copy would answer with an older version
	// for as long as this worker stays, and the page would load without end.
	if (url.pathname === '/_app/version.json') return;

	// Cache-first for immutable hashed build assets.
	if (url.pathname.startsWith('/_app/immutable/')) {
		event.respondWith(cacheFirst(event.request));
		return;
	}

	// Network-first for navigations so new deployments aren't stuck on a stale
	// shell; fall back to the kept page (or offline.html) when offline.
	if (event.request.mode === 'navigate') {
		event.respondWith(
			fetch(event.request).catch(async () => {
				const file = files.includes(url.pathname) && (await caches.match(event.request));
				return (
					file || ((await keptPage()) ?? (await caches.match('/offline.html')) ?? Response.error())
				);
			})
		);
		event.waitUntil(fillCache().catch(() => undefined));
		return;
	}

	// Cache-first for everything else same-origin. Backend paths were already
	// excluded above.
	event.respondWith(cacheFirst(event.request));
});
