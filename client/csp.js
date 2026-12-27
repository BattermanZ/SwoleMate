// The content security policy: the addresses a browser may load scripts,
// styles, fonts and the rest from. It is written here and nowhere else.
//
// vite.config.ts hands it to SvelteKit, which allows its own start script by
// its hash, new in every build, and sends the policy with the pages of
// `npm run dev` and `npm run preview`. The build writes the same policy into
// the page's <meta>, and `withNginxPolicy` reads it back from there for
// nginx.conf. `policyOnFiles` puts it on what else the preview serves.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The scripts written in the page itself, without a `src`. */
const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g;

/**
 * What allows each script written in this HTML, and no other.
 *
 * @param {string} html
 * @returns {`sha256-${string}`[]}
 */
const hashesOf = (html) =>
	[...html.matchAll(INLINE_SCRIPT)].map(
		([, script]) =>
			/** @type {const} */ (`sha256-${createHash('sha256').update(script).digest('base64')}`)
	);

// SvelteKit does not look at the scripts of the page's template. This is read
// once: `npm run dev` has to be started again after an edit of such a script.
const template = fs.readFileSync(path.join(import.meta.dirname, 'src/app.html'), 'utf8');

/** @satisfies {NonNullable<import('@sveltejs/kit/vite').Config['csp']>['directives']} */
export const directives = {
	'default-src': ['self'],
	'base-uri': ['self'],
	// Keywords only: `builtPolicy` puts them in quotes.
	'frame-ancestors': /** @type {('none' | 'self')[]} */ (['none']),
	'object-src': ['none'],
	'form-action': ['self'],
	'script-src': ['self', ...hashesOf(template), 'https://analytics.battercloud.cc'],
	'style-src': ['self', 'unsafe-inline'],
	'img-src': ['self', 'data:', 'blob:', 'https:'],
	'font-src': ['self', 'data:'],
	'connect-src': ['self', 'https:', 'https://analytics.battercloud.cc'],
	'worker-src': ['self', 'blob:'],
	'manifest-src': ['self']
};

/**
 * The policy of the built app, as the value of a header: the one SvelteKit
 * wrote into the page, with the directive a <meta> cannot carry.
 */
function builtPolicy() {
	const page = fs.readFileSync('build/index.html', 'utf8');
	const [, written] =
		/<meta http-equiv="content-security-policy" content="([^"]+)">/.exec(page) ?? [];
	if (!written) throw new Error('build/index.html holds no content security policy');
	// A script the policy refuses would leave everyone on an empty page.
	const refused = hashesOf(page).filter((hash) => !written.includes(`'${hash}'`));
	if (refused.length)
		throw new Error(`the policy refuses a script of build/index.html: ${refused}`);
	const framing = directives['frame-ancestors'].map((source) => `'${source}'`).join(' ');
	return `${written}; frame-ancestors ${framing}`;
}

/**
 * Has the build write the policy for nginx too, outside the folder it serves.
 *
 * @param {import('@sveltejs/kit').Adapter} adapter
 * @returns {import('@sveltejs/kit').Adapter}
 */
export const withNginxPolicy = (adapter) => ({
	...adapter,
	async adapt(builder) {
		await adapter.adapt(builder);
		const folder = builder.getBuildDirectory('nginx');
		builder.mkdirp(folder);
		fs.writeFileSync(path.join(folder, 'csp.conf'), `set $csp "${builtPolicy()}";\n`);
	}
});

/**
 * Has `npm run preview` send the policy with the files and the server's answers
 * too, as nginx does. SvelteKit's preview sends one with the pages only. The
 * agent sign-in, under /oauth/, states its own.
 *
 * A page is always sent whole, never answered with a 304. SvelteKit puts no
 * policy on a 304, so the one set here would go out with it: that of the built
 * page, which refuses the start script of the page the browser kept.
 *
 * @returns {import('vite').Plugin}
 */
export const policyOnFiles = () => ({
	name: 'policy-on-files',
	configurePreviewServer(server) {
		const policy = builtPolicy();
		server.middlewares.use((request, response, next) => {
			if (!request.url?.startsWith('/oauth/')) {
				response.setHeader('Content-Security-Policy', policy);
			}
			next();
		});
		// Vite runs what is returned here after its proxy, so the server's answers
		// keep their 304, and before SvelteKit's own, as long as this plugin comes
		// first in vite.config.ts.
		return () => {
			server.middlewares.use((request, _response, next) => {
				delete request.headers['if-none-match'];
				next();
			});
		};
	}
});
