# Choices made while the owner was away

Each entry is something a ticket session chose alone that changes what a figure or a screen means. The owner reads this list when the work goes live and says yes or no to each.

An entry has four lines: what the owner sees, what was chosen, what the other option was, and the ticket.

<!-- Add entries below, newest last. -->

## Letters from other alphabets show in the device's font

- **What you see:** a name or a note typed with a letter from outside the Western European alphabets (ł, ő, Cyrillic, Vietnamese) shows that letter in the phone's own font, next to Onest. Everything else looks as before.
- **Chosen:** the app carries the character sets its screens and its data use: Onest latin, math and symbols, and Instrument Serif italic latin, 99.5 kB in all. Of the 4,576 text values in the copy of 24 December 2026, none holds a letter from another alphabet.
- **Other option:** also carry Onest's latin-ext, vietnamese and two cyrillic sets and Instrument Serif's latin-ext italic, 79.7 kB more, kept on every phone.
- **Ticket:** #20.

## Every page still loads the analytics script

- **What you see:** nothing on screen. On every page, the built app still fetches one script from `analytics.battercloud.cc`, as it did before.
- **Chosen:** #20 removed every request to Google's font servers and left the analytics script alone. Its first acceptance box asked for no request to any other address than the app's, and was narrowed to leave that script out.
- **Other option:** remove the analytics script, or serve it from the app's own address, so that a page asks nothing of any other address.
- **Ticket:** #20.

## The next set after a correction or a removal

- **What you see:** you correct a set you already logged, or remove one, and the fields for the next set stay as they were. Once you leave Today and come back, reload, or open the session on another device, they show the last set in the list: the corrected values if it was that set, or the first set of last time if none is left.
- **Chosen:** a correction never moves the fields under your fingers, and nothing but the logged sets is kept for a reload.
- **Other option:** move the fields to the corrected values at once, so that a reload never changes them.
- **Ticket:** #25.

## A session with nothing logged does not count

- **What you see:** Progress and History show the same number of sessions and the same average length, in whole minutes. A session the app closed by itself with nothing logged after its start, and the session that is still running, are in none of these figures: History's "Total", "Avg duration" and "Last 30d", and Progress's total, average, sessions per month, calendar, and the session count and training minutes of the 7-day and 30-day cards. History still lists them, the closed one with its "Auto-closed" label and "—m" for its length, so "Total" can be lower than the number of rows under it. Sorted by length they come last. Today's "Past 2 sessions" skips them too.
- **Chosen:** a session counts once it has ended with a length above zero. A session closed with nothing logged ends when it started, so it has no length. On the copy of 24 December 2026 that is 2 of the 27 auto-closed sessions, and no session was running. Before, History counted every session, and Progress left those with no length out of its total and average but counted them per month and in the two cards. History's "Last 30d" now starts where Progress's 30 days start, at midnight 29 days ago. The two cards still add up the sets, reps and volume of every session in the period, the running one included: what was logged is never left out.
- **Other option:** count every ended session, the empty ones as sessions of 0 minutes, which pulls the average length down.
- **Ticket:** #22.

## An auto-closed session with exercises but no last activity ends at its last exercise

- **What you see:** 1 of the 27 auto-closed sessions of the copy of 24 December 2026 keeps a length, and stays in the session count, where the rule alone would give it none.
- **Chosen:** the app closed that session before it kept the time of the last thing logged, and filled that time with the session's start, yet the session holds exercises. An old auto-closed session whose last activity gives it no length ends at the latest time one of its exercises carries. The correction of old sessions is the only place that does this.
- **Other option:** end it at its start like a session with nothing logged, so that it does not count.
- **Ticket:** #22.

## "End session" tapped long after the last thing logged

