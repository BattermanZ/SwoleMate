/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { build, files, prerendered, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;

// `version` busts the cache on every deploy automatically. The cache holds the
// app's own files and nothing a person did, so signing out leaves it alone: it
// is filled on install only, and the app does not open offline without it.
const CACHE = `swolemate-cache-${version}`;

// Deterministic precache of the *entire* build: every hashed JS/CSS chunk for
// all routes (`build`), everything in static/ (`files`, includes offline.html,
// icons, manifest, sounds, the fonts), and any prerendered pages. This replaces the old
// approach of regex-scraping `/` for chunk URLs, which silently cached nothing
// if that fetch was intercepted and never cached lazy chunks for unvisited
// routes — leaving those routes blank offline.
const PRECACHE = [...build, ...files, ...prerendered];

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await cache.addAll(PRECACHE);
			// Best-effort grab of the SPA shell so the app can cold-boot offline
			// before any successful online navigation has cached it. A single known
			// URL (not scraped), so a failure here can't take down the rest of the
			// precache.
			await cache.add('/').catch(() => undefined);
			// NOTE: we deliberately do NOT skipWaiting() here. Activating a new
			// worker mid-session would delete the previous version's cache (see the
			// activate handler) out from under the running page, 404-ing the lazy
			// chunks it still needs and breaking an in-progress workout (F-MED-9).
			// The new worker instead waits until every tab is closed, or until the
			// client explicitly opts in via the SKIP_WAITING message below.
		})()
	);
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
			for (const key of await caches.keys()) {
				if (key !== CACHE) await caches.delete(key);
			}
			await sw.clients.claim();
		})()
	);
});

// Whether an answer to a navigation is the app's page: not an error of the
// proxy, and not a file someone opened by its address.
function isShell(response: Response, pathname: string): boolean {
	const type = response.headers.get('content-type') ?? '';
	return response.ok && type.startsWith('text/html') && !files.includes(pathname);
}

async function cacheFirst(request: Request): Promise<Response> {
	const cache = await caches.open(CACHE);
	// The page can be of a newer version than this worker, which stays until every
	// tab is closed. That version's own worker is waiting by then, and has put its
	// files in a cache of its own: look there too before asking the network.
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
	// backend seam exposed same-origin via the proxy, not just /api/ (F-LOW-6), and
	// runs before the navigate branch so an /oauth* navigation can't be written
	// under the '/' shell key and poison the offline shell.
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
	// shell; cache the shell on success and fall back to it (or offline.html)
	// when offline.
	if (event.request.mode === 'navigate') {
		event.respondWith(
			(async () => {
				try {
					const response = await fetch(event.request);
					if (isShell(response, url.pathname)) {
						const cache = await caches.open(CACHE);
						cache.put('/', response.clone());
					}
					return response;
				} catch {
					const cache = await caches.open(CACHE);
					return (
						(await cache.match(event.request)) ??
						(await cache.match('/')) ??
						(await cache.match('/offline.html')) ??
						Response.error()
					);
				}
			})()
		);
		return;
	}

	// Cache-first for everything else same-origin. Backend paths were already
	// excluded above.
	event.respondWith(cacheFirst(event.request));
});
