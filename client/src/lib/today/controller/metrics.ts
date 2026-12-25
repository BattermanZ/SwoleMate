import type { UiSession } from '$lib/today/types';

/**
 * The time since the session started, as the strip shows it: 14:00, and
 * 1:05:09 from the first hour on.
 */
export function calculateElapsedClock(nowMs: number, session: UiSession | null): string {
	if (!session) return '';
	const seconds = Math.max(0, Math.floor((nowMs - new Date(session.startedAt).getTime()) / 1000));
	const pad = (n: number) => String(n).padStart(2, '0');
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor(seconds / 60) % 60;
	if (hours === 0) return `${minutes}:${pad(seconds % 60)}`;
	return `${hours}:${pad(minutes)}:${pad(seconds % 60)}`;
}

export function calculateTotalSets(session: UiSession | null): number {
	if (!session) return 0;
	return session.exercises.reduce((count, e) => count + e.sets.length, 0);
}
