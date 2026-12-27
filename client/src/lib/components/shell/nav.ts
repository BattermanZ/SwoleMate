/** Shared active-route logic for BottomNav (mobile) and SideNav (desktop). */
export function isActive(href: string, current?: string): boolean {
	if (!current) return false;
	// The page of one exercise has no entry of its own: it belongs to Progress.
	if (current === '/exercise') return href === '/progress';
	if (current === '/exercises') return href === '/more';
	if (href === '/') return current === '/';
	return current === href || current.startsWith(`${href}/`);
}
