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
		features: [
			'Open tabs return to Today when you switch accounts in another tab. If you sign out, they return to Sign in.',
			'End a session with several exercises open in one tap. After a break, Today tells you whether you can continue the same session.',
			'Open More → Exercises to rename an exercise or merge two names and see their history together.',
			'The live session opens on the exercise you are doing. The clock, how far you are, the name of the plan and "End session" sit in one dark strip that stays at the top while you scroll.',
			'A rest timer starts by itself when you log a set or finish a hold. Add 15 seconds or skip it. When the rest is over it chimes, if the app is on your screen, and counts how long ago that was. Each exercise remembers its own rest time on all your devices: tap "Rest 1:30" under the button to change it, or to switch the timer off for that exercise.',
			'"Last time" now says how long you have been at this set: "3 sessions in a row at 30 kg × 12", or "1st session at 32,5 kg × 10, up from 30 kg × 12".',
			'Each exercise has its own page: your best set ever, whether you are going up, holding or going down, how many sessions in a row you have been at this set, a chart of the last 12 sessions, and every session with its sets and notes. Tap "History" on the exercise you are doing to open it.',
			'Progress opens on your exercises, the latest one first. Each says whether it is going up, holding or going down, with a small line of its last 12 sessions. Tap one to open its page.',
			'Overview, the other tab of Progress, holds the training calendar of the last 6 months, the last 30 days against the 30 before, your five newest bests and your sessions per month. On a computer it stands beside the list.',
			'The charts of volume, estimated one-rep max and frequency are gone from Progress.',
			'Sets of reps alone now read "14 reps" instead of "14×".',
			'A hold counts down and logs itself at zero. "Stop early and log what I held" logs the seconds you held.',
			'Exercises you marked done fold into short cards under "Done this session". "Edit" opens one again.',
			'With no session running, Today lists your last sessions, and each opens its page in History.',
			'A session started from a plan remembers it. The exercises still to come show after a reload, on your other devices, and for a session started from the Plans page.',
			'You can start from a plan with no connection. Your phone keeps the plans it loaded the last time Today was open with one.',
			'Plans has a new editor, the same for a new plan and an existing one. Each exercise is one line that opens when you tap it. Drag the handle or use the arrows to change the order.',
			'A plan you are writing is kept on your phone until you save or discard it. It is still there after a reload, a closed browser or a lost connection.',
			'The list of plans says how many exercises each one has, and how often and when you last used it.',
			'"Merge plans" makes one plan out of two or more. Pick them, put them in order, and see how many exercises that makes out of the 64 a plan can hold. The plans you pick stay as they are.',
			'"Save as template" on a session in History is now "Save as plan". It opens the editor on a plan with the exercises of that session. "Duplicate" on a plan does the same with a copy. Neither is in your list before you save it.',
			'History starts with your sessions, month by month. The three tiles became one line, and the date range, how it felt and the sort order sit behind one "Filters" button that says how many are on.',
			'The search in History also looks in the names of your exercises, the notes on them and the names of your plans. A session started from a plan shows the name of the plan.',
			'In a session, tap the name of an exercise to open its page.',
			'"Edit times" on a session corrects when it started and ended. Every figure follows. On a session the app closed by itself, the text says where it ends and why.'
		],
		fixes: [
			'Today shows renamed exercises right away. Long names keep their rest times, and exercises called . or .. show your previous session and standing.',
			'On narrow phones, set fields stack so the weight stays clear of “kg” while you type.',
			'Today keeps “Last time” when you reload offline. Reconnecting keeps your hold running and your unfinished note in place.',
			'Editing or removing a set keeps the other sets, even on a slow connection. Turning Weight off and back on keeps the weights you logged.',
			'A plan that cannot be saved says why, next to the field: which exercise, and what is missing. A plan needs at least one exercise, and "per side" needs weight. A half-filled setting is no longer dropped without a word.',
			'A note of several lines keeps its words apart when you edit it in a plan.',
			'A plan you have open in two places is no longer overwritten by the older one. The second save is held back and says the plan was changed. You choose whether to save yours over it.',
			'The star on a set now marks a real best: the heaviest set, then the most reps at that weight, or the longest hold. It used to follow an estimate, which could star a lighter set.',
			'"Last time" follows a session whose times you changed: it shows the session that was the latest, not the one you logged the latest.',
			'"Last 30 days" in the filters of History starts at the same moment as the figure at the top, and a custom range keeps the last hour of the day the clock goes back.',
			'History says so when it cannot load, with "Try again", where it used to say that you had no workouts. After a short loss of connection it loads by itself, and it no longer opens without the session you just ended.',
			'"Last time" no longer shows a session where you added the exercise and logged nothing. It shows the last one where you did a set.',
			'"Bench press" and "bench Press" are one exercise everywhere. Names that differ only by capitals, or by a space at the end, no longer split your history.',
			'Starting from the Plans page no longer creates every exercise at once. An exercise you skip leaves nothing behind in History or Progress.',
			'The app now carries its own fonts. Text looks the same with no connection, and opening the app no longer asks Google for anything.',
			"A page no longer stays blank when Google's font server does not answer.",
			'Connecting an AI agent to your account no longer stops at "Approve and Continue" in Chrome.',
			'An AI agent can save a plan with long notes in every exercise.',
			'When the page reloads in the middle of an exercise, the next set keeps the reps and weight you just logged. It used to go back to 12 reps and 0 kg.',
			'Correcting a set you already logged no longer puts the next one back to 12 reps and 0 kg.',
			'Switching to a weight per side, or to left and right apart, also converts the weight of the next set.',
			'Sessions the app closed by itself count in Progress again. They were missing from the number of sessions and from the average length.',
			'A session the app closes by itself now ends at the last thing you logged, not 30 minutes later. The ones already closed that way are corrected, and keep their "Auto-closed" label.',
			'History and Progress show the same number of sessions and the same average length.',
			'Tapping "End session" long after you stopped no longer makes a session hours or days long. It ends at the last thing you logged. Sessions that already got such a late end are corrected, and show "Auto-closed".',
			'Sets logged without a connection keep the time you logged them. A session sent hours later is as long as your training, not as long as the wait.',
			'When the app has closed your session and you log again within two hours from the page that still shows it, the session carries on.',
			'Marking an exercise done or typing a note no longer keeps a session open. Only a set you log or an exercise you add does.',
			'A phone whose clock runs more than five minutes ahead is told so when it starts a session or logs a set.',
			'An exercise with a percent sign in its name, such as "Tempo 50%50", has its "Last time" again.',
			'A name or a note with accents, or in another alphabet, can be as long as any other. It used to be refused as too long before it reached the limit.',
			'"Duplicate" on a plan with a very long name shortens the name of the copy, so that you can save it as it is.',
			'After an update, an address the app does not know no longer loads the page again and again. It says "404 Not Found".',
			'The app opens with no connection in three cases where it did not: after you signed out and in again, after a page that failed to load, and on a page you had not opened yet since an update.',
			'Restoring a backup that this version cannot use no longer breaks the app or empties it. Nothing is changed, and the page says why.'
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
