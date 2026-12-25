import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { beforeEach, describe, expect, it } from 'vitest';

// SvelteKit fills `$service-worker` in a build only, and refuses a stand-in for
// it. The worker's own code runs here without that import, and gets what the
// import would give it, and the browser's part, as arguments.
const source = readFileSync('src/service-worker.ts', 'utf8');
const [imported] = /^import .* from '\$service-worker';$/m.exec(source) ?? [];
if (!imported) throw new Error('the import of $service-worker is not found');
const runWorker = new Function(
	...['build', 'files', 'prerendered', 'version', 'self', 'caches', 'fetch', 'Request'],
	ts.transpile(source.replace(imported, ''), { target: ts.ScriptTarget.ESNext })
);

const ORIGIN = 'https://app.test';
const OWN_CACHE = 'swolemate-cache-old';

type Asked = { url: string; method?: string; mode?: string; cache?: string };
const addressOf = (asked: string | Asked) =>
	new URL(typeof asked === 'string' ? asked : asked.url, ORIGIN).pathname;

/** The browser's caches: by name, then by address. */
let stored: Map<string, Map<string, Response>>;
/** What the network answers. Null is no connection. */
let network: ((address: string) => Response) | null;
/** What the browser kept by itself, as nginx lets it for 30 days. */
let browserKept: Map<string, Response>;
let listeners: Map<string, (event: unknown) => void>;

/** The network's answer, or the one the browser itself kept, unless told to ask again. */
function fromBrowser(asked: string | Asked): Response {
	const again = typeof asked !== 'string' && asked.cache === 'no-cache';
	return (!again && browserKept.get(addressOf(asked))?.clone()) || reach(addressOf(asked));
}

function reach(address: string): Response {
	if (!network) throw new TypeError('Failed to fetch');
	return network(address);
}

function cacheNamed(name: string) {
	const entries = stored.get(name) ?? new Map<string, Response>();
	stored.set(name, entries);
	return {
		match: async (asked: string | Asked) => entries.get(addressOf(asked))?.clone(),
		put: async (asked: string | Asked, response: Response) => {
			entries.set(addressOf(asked), response);
		},
		// Only the worker before this fix calls it: with it, the tests fail there
		// for the faults, and not for the stand-in.
		add: async (address: string) => {
			entries.set(address, reach(address));
		},
		addAll: async (asked: (string | Asked)[]) => {
			const answers = asked.map((one) => [addressOf(one), fromBrowser(one)] as const);
			if (answers.some(([, response]) => !response.ok)) throw new TypeError('Request failed');
			for (const [address, response] of answers) entries.set(address, response);
		}
	};
}

/** An answer as the server gives it: the type "basic" means from the app's own address. */
function answer(text: string, type = 'text/html', status = 200): Response {
	const made = new Response(text, { status, headers: { 'content-type': type } });
	const cloned = made.clone.bind(made);
	return Object.defineProperties(made, {
		type: { value: 'basic' },
		clone: { value: () => cloned() }
	});
}

/** Hand the worker an event, and wait until it is done with it. */
async function send(name: string, event: object): Promise<string | null> {
	let answered: Promise<Response> | null = null;
	const kept: Promise<unknown>[] = [];
	listeners.get(name)?.({
		...event,
		respondWith: (response: Promise<Response>) => (answered = response),
		waitUntil: (work: Promise<unknown>) => kept.push(work)
	});
	const text = answered && (await (answered as Promise<Response>)).text();
	await Promise.all(kept);
	return text;
}

/** What the worker answers to a request, or null when it leaves it to the browser. */
const ask = (address: string, mode = 'cors') =>
	send('fetch', { request: { url: ORIGIN + address, method: 'GET', mode } satisfies Asked });

const open = (address: string) => ask(address, 'navigate');

/** The site with one version out: its page, and its files by their address. */
const release = (page: string) => (address: string) => {
	if (address.startsWith('/_app/') || address === '/logo.svg') return answer(address, 'text/plain');
	return answer(address === '/offline.html' ? 'You are offline' : page);
};

