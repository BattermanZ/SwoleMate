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
	...['build', 'files', 'prerendered', 'version', 'self', 'caches', 'fetch'],
	ts.transpile(source.replace(imported, ''), { target: ts.ScriptTarget.ESNext })
);

const ORIGIN = 'https://app.test';
const OWN_CACHE = 'swolemate-cache-old';

type Asked = { url: string; method: string; mode: string };
const addressOf = (asked: string | Asked) =>
	new URL(typeof asked === 'string' ? asked : asked.url, ORIGIN).pathname;

/** The browser's caches: by name, then by address. */
let stored: Map<string, Map<string, Response>>;
/** What the network answers. Null is no connection. */
let network: ((address: string) => Response) | null;
let onFetch: (event: unknown) => void;

function cacheNamed(name: string) {
	const entries = stored.get(name) ?? new Map<string, Response>();
	stored.set(name, entries);
	return {
		match: async (asked: string | Asked) => entries.get(addressOf(asked))?.clone(),
		put: async (asked: string | Asked, response: Response) => {
			entries.set(addressOf(asked), response);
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

/** What the worker answers to a request, or null when it leaves it to the browser. */
async function ask(address: string, mode = 'cors'): Promise<string | null> {
	let answered: Promise<Response> | null = null;
	onFetch({
		request: { url: ORIGIN + address, method: 'GET', mode } satisfies Asked,
		respondWith: (response: Promise<Response>) => (answered = response)
	});
	return answered && (await (answered as Promise<Response>)).text();
}

const open = (address: string) => ask(address, 'navigate');

beforeEach(() => {
	stored = new Map();
	cacheNamed(OWN_CACHE);
	network = () => answer('the app');
	runWorker(
		['/_app/immutable/entry/start.old.js'],
		['/logo.svg', '/offline.html'],
		[],
		'old',
		{
			location: { origin: ORIGIN },
			addEventListener: (name: string, listener: typeof onFetch) => {
				if (name === 'fetch') onFetch = listener;
			}
		},
		{
			open: async (name: string) => cacheNamed(name),
			match: async (asked: string | Asked) => {
				for (const name of stored.keys()) {
					const found = await cacheNamed(name).match(asked);
					if (found) return found;
				}
			}
		},
		async (asked: string | Asked) => {
			if (!network) throw new TypeError('Failed to fetch');
			return network(addressOf(asked));
		}
	);
});

describe('the service worker', () => {
	it('leaves the question which version is out to the network', async () => {
		await cacheNamed(OWN_CACHE).put('/_app/version.json', answer('{"version":"old"}'));
		expect(await ask('/_app/version.json')).toBeNull();
	});

	it('opens any page of the app with no connection after a visit with one', async () => {
		await open('/more');
		network = null;
		expect(await open('/progress')).toBe('the app');
	});

	it.each([
		['an error of the proxy', '/more', () => answer('Bad Gateway', 'text/html', 502)],
		['a picture', '/logo.svg', () => answer('<svg/>', 'image/svg+xml')],
		['another page of the static files', '/offline.html', () => answer('You are offline')]
	])('does not keep %s as the page of the app', async (_, address, other) => {
		await open('/more');
		network = other;
		expect(await open(address)).toBe(await other().text());
		network = null;
		expect(await open('/more')).toBe('the app');
	});

	it('finds a file of the version that waits to take over, with no connection', async () => {
		const file = '/_app/immutable/nodes/9.new.js';
		await cacheNamed('swolemate-cache-new').put(file, answer('new code', 'text/javascript'));
		network = null;
		expect(await ask(file)).toBe('new code');
	});

	it('answers a file both versions have from its own cache', async () => {
		stored.clear();
		await cacheNamed('swolemate-cache-new').put('/logo.svg', answer('new', 'image/svg+xml'));
		await cacheNamed(OWN_CACHE).put('/logo.svg', answer('own', 'image/svg+xml'));
		expect(await ask('/logo.svg')).toBe('own');
	});
});
