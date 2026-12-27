import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { directives, withNginxPolicy, previewAsNginx } from './csp.js';

// Surface the app's semver version to the running frontend (it otherwise only
// has the service-worker build hash). Read from package.json at build time.
const pkg = JSON.parse(
	readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf-8')
) as { version: string };

const proxyTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:2469';
const backendProxy = {
	target: proxyTarget,
	changeOrigin: true
};
const proxy = {
	'/api': backendProxy,
	'/mcp': backendProxy,
	'/oauth': backendProxy,
	'/.well-known': backendProxy
};

export default defineConfig({
	// Vite 8's own CSS minifier moves tabular-nums before the font shorthand,
	// which resets it and changes where exercise details wrap on phones. With no
	// minifier, Safari before 18 loses the prefix its blurs need. esbuild, which
	// Vite 7 used, gets both right.
	build: { cssMinify: 'esbuild' },
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version)
	},
	plugins: [
		tailwindcss(),
		previewAsNginx(),
		sveltekit({
			alias: { $lib: './src/lib' },
			preprocess: [vitePreprocess()],
			adapter: withNginxPolicy(adapter({ fallback: 'index.html' })),
			csp: { mode: 'hash', directives },
			prerender: { handleMissingId: 'ignore' },
			serviceWorker: { register: false }
		})
	],
	resolve: process.env.VITEST ? { conditions: ['browser', 'module', 'development'] } : undefined,
	test: {
		environment: 'jsdom',
		setupFiles: ['./src/test/setup.ts'],
		include: ['src/**/*.test.{js,ts}', 'src/**/*.spec.{js,ts}'],
		clearMocks: true,
		restoreMocks: true,
		// These limits stop a test that never ends. How fast the machine is must
		// not reach them: the longest test takes 3 s on a calm machine, and took
		// 37 s at a load of 35 to 40 on 4 cores. `src/test/setup.ts` holds the
		// shorter limit of one wait.
		testTimeout: 120_000,
		hookTimeout: 120_000
	},
	server: {
		host: true,
		allowedHosts: true,
		port: 2470,
		proxy
	},
	preview: {
		host: true,
		port: 2470,
		proxy
	}
});
