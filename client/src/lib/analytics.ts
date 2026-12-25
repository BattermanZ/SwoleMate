/** Adds the analytics script to the page, once. */
export function loadAnalytics(): void {
	if (document.querySelector('script[data-umami]')) return;
	const s = document.createElement('script');
	s.src = 'https://analytics.battercloud.cc/script.js';
	s.defer = true;
	s.dataset.websiteId = '55c688cf-5605-48ae-b3ae-2a6a9f342c51';
	s.dataset.umami = 'true';
	// The address of an exercise's page holds a name the person typed: what
	// stands after the "?" of an address stays here.
	s.dataset.excludeSearch = 'true';
	document.head.appendChild(s);
}
