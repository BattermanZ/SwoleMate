import { afterEach, describe, expect, it } from 'vitest';
import { loadAnalytics } from '$lib/analytics';

const script = () => document.querySelectorAll<HTMLScriptElement>('script[data-umami]');

afterEach(() => script().forEach((s) => s.remove()));

describe('The analytics script', () => {
	it('is told to leave out what stands after the "?" of an address', () => {
		// The address of an exercise's page holds a name the person typed.
		loadAnalytics();
		expect(script()[0].getAttribute('data-exclude-search')).toBe('true');
	});

	it('is added once', () => {
		loadAnalytics();
		loadAnalytics();
		expect(script()).toHaveLength(1);
	});
});
