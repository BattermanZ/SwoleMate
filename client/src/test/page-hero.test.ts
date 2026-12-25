import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('the heading card of a page', () => {
	it('keeps decorative hero glows out of the pointer hit-test layer', () => {
		const source = readFileSync(
			join(process.cwd(), 'src/lib/components/ui/PageHero.svelte'),
			'utf8'
		);

		expect(source).toMatch(/\.hero::before\s*\{[^}]*pointer-events:\s*none;/s);
		expect(source).toMatch(/\.hero::after\s*\{[^}]*pointer-events:\s*none;/s);
	});
});