beforeEach(async () => {
	stored = new Map();
	listeners = new Map();
	browserKept = new Map();
	network = release('the app');
	runWorker(
		['/_app/immutable/entry/start.old.js'],
		['/logo.svg', '/offline.html'],
		[],
		'old',
		{
			location: { origin: ORIGIN },
			clients: { claim: async () => undefined },
			addEventListener: (name: string, listener: (event: unknown) => void) =>
				listeners.set(name, listener)
		},
		{
			keys: async () => [...stored.keys()],
			delete: async (name: string) => stored.delete(name),
			open: async (name: string) => cacheNamed(name),
			match: async (asked: string | Asked) => {
				for (const name of stored.keys()) {
					const found = await cacheNamed(name).match(asked);
					if (found) return found;
				}
			}
		},
		async (asked: string | Asked) => reach(addressOf(asked)),
		class {
			constructor(
				public url: string,
				{ cache }: { cache?: string } = {}
			) {
				this.cache = cache;
			}
			cache?: string;
		}
	);
	await send('install', {});
});

describe('the service worker', () => {
	it('leaves the question which version is out to the network', async () => {
		await cacheNamed(OWN_CACHE).put('/_app/version.json', answer('{"version":"old"}'));
		expect(await ask('/_app/version.json')).toBeNull();
	});

	it('opens any page of the app, and any file, with no connection', async () => {
		network = null;
		expect(await open('/progress')).toBe('the app');
		expect(await open('/offline.html')).toBe('You are offline');
		expect(await ask('/logo.svg')).toBe('/logo.svg');
	});

	it.each([
		['an error of the proxy', '/more', () => answer('Bad Gateway', 'text/html', 502)],
		['a file', '/logo.svg', release('the app')],
		['a newer page whose files are not here yet', '/more', release('the newer app')]
	])('does not keep %s as the page of the app', async (_, address, site) => {
		network = site;
		expect(await open(address)).toBe(await site(address).text());
		network = null;
		expect(await open('/more')).toBe('the app');
	});

	it('opens the version that waits to take over once its files are here', async () => {
		const file = '/_app/immutable/nodes/9.new.js';
		const waiting = cacheNamed('swolemate-cache-new');
		network = null;
		expect(await open('/more')).toBe('the app');
		await waiting.put(file, answer('new code', 'text/javascript'));
		await waiting.put('/', answer('the newer app'));
		expect(await open('/more')).toBe('the newer app');
		expect(await ask(file)).toBe('new code');
	});

	it('answers a file both versions have from its own cache', async () => {
		stored = new Map([['swolemate-cache-new', new Map()], ...stored]);
		await cacheNamed('swolemate-cache-new').put('/logo.svg', answer('new', 'image/svg+xml'));
		expect(await ask('/logo.svg')).toBe('/logo.svg');
	});

	it('fills its cache again on a visit when it was emptied', async () => {
		stored.clear();
		await open('/more');
		network = null;
		expect(await open('/progress')).toBe('the app');
		expect(await ask('/_app/immutable/entry/start.old.js')).toBe(
			'/_app/immutable/entry/start.old.js'
		);
	});

	it('does not fill it from two versions', async () => {
		const file = '/_app/immutable/entry/start.old.js';
		stored.clear();
		browserKept.set(file, answer('kept by the browser', 'text/javascript'));
		network = (address) =>
			address === file ? answer('Not Found', 'text/html', 404) : release('the newer app')(address);
		await open('/more');
		expect([...stored.values()].flatMap((entries) => [...entries.keys()])).toEqual([]);
	});

	it('removes the older version when it takes over, once its own files are here', async () => {
		stored = new Map([['swolemate-cache-older', new Map()], ...stored]);
		await cacheNamed('swolemate-cache-older').put('/', answer('the older app'));
		const own = stored.get(OWN_CACHE)!;
		stored.set(OWN_CACHE, new Map());
		await send('activate', {});
		network = null;
		expect(await open('/more')).toBe('the older app');

		stored.set(OWN_CACHE, own);
		await send('activate', {});
		expect([...stored.keys()]).toEqual([OWN_CACHE]);
	});
});
