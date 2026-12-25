/**
 * After an arrow moved a line of a list, the keyboard goes back to the arrow
 * that was pressed, on the line where it stands now. At the end of the list
 * that arrow switches off, and the other one of the line takes over. The line
 * carries `data-entry`, its arrows `data-move`.
 */
export function focusArrow(lineId: string, by: -1 | 1): void {
	const line = Array.from(document.querySelectorAll('[data-entry]')).find(
		(entry) => entry.getAttribute('data-entry') === lineId
	);
	const same = line?.querySelector<HTMLButtonElement>(`[data-move="${by}"]`);
	const other = line?.querySelector<HTMLButtonElement>(`[data-move="${-by}"]`);
	(same && !same.disabled ? same : other)?.focus();
}
