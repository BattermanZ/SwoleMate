import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/svelte';
import { afterEach, beforeEach, vi } from 'vitest';

// How long `waitFor` and `findBy…` wait for something to show. Their own limit
// is 1 s, which a busy machine passes with nothing wrong. It stays under the
// limit of a whole test (`vite.config.ts`), so that a wait that fails says what
// it waited for. A test that fakes `setTimeout` stops this limit, and ends at
// the other one. `vi.waitFor` does not read it, so the tests use `waitFor`.
configure({ asyncUtilTimeout: 30_000 });

function installBrowserMocks() {
	Object.defineProperty(window, 'matchMedia', {
		writable: true,
		value: (query: string) => ({
			matches: false,
			media: query,
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false
		})
	});

	Object.defineProperty(globalThis, 'caches', {
		configurable: true,
		writable: true,
		value: {
			keys: vi.fn(async () => []),
			delete: vi.fn(async () => true)
		}
	});

	Object.defineProperty(window.navigator, 'serviceWorker', {
		configurable: true,
		value: {
			getRegistrations: vi.fn(async () => []),
			register: vi.fn(async () => ({ scope: '/' }))
		}
	});

	// jsdom has no Web Animations, which Svelte's transitions run on.
	Element.prototype.animate = vi.fn(() => ({ cancel: () => {} }) as unknown as Animation);
}

beforeEach(() => {
	installBrowserMocks();
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	sessionStorage.clear();
	document.documentElement.className = '';
	document.documentElement.removeAttribute('style');
	document.documentElement.removeAttribute('data-theme');
	vi.unstubAllGlobals();
});
