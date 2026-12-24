/**
 * User-facing release notes, newest first. The entry of the next version is
 * written as its changes land; the app shows no entry above its own version.
 * Keep the wording plain and friendly: these are read by people, not
 * developers.
 */
export interface ChangelogEntry {
	/** semver, e.g. "3.2.0" */
	version: string;
	/**
	 * ISO date, e.g. "2026-06-25". Empty until `just release-prepare` sets it;
	 * a test fails a release that leaves it empty.
	 */
	date: string;
	/** short headline, settled when the version is released */
	title: string;
	/** new features, in plain language. Omit if there are none. */
	features?: string[];
	/** bug fixes, in plain language. Omit if there are none. */
	fixes?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
	{
		version: '3.4.0',
		date: '',
		title: 'Fonts that come with the app',
		fixes: [
			'The app now carries its own fonts. Text looks the same with no connection, and opening the app no longer asks Google for anything.',
			"A page no longer stays blank when Google's font server does not answer.",
			'When the page reloads in the middle of an exercise, the next set keeps the reps and weight you just logged. It used to go back to 12 reps and 0 kg.',
			'Correcting a set you already logged no longer puts the next one back to 12 reps and 0 kg.',
			'Switching to a weight per side, or to left and right apart, also converts the weight of the next set.',
			'Sessions the app closed by itself count in Progress again. They were missing from the number of sessions and from the average length.',
			'A session the app closes by itself now ends at the last thing you logged, not 30 minutes later. The ones already closed that way are corrected, and keep their "Auto-closed" label.',
			'History and Progress show the same number of sessions and the same average length.'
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
