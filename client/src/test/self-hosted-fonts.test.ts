import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as fontkit from 'fontkit';
import { describe, expect, it } from 'vitest';
import { directives } from '../../csp.js';

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** Every file under a folder of the client, as paths from the client's root. */
function filesUnder(folder: string): string[] {
	return readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => relative(root, join(entry.parentPath, entry.name)));
}

interface FontFace {
	family: string;
	style: string;
	weight: string;
	display: string;
	urls: string[];
	/** Inclusive code point ranges; empty when the rule covers every character. */
	ranges: [number, number][];
}

/** The `@font-face` rules of a stylesheet, or of a page's inline styles. */
function fontFaces(source: string): FontFace[] {
	const descriptor = (rule: string, name: string) =>
		(new RegExp(`${name}:\\s*([^;]+);`).exec(rule)?.[1] ?? '').trim().replace(/^['"]|['"]$/g, '');
	return [...source.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, rule]) => ({
		family: descriptor(rule, 'font-family'),
		style: descriptor(rule, 'font-style'),
		weight: descriptor(rule, 'font-weight'),
		display: descriptor(rule, 'font-display'),
		urls: [...rule.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]),
		ranges: [
			...descriptor(rule, 'unicode-range').matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/gi)
		].map(([, from, to]) => [parseInt(from, 16), parseInt(to ?? from, 16)])
	}));
}

describe('the app serves its own fonts', () => {
	it('declares Onest for weights 400 to 900 and Instrument Serif italic, swapping in when loaded', () => {
		const faces = fontFaces(read('src/fonts.css'));
		const onest = faces.filter((f) => f.family === 'Onest');
		const serif = faces.filter((f) => f.family === 'Instrument Serif');

		expect(onest.length).toBeGreaterThan(0);
		for (const face of onest) {
			expect(face).toMatchObject({ style: 'normal', weight: '400 900', display: 'swap' });
		}
		expect(serif.length).toBeGreaterThan(0);
		for (const face of serif) {
			expect(face).toMatchObject({ style: 'italic', weight: '400', display: 'swap' });
		}
	});

	it('points every font rule at a file the client ships', () => {
		for (const source of ['src/fonts.css', 'static/logo-preview.html']) {
			const urls = fontFaces(read(source)).flatMap((f) => f.urls);
			expect(urls.length, source).toBeGreaterThan(0);
			for (const url of urls) {
				expect(url, source).toMatch(/^\/fonts\/[a-z-]+\/[a-z-]+\.woff2$/);
				expect(existsSync(join(root, 'static', url)), `${source}: ${url}`).toBe(true);
			}
		}
	});

	it('draws the symbols the screens use in Onest, at every weight they use', () => {
		const onest = fontFaces(read('src/fonts.css'))
			.filter((f) => f.family === 'Onest')
			.map((face) => ({
				face,
				font: fontkit.create(readFileSync(join(root, 'static', face.urls[0])))
			}));

		for (const { face, font } of onest) {
			expect(font.familyName, face.urls[0]).toBe('Onest');
			expect(font.variationAxes.wght.min, face.urls[0]).toBeLessThanOrEqual(400);
			expect(font.variationAxes.wght.max, face.urls[0]).toBeGreaterThanOrEqual(900);
		}
		// Outside plain latin, the screens show five characters that Onest draws:
		// back, forward, "sync again", "about equal" and the tick.
		const beyondLatin = ['←', '→', '↻', '≈', '✓'];
		const latin = ['A', 'é', '·', '—', '×', '−'];
		for (const symbol of [...beyondLatin, ...latin]) {
			const codePoint = symbol.codePointAt(0)!;
			const drawnBy = onest.filter(
				({ face, font }) =>
					face.ranges.some(([from, to]) => from <= codePoint && codePoint <= to) &&
					font.hasGlyphForCodePoint(codePoint)
			);
			expect(drawnBy.length, `no shipped Onest file draws ${symbol}`).toBeGreaterThan(0);
		}
	});

	it("keeps each font's licence beside it", () => {
		const fonts = [...filesUnder('static/fonts'), ...filesUnder('scripts/fonts')].filter((path) =>
			/\.(woff2|ttf)$/.test(path)
		);
		expect(fonts).toContain('static/fonts/onest/onest-latin.woff2');
		expect(fonts).toContain('scripts/fonts/Onest-ExtraBold.ttf');

		for (const font of fonts) {
			const licence = join(font, '..', 'OFL.txt');
			expect(existsSync(join(root, licence)), `${font} has no licence beside it`).toBe(true);
			const family = fontkit.create(readFileSync(join(root, font))).familyName;
			const text = read(licence);
			expect(text, licence).toContain('SIL OPEN FONT LICENSE Version 1.1');
			expect(text, licence).toContain(`The ${family} Project Authors`);
		}
	});

	it('fetches the font every page needs ahead of the stylesheet, from the same file', () => {
		const preloads = [...read('src/app.html').matchAll(/<link\s[^>]*rel="preload"[^>]*>/g)].map(
			([tag]) => tag
		);
		const onestLatin = fontFaces(read('src/fonts.css')).find(
			(f) => f.family === 'Onest' && f.urls[0].includes('latin')
		);

		expect(preloads).toHaveLength(1);
		expect(preloads[0]).toContain(`href="%sveltekit.assets%${onestLatin?.urls[0]}"`);
		expect(preloads[0]).toContain('as="font"');
		expect(preloads[0]).toContain('type="font/woff2"');
		// A font fetch is always anonymous: without this the browser fetches twice.
		expect(preloads[0]).toContain('crossorigin');
	});

	it("names Google's font servers nowhere, and loads no style, font or hint from another address", () => {
		const sources = [...filesUnder('src'), ...filesUnder('static')].filter(
			(path) => /\.(html|css|svelte|ts|js|json)$/.test(path) && !path.startsWith('src/test/')
		);
		expect(sources).toContain('src/app.html');

		const namingGoogle = sources.filter((path) =>
			/fonts\.(googleapis|gstatic)\.com/.test(read(path))
		);
		expect(namingGoogle).toEqual([]);

		// A <link> (stylesheet, preload, preconnect), a url() or an @import that
		// leaves the app's own address, whoever's server it names.
		const elsewhere =
			/<link\b[^>]*\bhref=["'](?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\/|@import\s+(?:url\(\s*)?["'](?:https?:)?\/\//;
		const loadingElsewhere = sources.filter((path) => elsewhere.test(read(path)));
		expect(loadingElsewhere).toEqual([]);
	});

	it('leaves the content security policy as strict as it was for fonts and styles', () => {
		// Every directive about fonts or styles, the narrower ones included
		// (style-src-elem would override style-src for stylesheets). csp.js is the
		// only place that writes the policy (tools/csp.test.mjs).
		const fontsAndStyles = Object.entries(directives).filter(([name]) =>
			/^(font|style)-src/.test(name)
		);

		expect(fontsAndStyles).toEqual([
			['style-src', ['self', 'unsafe-inline']],
			['font-src', ['self', 'data:']]
		]);
	});
});
