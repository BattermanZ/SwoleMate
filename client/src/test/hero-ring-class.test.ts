import { render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ProgressHero from '$lib/components/progress/ProgressHero.svelte';

describe('hero ring wrappers', () => {
	it('avoids Tailwind ring utility collisions in the progress hero', () => {
		const { container } = render(ProgressHero, {
			consistencyDone: 11,
			consistencyWindow: 30,
			totalWorkouts: 42,
			perWeek: 4.2,
			avgDurationMin: 52
		});

		expect(container.querySelector('.progress-ring')).toBeInTheDocument();
		expect(container.querySelector('.ring')).not.toBeInTheDocument();
	});

	it('keeps decorative hero glows out of the pointer hit-test layer', () => {
		const source = readFileSync(
			join(process.cwd(), 'src/lib/components/ui/PageHero.svelte'),
			'utf8'
		);

		expect(source).toMatch(/\.hero::before\s*\{[^}]*pointer-events:\s*none;/s);
		expect(source).toMatch(/\.hero::after\s*\{[^}]*pointer-events:\s*none;/s);
	});
});
