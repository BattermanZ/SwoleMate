import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { missing } from './stand-in.mjs';

const skip = await missing(chromium, 'Google Chrome', { channel: 'chrome' });

test('set values fit beside their units, including while typing', { skip }, async (t) => {
	const entry = resolve('tools/set-entry-fixture.js');
	const [bundle] = await build({
		configFile: false,
		logLevel: 'error',
		resolve: { alias: { $lib: resolve('src/lib') } },
		plugins: [
			svelte({ configFile: false }),
			{
				name: 'set-entry-fixture',
				resolveId: (id) => (id === entry ? id : null),
				load: (id) =>
					id === entry
						? `
					import { mount } from 'svelte';
					import SetEntry from '$lib/components/today/SetEntry.svelte';
					for (const weight of [30, 100, 102.5, 102.25, 1000]) {
						for (const [perSideWeight, splitWeight] of [[false,false],[true,false],[true,true]]) {
							const exercise = { sets: [], perSideWeight, splitWeight, tracksTime: splitWeight };
							const form = { editingSetId: null, durationSeconds: 75,
								fields: { reps: 100, weight, weightLeft: weight, weightRight: weight } };
							mount(SetEntry, {target: document.body, props: { exercise, form }});
						}
					}
				`
						: null
			}
		],
		build: { write: false, lib: { entry, formats: ['es'] } }
	});
	const browser = await chromium.launch({ channel: 'chrome' });
	t.after(() => browser.close());
	const page = await browser.newPage();
	const font = readFileSync('static/fonts/onest/onest-latin.woff2').toString('base64');
	await page.addStyleTag({
		content: `
		@font-face { font-family: Onest; src: url(data:font/woff2;base64,${font}); font-weight: 100 900 }
		* { box-sizing: border-box }
		body { margin: 0 34px }
		${bundle.output.find((o) => o.fileName.endsWith('.css')).source}
	`
	});
	await page.addScriptTag({ content: bundle.output[0].code });
	await page.evaluate(() => document.fonts.ready);
	const failures = [];
	for (const editing of [false, true]) {
		if (editing)
			await page.locator('.value-button').evaluateAll((nodes) => {
				HTMLInputElement.prototype.focus = () => {};
				HTMLInputElement.prototype.select = () => {};
				nodes.forEach((n) => n.click());
			});
		for (const width of [360, 390, 430, 517, 518, 768, 1280, 1920]) {
			await page.setViewportSize({ width, height: 844 });
			assert.equal(await page.locator('.unit').count(), 20);
			assert.ok(
				await page
					.locator('.unit')
					.evaluateAll((units) =>
						units.every(
							(unit) =>
								unit.textContent === 'kg' &&
								unit.getBoundingClientRect().left >
									unit.previousElementSibling.getBoundingClientRect().right
						)
					)
			);
			assert.ok(
				await page
					.locator('.step')
					.evaluateAll((buttons) => buttons.every((button) => button.clientWidth >= 44))
			);
			const values = await page
				.locator(editing ? '.value-input' : '.value-button')
				.evaluateAll((nodes) =>
					nodes.map((node) => {
						const style = getComputedStyle(node);
						const probe = document.createElement('span');
						for (const key of [
							'fontFamily',
							'fontSize',
							'fontWeight',
							'fontVariantNumeric',
							'letterSpacing'
						])
							probe.style[key] = style[key];
						probe.style.position = 'absolute';
						const value = node.value ?? node.textContent;
						const space =
							node.getBoundingClientRect().width -
							parseFloat(style.paddingLeft) -
							parseFloat(style.paddingRight);
						probe.textContent = value;
						document.body.append(probe);
						const required = probe.getBoundingClientRect().width;
						probe.remove();
						return [node.ariaLabel, value, space - required];
					})
				);
			assert.equal(values.length, 40);
			for (const [label, value, spare] of values) {
				if (spare < 0) failures.push([width, label, value, spare]);
			}
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		}
	}
	assert.deepEqual(failures, []);
});
