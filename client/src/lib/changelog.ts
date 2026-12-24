/**
 * User-facing release notes, newest first. Hand-edited at release time. Keep
 * the wording plain and friendly — these are read by people, not developers.
 */
export interface ChangelogEntry {
	/** semver, e.g. "3.2.0" */
	version: string;
	/** ISO date, e.g. "2026-06-25" */
	date: string;
	/** short headline */
	title: string;
	/** new features, in plain language. Omit if there are none. */
	features?: string[];
	/** bug fixes, in plain language. Omit if there are none. */
	fixes?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
	{
		version: '3.4.0',
		// Not released yet: the release sets the date and the final headline. The
		// app shows no entry above its own version, and a test fails a release
		// that leaves the date empty.
		date: '',
		title: 'Fonts that come with the app',
		fixes: [
			'The app now carries its own fonts. Text looks the same with no connection, and opening the app no longer asks Google for anything.',
			"A page no longer stays blank when Google's font server does not answer."
		]
	},
	{
		version: '3.2.0',
		date: '2026-06-25',
		title: 'Your training calendar, now on mobile',
		features: [
			'See your whole year on your phone — the training calendar is now in the Progress tab on mobile. Swipe across it to look back through earlier months.'
		],
		fixes: ['The rest-timer chime no longer interrupts your music or podcasts.']
	}
];