- **What you see:** you tap "End session" more than 30 minutes after the last set you logged or the last exercise you added. The session ends at that last thing, not at the tap, and shows "Auto-closed". The feedback and the notes you enter are kept. A session that already has its end keeps it. An end that lies before the session's start is treated the same way.
- **Chosen:** an end given by hand counts when it comes within the inactivity limit of the last thing logged, the limit after which the app closes a session by itself. Later than that it is not when the training ended. This is the path that made the session of 3,255 minutes: its exercises stop 55 minutes in, and "End session" wrote its end two days later. The agent door's `end_workout` follows the same rule and says in its answer when the end was not taken. `update_workout_times` states a session's times as given: an agent can still give a session any length in the past.
- **Other option:** keep taking the moment of the tap as the end, or refuse the tap and make the person start over.
- **Ticket:** #23.

## The sessions that already got a late end

- **What you see:** the session of 3,255 minutes shows 55 minutes and the label "Auto-closed". On the copy of 24 December 2026 it is the only one of 154 sessions that changes, and the longest session after it is 252 minutes.
- **Chosen:** the update corrects an old session only when three things hold. It is longer than 6 hours. "End session" wrote its end. Its rows show where the logging stopped: it holds no exercise at all, or the times of its exercises, followed from the start, reach a pause of more than 2 hours that lies more than 2 hours before the end. It then ends where that pause begins. The sets of old sessions carry no time, so the times of the exercises are all there is to read, and they are too thin to shorten a session of ordinary length. A session whose times were set through the agent door is left as stated. The update makes a backup first.
- **Other option:** leave it as it is, since no screen edits a session's times. Or correct every old session ended more than 30 minutes after its last exercise, which would also cut real sessions that ended with a long stretch of nothing marked done.
- **Ticket:** #23.

## What is logged after the app closed a session

- **What you see:** the app closed your session after 30 minutes with nothing logged. You log a set or add an exercise within 2 hours of the last thing logged, from a Today page that still shows the session. The session runs again and ends at what you log. If you had started another session meanwhile, the first one stays closed and its end moves to what you logged. Sets your phone sends late because it had no connection keep the time you logged them, and the session ends at the last of them. Something logged more than 2 hours after the last thing is saved in the session and no longer changes when it ended. That includes a session started and left empty for more than 2 hours: what is then logged in it from a page left open is saved, and the session keeps no length.
- **Chosen:** 2 hours as the longest pause inside one training. Before, nothing logged after the close moved the end, so such a session showed "—m" and was not counted (#22 left that to this ticket). When Today is opened again after the app closed the session, it still shows no session: bringing the session back there is a ticket of its own, #55.
- **Other option:** never move the end after the app closed the session; or always move it, which makes a session two days long when someone logs into a page left open; or another length for the pause.
- **Ticket:** #23, replacing the entry #22 wrote here.

## What counts as "the last thing logged"

- **What you see:** a session's last activity is the time of its last set, or of the last exercise added. Marking an exercise done, typing a note and changing a setting do not count: they no longer keep a session open, and an exercise marked done with no set logged in it adds no time to the session. Log the set, with its duration, and the time counts.
- **Chosen:** a set carries the time it was logged on the phone, and that time, never the moment the server received something, decides the last activity. "End session" on an old page first ends the exercises still open, so the end of an exercise cannot count, or the late tap would count again.
- **Other option:** also count the end of an exercise, a note and a setting, with the time the server received them.
- **Ticket:** #23.

## A phone whose clock runs ahead

- **What you see:** a set, a new exercise or "Start session" whose time lies more than 5 minutes in the future is refused with "Check the clock of this device". A session logged offline with such a clock is sent once the server's clock has passed its times.
- **Chosen:** the ticket asked for a set's time in the future to be refused. The start of a session and of an exercise are refused too, so that the person hears of it at "Start session" and not after starting a session whose sets are all refused. The 5 minutes allow for a clock that runs a little ahead. "End session" with a clock ahead is not refused: its end is brought back to the server's clock.
- **Other option:** accept every time as before, or refuse only the sets.
- **Ticket:** #23.
