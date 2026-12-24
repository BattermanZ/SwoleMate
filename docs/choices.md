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

## What is logged in a session after the app closed it does not move its end

- **What you see:** you start a session and log the first set more than 30 minutes later, or the phone is offline while you train. The app has closed the session by then. The sets are saved in it, but its end stays where the app put it: at the start when nothing had reached the server, so the session shows "—m" and is not counted until you end it yourself or correct its times in History. Before, such a session showed 30 minutes.
- **Chosen:** leave the end alone. A set carries no time of its own, so the only clock for "the last thing logged" would be the moment the server received it, which can be a day late. #23 gives a set its own time and decides what moves a session's end.
- **Other option:** move the end to the moment each later write arrives, which makes a session days long when a phone sends its sets late, or when an agent corrects an old session.
- **Ticket:** #22, handed to #23.
