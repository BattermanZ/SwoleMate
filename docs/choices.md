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

- **What you see:** Progress and History show the same number of sessions and the same average length, in whole minutes. A session the app closed by itself with nothing logged after its start, and the session that is still running, are in none of these figures: the line at the top of History, and Progress's total, average, sessions per month, calendar, and the sessions and time of its last 30 days. History still lists them, the closed one with its "Auto-closed" label and "no length", so the number of sessions at the top can be lower than the number of rows under it. Sorted by length they come last. Today's "Past 2 sessions" skips them too.
- **Chosen:** a session counts once it has ended with a length above zero. A session closed with nothing logged ends when it started, so it has no length. On the copy of 24 December 2026 that is 2 of the 27 auto-closed sessions, and no session was running. Before, History counted every session, and Progress left those with no length out of its total and average but counted them per month and in the two cards. History's last 30 days now start where Progress's 30 days start, at midnight 29 days ago. The number of sets still adds up every session in the period, the running one included: what was logged is never left out.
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

## Starting from a plan with no connection

- **What you see:** "Use a plan" on Today works with no connection. It lists the plans your phone loaded the last time Today was open with a connection, and a session started from one shows its next exercises as usual. When the phone holds no plan, the list says "No plans on this device yet. They load the next time Today opens with a connection." A plan saved on another device since then, and one the phone never loaded, give "This plan is not on this device yet. Connect to start from it." The session goes to the server with the plan as the phone held it at the start, even if the plan was changed or deleted meanwhile. One thing differs for a plan deleted before the session is sent: the session keeps the plan's name and exercises but no longer its link to the plan. "Use" on the Plans page stays switched off with no connection, like the page's other buttons.
- **Chosen:** the ticket said that starting from a plan with no connection "keeps working as it does today". It did not exist: the button was switched off in offline mode, and the list and the plan were both fetched from the server. Its acceptance box asks for it, so it is built. Today takes a copy of every plan of the account each time it opens with a connection, fetches again only the plans saved since, and drops the copy at sign-out.
- **Other option:** leave "Use a plan" switched off with no connection, as before, and start an empty session instead.
- **Ticket:** #26.

## What counts as an exercise of the plan being done

- **What you see:** the list "Next in" or "Rest of" the plan on Today holds the exercises of the plan that are not in the session yet, in the plan's order. An exercise you add by hand, through the search or the chips under it, counts when it has the name of a planned one: that one leaves the list. Before, only a tap in the list itself took it out. Remove the exercise from the session and it is back in the list. A plan that holds the same exercise twice shows it until it is in the session twice. A session that was running when this version arrived loses its list once: the list used to live in the phone's storage and is no longer read.
- **Chosen:** nothing is stored about what is left. It is worked out from the copy of the plan the session keeps and from the exercises in the session, so a reload and another device show the same. Names are compared by the one rule for names of #27: capitals and spaces at the ends make no difference.
- **Other option:** remember each tap in the list on the server, so that only a tap takes an exercise out and a removed one stays out.
- **Ticket:** #26.

## A session an agent starts from a plan

- **What you see:** you ask an agent to start a session from a plan. Today then shows the session with the plan's exercises as next ones, none of them created yet, exactly as when you start it yourself. Before, the agent's session held every exercise of the plan at once, each with no set, and the ones you skipped stayed in History with nothing logged.
- **Chosen:** the agent door starts a session the same way as Today and the Plans page. Its tool answers as before, the session keeps the plan, and `get_workout` shows the plan under `plan`. An agent that logs sets adds each exercise first with `add_exercise`, which the tool's description now says. The door has no tool to remove an exercise, so an exercise it created for nothing could never be taken back.
- **Other option:** let the agent door keep creating every exercise at once, so that an agent can fill in sets without adding the exercises first.
- **Ticket:** #26.

## Starting from a plan while another session runs

- **What you see:** you pick a plan on Today while a session is still running that this screen does not show, started on another device. The start is refused with "You already have an active session. End or cancel it before starting a new one.", and Today then shows that session. Before, Today's picker started a second session beside it, while the Plans page already refused. "Start session", without a plan, still starts one as before.
- **Chosen:** Today's picker and the Plans page start a session the same way, as the ticket asks, so both answer the same when a session already runs.
- **Other option:** keep letting Today's picker start a second running session.
- **Ticket:** #26.

## When two names are the same exercise

- **What you see:** "Bench press", "bench Press" and " Bench press " are one exercise everywhere: one line in the list you pick from, one "Last time", one count of sessions, one page in Progress, one tick in the plan's list. It shows under the spelling you used most recently, in the list you pick from, in Progress and in the records Progress lists. A session of the past keeps the spelling it was logged with on its own page in History. "Bench  press" with two spaces inside, and "Benchpress", stay other exercises until you merge them.
- **Chosen:** two names are the same when they differ only by capitals or by spaces at the ends, as the ticket says. The rule stands once on the server (`server/src/exercise_names.rs`) and once in the app (`client/src/lib/exercises/names.ts`), and one file of cases holds both to the same answers. Nothing is stored and nothing is rewritten: a query first asks which spellings the account holds for the exercise. "Spaces at the ends" are what Unicode calls white space, and the invisible mark pasted text can start with, the same characters on both sides.
- **Other option:** also fold spaces inside a name, or accents. That would join names nobody asked to join, and joining is what Merge is for.
- **Ticket:** #27.

## Which sessions and sets the best-set rule looks at

- **What you see:** the line under "Last time", and the star on a set, come from one rule: with weight the heaviest set, then the most reps at that weight; without weight the most reps; for a hold the longest time. These cases were open and are decided as the ticket suggested.
  - A session where the exercise got no set is not a session of it. It neither counts nor breaks "3 sessions in a row".
  - Only a session that counts is counted, by the one rule for that (`workout_facts`): one still running, on this device or another, and one that ended with no length are not earlier sessions.
  - "Last time" above the line reads the same sessions: the latest one that counts and in which the exercise got a set, with the sets of every turn of it. Before, it could show a session where the exercise had been added and nothing logged.
  - The same exercise twice in one session is one exercise with all its sets.
  - A weight per side counts double and left plus right count together when sets are compared. The line shows the set as you logged it: "12 kg/side × 10", "14/16 kg × 8".
  - An exercise that counts reps and time together is compared by weight, then reps, then time.
  - When an exercise changed what it tracks, it is judged by what its latest session tracked. A session that lacks one of those measures is left out: it neither counts nor breaks the row. The star of the session now running is judged by what the exercise tracks now.
  - An exercise from before the app stored what it tracks is read from its sets: a set with a time makes it a hold, and weight always counts.
  - A weight of zero is left out of the line: "15 reps", not "0 kg × 15".
- **Chosen:** as above. The server works it out in `server/src/best_set.rs` and `server/src/exercise_standing.rs`, and the app only words the answer.
- **Other option:** for a changed exercise, compare every session by whatever it tracked at the time. A row of sessions would then mix kilos with seconds.
- **Ticket:** #27.

## The line about how long you have been at this set

- **What you see:** "3 sessions in a row at 30 kg × 12" when the last sessions ended on the same best set. "1st session at 32,5 kg × 10, up from 30 kg × 12" when the last one was the first at its set, with "down from" when it went down. "Done once so far, at 30 kg × 12" after a single session. "First time. Nothing to compare with yet." before any. A fifth wording covers a case the ticket did not list: "1st session at 5 kg × 10", with nothing after it, when the exercise changed what it tracks and no earlier session can be compared. A hold reads "at 1:15", and "at 0:45" under a minute, as the prototype writes times. The session now running is never counted. With no connection the line is not shown. It comes when the connection is back, also for a session started without one, and it is asked again after "Sync now" has sent an earlier session.
- **Chosen:** two sessions are "the same" when their best sets tie under the rule, so 30 kg × 12 after 30 kg × 12 is the same whatever the other sets were. The app keeps no copy of the answer between visits.
- **Other option:** count on the phone from the sessions it holds. It holds only the last few, so the count would stop short.
- **Ticket:** #27.

## The star on a set

- **What you see:** one set of an exercise in progress can carry the star: its best set, when that set beats the best set of every earlier session under the rule above. When a later set does better still, the star moves to it. When two sets tie, the first keeps it. Each card is judged alone, so the same exercise open twice can show a star on each card. An exercise done for the first time gets no star, since nothing was beaten. The estimated one-rep max no longer decides it: 60 kg × 12 after a best of 62,5 kg × 5 is not a record, and 62,5 kg × 6 is.
- **Chosen:** the server sends the numbers to beat and the phone compares each set with them, so a set logged with no connection is starred at once when the numbers were loaded before.
- **Other option:** ask the server after every set. A set logged with no connection would then never show its star.
- **Ticket:** #27.

## More than one exercise in progress

- **What you see:** the prototype closes the exercise in progress when you open another. Today lets you keep several open, for supersets, and that stays: every exercise in progress is a full card, the one opened last on top. "2 of 5 exercises" in the strip counts the ones marked done, out of those in the session plus those still to come in the plan.
- **Chosen:** keep what a session can do today, as the ticket asks.
- **Other option:** mark the open exercise done when another opens, as drawn.
- **Ticket:** #27.

## A finished exercise, and the folded part of the card

- **What you see:** an exercise marked done is a short card with its sets under "Done this session", the one finished last on top, with an "Edit" button the prototype does not draw. "Edit" opens the full card again, and "Done editing" folds it. On the card in progress, the things used once per exercise sit folded under "Mark done", in "Settings and sets": the equipment settings, what the exercise tracks, weight per side and left and right apart, the list of logged sets with "Edit" and "Remove", and "Remove this exercise". A setting such as a seat height still shows on the folded line.
- **Chosen:** the prototype draws none of these, and a session must still be able to do all of them. Folding them keeps the first screen down to "Log set", which the ticket asks for.
- **Other option:** a separate settings page per exercise.
- **Ticket:** #27.

## A hold

- **What you see:** an exercise that tracks time gets "Hold for" and "Start hold". The countdown logs the set at zero and plays the chime if your setting has it on. "Stop early and log what I held" logs the seconds held, without the chime. The time stored for the set is the moment the hold ended. Under the button, "Log 1:15 without the countdown" logs the length as it stands, for a hold you timed yourself. The countdown has no pause any more: a paused hold is not a hold. It has no "Close" either, as in the prototype: a hold started by mistake is stopped early, and its set removed under "Settings and sets". While a hold counts down, "Mark done", the correction of a logged set and the "Time" switch of that card are off, because each would end the hold with nothing logged. Ending the session during a hold drops the hold.
- **Chosen:** the quiet link keeps what the old screen could do, typing a length and logging it. A hold stopped in its first second logs one second. A length can be typed as "1:15", as "75", or as "1.15" on a phone whose number keys have no colon.
- **Other option:** countdown only, as drawn.
- **Ticket:** #27.

## The strip's clock, and where "Cancel session" went

- **What you see:** the strip's clock counts every second, "14:05", and "1:02:07" from the first hour on. Total kilos and the ring of the old hero are gone from the live session. "Cancel session" is a quiet link at the bottom of the page, under the session note. It works as before: one tap, with or without anything logged.
- **Chosen:** the prototype draws no way to cancel, and the ticket keeps it. The bottom of the page keeps it away from "End session".
- **Other option:** put "Cancel session" inside the dialog that "End session" opens.
- **Ticket:** #27.

## The last sessions on Today

- **What you see:** with no session running, Today lists your last two sessions under "Past 2 sessions", each a link to its page in History. During a session that panel is gone. The chips under "Add another exercise…" offer up to five exercises of those sessions that are neither in the session nor still to come in the plan, and adding one still brings its settings from last time.
- **Chosen:** as the prototype draws both pages.
- **Other option:** keep the panel during a session, below the card.
- **Ticket:** #27.

## Kilos with a comma, and times as a clock

- **What you see:** half kilos are written with a comma, "62,5 kg", in the fields, the set pills and the line. A hold under a minute is written "0:45", where a pill used to say "45s". The set pills of a session's page in History and of an exercise's page in Progress are the same pills, so they show both too. A weight typed with a point is still accepted.
- **Chosen:** the prototype writes kilos and times this way on the live session.
- **Other option:** keep the point and "45s" outside Today, with two ways of writing one pill.
- **Ticket:** #27.

## A plan the server will not save, on the Plans page of today

- **What you see:** on the Plans page as it is today, a plan that breaks a rule is not saved, and the page says why at the top in the server's words: "Add at least one exercise.", "Exercise 2 needs a name.", "Side Plank: "Per side" needs weight.", "Dumbbell Press: "Left and right apart" needs "Per side".", "Plank: track reps or time, or both.", "Bench Press: a setting needs a name and a value. Fill it in or remove it." Several broken rules come in one message, the first eight spelled out and the rest counted ("And 3 more."). The page scrolls up to the message, because "Save template" stands at the bottom of a long page, and does the same for every other failure it reports (a start, a delete). What you typed stays, a half-filled setting included: until now the page dropped such a setting without a word and saved the rest. The messages say "Per side" and "Left and right apart", the names the new editor uses, where this page still says "Per-side" and "Split L/R". "Duplicate" and "Save as template" answer the same way for a plan or a session that breaks a rule: a session with no exercise makes no plan. Until now a plan with no exercise was saved, and "left and right apart" without "per side" was saved with "per side" switched back on. The plans you already have are untouched and still start a session. 1 of the 12 plans in the copy of 24 December 2026 breaks a rule, "per side" on an exercise that tracks no weight, and says so the next time it is saved.
- **Chosen:** the old page shows the server's messages as they come and checks nothing itself, the plan's name included. It corrects one thing: switching "Per-side" off switches "Split L/R" off with it, because that box is hidden then and the refusal would name a box you cannot see. The wording follows the prototype's "A plan that fails to save" where it has a sentence for the rule.
- **Other option:** teach the old page to mark the field each message is about. The new editor does (#34) and replaces this page.
- **Ticket:** #33.

## A plan changed somewhere else while you had it open

- **What you see:** you open a plan, it is saved from another tab, another device or by an agent, and you press "Save template". Nothing is saved and the page says "This plan was changed somewhere else after you opened it, so nothing was saved. Open it again to see it as it is now." What you typed stays on the page, but the page of today cannot save it over the newer plan: opening the plan again shows the newer one and drops what you typed. Pressing "Save template" twice for the same plan is no such change: when the first save went through and its answer was lost on the way, the second one finds the plan already as you want it and answers "Template updated.". A page that was loaded before this version and never reloaded says "This page is from an older version of SwoleMate. Reload it, then save the plan again." An agent that updates a plan without naming a version still replaces it, as before.
- **Chosen:** the older save is refused and the newer plan stays whole. The message is the server's, shown as it comes.
- **Other option:** let the last save win, as before, which loses the other one's changes without a word. What the new editor shows here, and how it keeps the draft, is #34's to choose.
- **Ticket:** #33.

## A plan changed somewhere else while you were editing it

- **What you see:** you edit a plan, and before you save it the same plan is saved from another device, another browser or by an agent. "Save plan" saves nothing and the top of the editor says: "**This plan was changed somewhere else after you started editing it.** Nothing was saved. Your version is still here, kept on this phone. The saved plan is now “Full body A”, with 6 exercises." Two buttons follow. "Save mine over it" saves your version in place of the newer one, whole. "Discard mine and show the saved plan" removes your draft and shows the plan as it now is, with "No changes". Until you choose, your draft stays on the screen and on the phone, and you can go on editing it. The editor also asks the server once when it opens on a draft kept from an earlier visit, so you see the same message before you type more. With no connection it finds out at the save. When the saved plan already holds exactly what your draft asks for, there is nothing to choose: the draft is dropped and the editor says "No changes". That is the case of a save that went through while its answer was lost.
- **Chosen:** your draft is never dropped and the newer plan is never replaced without your word. The message is the editor's own, because the server's sentence ends on "Open it again", which the editor no longer needs.
- **Other option:** show the two versions side by side and let you take parts of each. One plan is a short list, and the two buttons cover it.
- **Ticket:** #34.

## A plan deleted somewhere else while you were editing it

- **What you see:** you edit a plan and it is deleted from another device or by an agent. At "Save plan", or when the editor opens on your kept draft, the top says: "**This plan was deleted somewhere else.** What you had is kept here as a new plan. “Save plan” makes it a plan again." The header changes to "New plan", the address to the new plan's, the bar says "**Not saved yet**, kept on this phone", and "Duplicate" and "Delete plan" go away. Saving makes a new plan with what you had. It starts with no use recorded: the sessions of the deleted plan keep its name but are not counted for the new one. A plan with no draft that no longer exists shows "**This plan no longer exists.** It may have been deleted on another device." and a button back to your plans.
- **Chosen:** what you typed is worth more than the delete, so it stays, as a plan not saved yet. Nothing is created until you press "Save plan".
- **Other option:** drop the draft with the plan, and say so.
- **Ticket:** #34.

## The same account in two tabs, and one draft

- **What you see:** a browser keeps one unsaved plan per account. Two tabs open on the same plan show the same draft: what you change in one appears in the other when you come back to it, and a tab never asks about it. When one tab saves or discards the draft, the other one shows the saved plan again, or goes back to the list when the draft was a new plan. Two tabs on different plans cannot both hold unsaved work. The second tab to change something shows "You have an unsaved plan": "**Leg day**, 5 exercises, last changed 12 minutes ago. It is kept on this phone until you save or discard it." and under it "What you just changed here is on this screen only. “Resume it” leaves it behind.", with "Resume it", "Discard it and keep this one" and "Cancel". The question comes up while you type, so the keyboard starts on "Cancel". "Cancel", Escape and a tap beside the sheet change nothing: the other plan stays on the phone, your changes stay in this tab, the bar says "**Unsaved changes**, on this screen only" and the question is not asked again at every letter. You can save from there, and the other plan stays on the phone. Once the other tab saves or discards its plan, this tab's changes are kept on the phone again. "Discard it and keep this one" puts this tab's plan in the other's place, and the first tab then goes back to the saved plan or to the list. "Resume it" opens the other plan and drops what this tab changed. While a plan is "on this screen only", no message says "kept on this phone": a save that fails says "It is on this screen only: leave this page open, and save again when you are back online."
- **Chosen:** one draft, as the owner settled, and no tab writes over the other's work without the question. Tabs talk through the browser's own storage, so it works with no connection.
- **Other option:** let the last tab that typed win, which loses the other tab's work without a word.
- **Ticket:** #34.

## When an unsaved plan is kept, and when the editor asks about it

- **What you see:** a new plan is kept from the moment you start it, and the bar says "**Not saved yet**, kept on this phone". Changes to a saved plan are kept while it differs from what is saved: "**Unsaved changes**, kept on this phone". A saved plan put back as it was says "No changes" and keeps nothing. The question "You have an unsaved plan" comes when you start another plan while unsaved work is kept: from "+ New plan" ("Discard it and start a new plan"), from another plan in the list ("Discard it and open Push day") and from another plan's address typed or bookmarked ("Discard it and open this plan"). Tapping the plan your unsaved changes belong to opens it with those changes and asks nothing, and so does "+ New plan" when the unsaved plan is a new one with nothing in it. "Cancel" in the editor asks before it drops work: "Discard this plan?", "Your changes to **Full body A** will be gone for good." or "The unsaved plan **Leg day** will be gone for good.", with "Discard" and "Keep editing". With nothing to lose the button says "Close" and leaves at once. When the phone cannot keep the draft (its storage is full or switched off), the bar says "**Unsaved changes.** This phone could not keep them: save before you leave". After a save the editor stays open on the saved plan, as the owner picked, with "**Saved.**" in the bar and "Saved Full body A." for three seconds at the top.
- **Chosen:** a draft with nothing in it is no work, so it never raises the question. Signing out keeps the draft for your next sign-in on this browser, and another account never sees it.
- **Other option:** ask every time a draft exists, empty or not.
- **Ticket:** #34.

## How often a plan was used

- **What you see:** in the list, a plan says "5 exercises · used 17 times · last Sun 20 Dec", or "used once". A use is a session that counts, in History and Progress, and that kept this plan as its plan: started from it on Today or on the Plans page, or sent later from a phone that started it offline. A session still running, a cancelled one and one with nothing logged are no use. A plan no such session recorded says only "5 exercises". Sessions from before version 3.4.0 kept no plan, so every plan starts with no use shown, and "never used" would be wrong for most of them. A session keeps counting for its plan after the plan is renamed or edited. In the copy of 24 December 2026, 0 of the 12 plans show a use.
- **Chosen:** count what the sessions recorded, and say nothing where nothing was recorded.
- **Other option:** guess the past by matching the exercises of old sessions to plans.
- **Ticket:** #34.

## Adding an exercise to a plan

- **What you see:** "Add an exercise" suggests up to five names as you type, each with "logged before" or "never logged", then "Add “…” new exercise" when what you typed is no known exercise. The prototype draws "14 sessions" there. An exercise you have logged comes in as you last did it: what it tracks, per side or not, and its settings. Its note stays empty, because the note of one session is not the plan's. Any other exercise comes in tracking reps and weight. Enter adds what you typed, under the spelling already known when there is one.
- **Chosen:** two labels, because the list of names the server gives carries no count, and a count per suggestion would need a new figure for every exercise.
- **Other option:** add the number of sessions per exercise to the server's list, for the figure the prototype draws.
- **Ticket:** #34.

## "Delete plan", and a plan on its own page

- **What you see:** under a saved plan the editor has "Duplicate" and "Delete plan". "Delete plan" asks "Delete this plan?", "**Full body A** will be gone for good. Sessions started from it keep what they had.", with "Delete plan" and "Keep it". With unsaved changes the sentence adds ", with the changes you have not saved". The list of plans no longer has the old page's two columns on a wide screen with the editor beside the list: the list is the page, and a plan opens on its own page, as the prototype draws.
- **Chosen:** both buttons stay one tap away from the plan, as on the old page.
- **Other option:** put both in the list, on each row.
- **Ticket:** #34.

## What the Plans page says when there is nothing to list

- **What you see:** with no plan, the list says "No plan yet. “New plan” makes your first one." When the plans cannot be loaded it says "**Your plans could not be loaded.** Check the connection, then open this page again.", where the old page showed an empty list. "Start" is off with no connection, as before, and a start the server refuses shows the server's words above the list.
- **Chosen:** an empty list and a failed one must not look the same.
- **Other option:** list the plans the phone holds for an offline start. They can be older than the server's, and the editor would then open on a stale plan.
- **Ticket:** #34.

## What the editor shows when the server will not save a plan

- **What you see:** "Save plan" on a plan that breaks a rule saves nothing. The top of the editor says "**This plan cannot be saved yet.**" and lists each thing to fix once, in the server's words: "Add at least one exercise.", "Exercise 2 needs a name.", "Plank: "Per side" needs weight." The same thing is said again next to its field, without the exercise's name in front (""Per side" needs weight."): under the plan's name, above the list for a plan with no exercise or with more than 64, and inside the exercise's line under its name, under "It tracks", under its note or under the setting. The field gets a red edge, and a refused setting marks its empty half. A closed line with something to fix opens by itself. The bar says "**2 things to fix** before it can be saved", the number of lines listed at the top. A mark goes away when you change its field, and "Save plan" asks the server again. "Exercise 2 needs a name." names the exercise by its place, so it also goes when you move or remove a line. A rule the editor cannot place on a field is said at the top only.
- **Chosen:** the server's sentence at the top, whole, and the shorter one on the field. The editor checks no rule itself, the name included, so the page and the server cannot disagree.
- **Other option:** check the rules in the editor too and grey "Save plan" out, which needs the rules written twice.
- **Ticket:** #34.

## What the editor says when a plan cannot be loaded, saved, duplicated or deleted

- **What you see:** each of these stands at the top of the editor and leaves your draft as it was. With no connection at the save: "**The plan could not be saved: there is no connection.** It is kept on this phone. Save it again when you are back online." For any other failure of a save: "**The plan could not be saved.**", then the server's sentence when it sent one, then "It is kept on this phone." A plan that does not open: "**This plan could not be loaded.**", then the reason, with "Try again" and "Back to your plans". "**The plan could not be duplicated.**" and "**The plan could not be deleted.**", each followed by the reason, "There is no connection." when that is it. An address that names no plan says "This address names no plan." with a link back to your plans. A new plan the phone cannot keep says in the bar "**Not saved yet.** This phone could not keep it: save before you leave". A plan already deleted somewhere else when you press "Delete plan" is gone as you asked, and the editor goes back to the list without a message.
- **Chosen:** one sentence for what failed, one for where your plan is now.
- **Other option:** one general line, "Something went wrong", for all of them.
- **Ticket:** #34.

## The editor with no connection

- **What you see:** when the app is opened with no connection, the editor opens on what the phone holds, your unsaved plan, and says at the top: "**No connection.** A plan is written and saved online. What you had is kept on this phone and waits for you." The plan's name, "Add an exercise", the arrows and the handle, everything inside a line, "Duplicate", "Delete plan" and "Save plan" are switched off. A line still opens, to be read. A saved plan with no unsaved changes on the phone does not open at all: "**This plan could not be loaded.** There is no connection.", with "Try again". "Cancel" still works and still asks before it drops your work. Everything comes back on when the phone reports the connection again, without loading the app anew. A connection that drops while the editor is open locks nothing, so that a weak signal does not switch the fields off under your fingers: the save finds out, says the plan could not be saved and keeps the draft.
- **Chosen:** the owner settled that plans are not edited offline. The editor locks the plan when the app starts offline and keeps what was already typed.
- **Other option:** lock the editor the moment the connection drops as well. In a gym with a weak signal the fields would go on and off while you type.
- **Ticket:** #34.

## A save that answers after you moved on

- **What you see:** "Cancel" is switched off while a save is on its way, because a save that left cannot be called back. When you leave the editor another way before the answer comes, the plan is saved all the same: its draft is removed from the phone, you are not pulled back to the editor, and the list shows the plan the next time it loads. When you typed on while the save was on its way, the plan is saved as it was sent and what you typed after stays as "**Unsaved changes**". A refusal or a failure that answers after you left says nothing: the draft is as it was, and the next save finds out again. A new plan whose first save went through with its answer lost, sent again unchanged, is the same plan and never a second one. When that plan was changed somewhere else in between, the editor says: "**This plan was already saved, then changed somewhere else.** Your version is still here as unsaved changes. “Save plan” puts it in the place of the other one." Two cases stay imperfect, because the editor cannot know that a save whose answer was lost went through. A new plan changed before it is sent again is saved as a second plan beside the first. A saved plan changed before it is sent again is told "This plan was changed somewhere else", although the change was your own earlier save, and "Save mine over it" puts it right.
- **Chosen:** an answer changes only the plan it was sent for, and never moves you from where you are.
- **Other option:** stop you from leaving the editor until the save has answered.
- **Ticket:** #34.

## Another account signs in on the same browser while a plan is open

- **What you see:** you edit a plan in one tab, and someone signs in as another account in another tab of the same browser. "Save plan" in your tab saves nothing and says: "**Another account is signed in on this browser.** Nothing was saved. Your plan is kept on this phone: sign in again as yourself, then save it." Your draft stays, under your account, and the other account never sees it. "Delete plan" and "Duplicate" answer the same way, with "Nothing was deleted." and "Nothing was copied.", and a plan opened in that tab says "**This plan could not be loaded.** Another account is signed in on this browser."
- **Chosen:** the editor sends nothing that would be answered for another account. The same fault on the other screens of a tab left open is #66's.
- **Other option:** let the save go. It answered "This plan was deleted somewhere else", which is wrong, or it made your new plan in the other account.
- **Ticket:** #34.

## A plan from before the rules, opened in the editor

- **What you see:** a plan saved before version 3.4.0 can hold "Per side" on an exercise that tracks no weight, or "Left and right apart" without "Per side". The editor shows such an option as off, because an option under a switched-off parent is not drawn, and says "No changes". The next time you save the plan for any reason it is saved with the option off, and nothing is refused. This replaces what the entry "A plan the server will not save, on the Plans page of today" said of such a plan, that it says so the next time it is saved. In the copy of 24 December 2026 this is 1 of the 12 plans.
- **Chosen:** an option that never had an effect is dropped without a word.
- **Other option:** open the plan with the refusal already shown, for a fault you did not make and cannot see.
- **Ticket:** #34.

## When the rest countdown stops by itself

- **What you see:** the countdown ends without a tap on "Skip" when you mark its exercise done, start a hold, remove its exercise, or end, cancel or delete the session. It also ends when the server refuses the set that started it. Marking another exercise done leaves it running, so a superset keeps its rest. When the session was ended on another device, the countdown goes the next time Today asks the server.
- **Chosen:** the prototype ends it for "Mark done" and for a hold, and draws one exercise at a time. The other cases follow from that.
- **Other option:** keep it running after "Mark done", as a rest before the next exercise.
- **Ticket:** #28.

## A set of an exercise with no rest timer

- **What you see:** there is one countdown at a time, and it belongs to the last set logged. When you do a superset and the second exercise is on "No rest timer", logging its set ends the countdown of the first one and starts none.
- **Chosen:** as in the prototype. You have just done a set, so the rest before it is over.
- **Other option:** leave the first exercise's countdown running through that set.
- **Ticket:** #28.

## A finished rest nobody dismissed

- **What you see:** "Rest over" counts up until you dismiss it or log the next set, as you decided. If the app is closed and opened again more than two hours after the rest ended, it is gone.
- **Chosen:** a count of hours says nothing about a rest.
- **Other option:** keep counting, however long.
- **Ticket:** #28.

## Changing the rest time during a rest

- **What you see:** the rest still counts from the set. After 30 seconds of a 1:30 rest, choosing 2:00 leaves 1:30, and choosing 0:30 or less says "Rest over" with the time since, without a chime. The new time replaces what "+15 s" added. When the rest is already over and you choose a longer time that has not passed yet, the countdown goes on and chimes at its new end. Choosing a time for another exercise than the one you rest from leaves the countdown as it is. "+15 s" itself changes only this one rest, never the time remembered for the exercise.
- **Chosen:** the countdown shows what it would have shown had you chosen the time before the set. The prototype differs in one point: there, a time already passed starts counting up from 0:00.
- **Other option:** start the new time again from the moment you choose it.
- **Ticket:** #28.

## Where and when the rest chimes

- **What you see:** the chime sounds at zero on any page of the app, not only on Today, when the app is on screen and "Timer sound" is on. When the phone was locked or another app was open at zero, it stays silent, also when you come back. After a reload it needs one tap on a button or a link before it may sound: browsers ask for that. The sentence under "Timer sound" in Settings now names the rest as well as the hold.
- **Chosen:** a chime that comes late says something wrong, so a missed one is dropped.
- **Other option:** chime on return, when the rest ended while you were away.
- **Ticket:** #28.

## A rest time chosen with no connection

- **What you see:** it counts at once on the phone where you chose it, and is sent when the connection is back, on whatever page you are. Another device shows it when you open the app there or come back to it. When you chose another time for the same exercise on another device since then, the later choice stands. Signing out before a choice was sent drops it, as it drops a session not yet sent.
- **Chosen:** each choice carries the time it was made.
- **Other option:** the last one to arrive wins.
- **Ticket:** #28.

## Which sessions an exercise's page shows

- **What you see:** the page lists every ended session in which the exercise got at least one set, and its figures read the same sessions. The session now running is not on it: its sets show once it has ended. An exercise you have only just started for the first time has a page that says "No finished session yet". For one the server has not heard of yet, in a session started with no connection, it says "Not sent to the server yet". A name you never logged gives "No such exercise.", also when a plan holds it. The page needs a connection: without one it says "This page could not be loaded. Check the connection, then try again.", with "Try again" and "Back to Progress". Two turns of the exercise in one session show as one session, each turn with its own sets and note.
- **Chosen:** the same sessions as the line under "Last time" (#27), so that the page and the card never disagree.
- **Other option:** also list the running session, or the sessions where you added the exercise and logged nothing. The count on the page would then differ from the card's.
- **Ticket:** #29.

## An exercise that changed what it tracks, on its page

- **What you see:** you did dips by reps alone and now do them with weight. The page lists all the sessions. The best set, the trend, the row and the chart read only the sessions that tracked what the latest one did, and a line under the chart says how many are left out: "5 sessions tracked something else and are not in the figures above." The trend counts from there too: it says "1 of 6 sessions, too new to tell" until four sessions can be compared, and the chart says "One session to compare so far." while there is one.
- **Chosen:** the rule of #27 for the card, and the page says what it leaves out.
- **Other option:** compare every session by whatever it tracked, which mixes kilos with reps in one line.
- **Ticket:** #29.

## The chart on an exercise's page

- **What you see:** for a weight per side, or left and right apart, the line shows both sides together: 12,5 kg/side is drawn at 25 kg, and the text under the chart says "Both sides are added up." The tiles and the list show the set as you logged it. An exercise that tracks weight with none in these 12 sessions, such as push-ups left on "reps and weight", is drawn by its reps. One that counts reps and time without weight shows the time beside each point, and the text under the chart says so. Dates of another year carry the year.
- **Chosen:** the line follows the weight the sets are compared by, so that it never goes down where the trend goes up.
- **Other option:** draw the weight of one side. A change from two dumbbells to one bar would then look like a jump.
- **Ticket:** #29.

## A set of reps alone, in words

- **What you see:** a set with neither weight nor time reads "14 reps" in its pill, where it read "14×". That holds everywhere the pill stands: the exercise's page, the exercise you are doing, a session in History and Progress.
- **Chosen:** the pill of the prototype, on every screen at once. "3× 14×" was hard to read.
- **Other option:** the new wording on the exercise's page alone, and the old one elsewhere.
- **Ticket:** #29.

## The estimated one-rep max

- **What you see:** one line under the chart, "Estimated one-rep max: 113 kg, from your best set.", in whole kilos, for an exercise with weight whose best set is 20 kg or more, both sides together. No other screen shows it. The agent door's older tools keep their own estimate, the highest of all your sets, so an agent can name a higher number than the one here.
- **Chosen:** Brzycki's formula up to 10 reps and Epley's above. They agree at 10 reps, and Brzycki's makes no sense for long sets. It reads the best set and no other, as the line says.
- **Other option:** Epley's for every set, as the prototype works it out. It says a single at 100 kg means a maximum of 103 kg.
- **Ticket:** #29.

## "History" on the exercise in progress

- **What you see:** "History" stands at the top right of the exercise you are doing and opens its page. The browser's Back returns to the session. While a hold counts down, on this exercise or on another one in progress, the button is off, because leaving Today would end the hold with nothing logged. On the exercise's page the menu marks Progress. A finished exercise has no such button, as drawn.
- **Chosen:** as above.
- **Other option:** leave the button on during a hold and lose the hold.
- **Ticket:** #29.

## The agent door says where an exercise stands

- **What you see:** an agent you connected can ask for the figures of an exercise's page: the best set, the trend, the sessions in a row and the one-rep max. It gets the numbers the page shows. Every tool it had answers as before.
- **Chosen:** `docs/decisions.md` leaves the agent door as it is, and #29 asks that its figures for an exercise come from the same code while its existing tools answer as before. No tool gave these figures, so this is one new tool that only reads, `get_exercise_figures`, for a token that may read your progress. The older tools give raw sets and volumes, and an agent had to work out a best set by a rule of its own.
- **Other option:** add the figures to an older tool, which changes its answer.
- **Ticket:** #29.

## The analytics server is not told which exercise you look at

- **What you see:** nothing on screen. The address of an exercise's page holds its name, and the analytics script would have sent that address. It now leaves out everything after the "?" of any address, so it counts a visit to "/exercise" and no name.
- **Chosen:** as above, for every page.
- **Other option:** let it send the whole address. You would see which exercise pages are opened, and what each person trains would stand in a second place.
- **Ticket:** #29.

## The small line of an exercise in Progress

- **What you see:** the line beside each exercise goes up when a session's best set is better than the one before, by the rule of the trend: heaviest weight first, then reps. It shows the order of your last 12 sessions and not how many kilos lie between them, so one rep more and 10 kg more can be the same step. A single session is a dot.
- **Chosen:** as above, so that the line and the trend judge a set by the same rule. The line shows each session and the label compares three with three, so a line can end low beside "Up" (see the next entry).
- **Other option:** the prototype drew the estimated one-rep max. That can go down when the weight goes up for fewer reps, and it has no value for holds.
- **Ticket:** #30.

## A row of Progress shows the latest set, and the trend reads three sessions

- **What you see:** a row can read "5:00 · up from 10:00" with "Up". The set is the best of your latest session. The trend reads the best of your last three sessions, and here one of the other two was longer than 10 minutes.
- **Chosen:** the words and the rule as drawn. The paragraph under the list explains the rule.
- **Other option:** show the best set of the last three sessions in the row, so that the two always fit together. A lighter latest session would then not show in the list.
- **Ticket:** #30.

## What the figures of Progress count

- **What you see:**
  - Sessions, average length, days trained, the calendar and the months read ended sessions, as in History. The number of sets also has those of the session now running, which is how the agent door counts them.
  - A square of the calendar adds up the exercises of all sessions of that day. A day with a session that holds no exercise gets the lightest colour, for you did train.
  - "Per week" is the sessions of the last 28 days divided by four. The months are those of your device's clock.
  - "New bests" lists a session whose best set beat every earlier session of the exercise. The first session of an exercise is none, and neither is the first one with weight after sessions by reps alone. A date of another year carries the year.
- **Chosen:** as above.
- **Other option:** leave out the sets of the running session. The agent door and the screen would then differ during a session.
- **Ticket:** #30.

## Progress always opens on Exercises

- **What you see:** on a phone, Progress opens on the tab Exercises each time, where it used to remember the last tab. The training calendar opens on the newest weeks, and you swipe back for older ones. The button "Refresh" is gone, as drawn: opening Progress loads it anew. When a computer had already loaded it because your pointer passed over the link, Progress asks once more by itself.
- **Chosen:** as above.
- **Other option:** remember the last tab.
- **Ticket:** #30.

## Progress with little or nothing in it

- **What you see:** "Nothing to chart yet" shows until one session has ended, so also during your very first one. If sessions have ended and none holds a set, the page shows with a line in place of the list. "New bests" says "None yet." until there is one. When the page cannot be loaded it says so, with "Try again".
- **Chosen:** as above. The prototype draws only the new account.
- **Other option:** the empty page until an exercise has a set. It would hide sessions that History counts.
- **Ticket:** #30.

## The agent door after the charts of Progress

- **What you see:** nothing on screen. An agent keeps every tool it had. Volume is now described to it as the total kilos moved, which no screen shows. Three things changed: the sessions it lists also say how many sets they hold, the months count a session by the clock of the place where you logged it, where they used the clock of Greenwich, and the tools say which of their figures the screens show. It is also told how to write your time zone: the old text had plus and minus the wrong way round.
- **Chosen:** as above.
- **Other option:** leave the months on the clock of Greenwich. A session just after midnight on the first then stood in one month for you and in another for your agent. That can still happen for a session you logged in another time zone, because Progress uses the clock of the device you hold.
- **Ticket:** #30.

## "Edit times" on a session

- **What you see:**
  - A button on every ended session in History. It opens a sheet from the bottom of the screen with two fields, "Start" and "End", and the buttons "Save times" and "Cancel".
  - It refuses an end that is not after the start, a session longer than a day, an end that is still to come and an empty field. It says which under the fields, and keeps what you typed.
  - The session, its place in the list and every figure follow, "Last time" on Today included. The exercises in it keep the times at which you logged them.
  - On a session the app closed by itself, the label "Auto-closed" goes once you save times, for the end is then yours. Until then the session says "You did not end this session, so it ends at the last set you logged", or at the last exercise you added when no set came after it, or that it has no length when nothing was logged. A session where you tapped "End session" more than 30 minutes after the last set reads the same, because the app keeps one mark for both.
  - A running session has no such button: "End session" on Today gives it its end.
- **Chosen:** as above.
- **Other option:** move the exercises along with the session. A wrong end is the usual reason to edit, and the exercises are then right as they are.
- **Ticket:** #31. The agent door stays as it was: an agent may still state a session longer than a day, or one that ends where it starts.

## What the search of History looks in

- **What you see:** the search looks in your note on the session, the names of its exercises, the notes on those exercises, the name of its plan and its date. A date can be typed as the row writes it ("Sun 20 Dec"), as the heading does ("December 2026") or in numbers ("2026-12-20"). It finds the words as you typed them, next to each other. "Today" and "yesterday" no longer find anything, because the rows give dates now.
- **Chosen:** as above. The plan's name is the one it had when the session started, as on the row. A session from before the app kept the plan with the session names none.
- **Other option:** leave out the notes on exercises. Most of what you write stands there.
- **Ticket:** #31.

## The list of History

- **What you see:**
  - The whole list at once, where it used to load in parts. On a computer, beside an open session, the list scrolls by itself and starts at the row of that session.
  - The button "Refresh" is gone: opening History, a session or the list again loads it anew. When that fails, what was there stays, under a line that says so.
  - Beside an open session the filters stand in two columns, where the prototype draws three. "Newest first" does not fit in a third of that width.
  - The line at the top always counts all your sessions, as Progress does: ended, and with a length above zero. With a search or a filter on, a second line such as "4 of 38 sessions" counts rows, and rows also hold a session that still runs or has no length. The two totals can differ by those.
  - Such a row says "still running" or "no length" in place of the minutes.
  - "Last 30 days", "Last 90 days" and "Last year" start at midnight, where the figure at the top starts.
  - Sorted by length the list has no months, and a row of an earlier year gives the year. A session without a length stands last both ways.
  - Search and filters are kept when you open a session, or an exercise from it, and come back. Going back from one session to another keeps what you typed since. Coming to History from another page through the menu starts without them.
- **Chosen:** as above.
- **Other option:** count rows at the top. History and Progress would then give two numbers of sessions.
- **Ticket:** #31.

## History with nothing in it, or not loaded

- **What you see:** a new account reads "No sessions yet", with a button to Today. When the list or a session cannot be loaded, the page says so, with "Try again". An address of a session that does not exist, or that you deleted, says "No such session."
- **Chosen:** as above. The prototype does not draw these.
- **Other option:** none worth naming.
- **Ticket:** #31.

## A copy, a merge or a plan from a session, while an unsaved plan is kept

- **What you see:** "Duplicate", "Continue to the editor" on the merge page and "Save as plan" on a session ask "You have an unsaved plan" when the phone keeps one, with "Resume it", "Cancel" and a third button: "Discard it and copy this plan", "Discard it and merge these plans" or "Discard it and use this session". The merge asks at the end, when you have picked the plans, and "Cancel" keeps what you picked. "Duplicate" on a plan with unsaved changes asks about those changes, and its button says "Discard it and copy the saved plan": the copy is made of the plan as it is saved at that moment, also when it was changed on another device since you opened it. When the phone could not keep the changes, "Duplicate" does nothing and says "**Save or discard your changes first.**"
- **Chosen:** the question you settled for starting another plan, asked at the moment the new draft would take the place of the old one.
- **Other option:** ask as soon as you tap "Merge plans". Someone who discards there and then leaves the merge has lost a plan for nothing.
- **Ticket:** #35.

## A plan that changes while you pick it for a merge

- **What you see:** "Continue to the editor" reads the picked plans again. When one holds another number of exercises by then, the page stays and says "**“Push day” was changed somewhere else.** It has 6 exercises now. Check the count, then continue." When one was deleted: "**“Push day” was deleted somewhere else.** It is no longer picked. Check the count, then continue." With no connection: "**The plans could not be read.** There is no connection." When another account signed in meanwhile: "**Another account is signed in on this browser.** Nothing was merged." What you picked stays each time. With fewer than two plans the page says "You have one plan. A merge takes two or more."
- **Chosen:** the count you saw is always the count the editor opens with.
- **Other option:** open the editor at once with the newer plan, and a count you had not seen.
- **Ticket:** #35.

## The name and the notes of a plan made from others or from a session

- **What you see:** a merge is named after its plans, "Push day + Leg day", as in the prototype. With long names that can pass the 120 characters a name may have, and "Save plan" then asks for a shorter one. A plan from a session is named "Sun 20 Dec session", and "Mon 3 Nov 2025 session" for an earlier year, as History writes its days. It takes the notes you wrote on the exercises along, as "Save as plan" always did, under "Note for next time". The note on the whole session stays with the session.
- **Chosen:** as above. The year keeps two sessions of the same day in different years apart.
- **Other option:** leave the notes out, because some speak of that one day.
- **Ticket:** #35.

## "Save as plan" on a session that still runs

- **What you see:** a session has "Save as plan" once it has ended. While it runs, its page in History shows "Delete" only.
- **Chosen:** a plan made halfway holds only the exercises done so far.
- **Other option:** keep the button on a running session too, as "Save as template" was.
- **Ticket:** #35.

## A note of several lines in a plan

- **What you see:** the note of an exercise is one line in the plan editor. A note of several lines, written on Today, shows there with a space where each line ended. Your line breaks stay as long as you do not change that note. Once you change it, it is saved as one line. Before, the last word of a line and the first of the next ran together.
- **Chosen:** the one-line field of the prototype.
- **Other option:** a field that grows with the note and keeps its lines.
- **Ticket:** #35.

## What an old page says after an update

- **What you see:** when the app was updated while you had it open, "Duplicate" or "Save as plan" on the old page can answer "SwoleMate has nothing at this address. If this page was open since before an update, load it again." You stay signed in.
- **Chosen:** as above. Without it the old page would sign you out.
- **Other option:** keep the two old addresses for a while after the update.
- **Ticket:** #35.

## "Reload" on the offline page is a link

- **What you see:** on the page that says "You're offline", "Reload" has the same letter size as "Go to Today" beside it. It was a little smaller. It still loads the page again.
- **Chosen:** a link to the same address. The security rules that now reach the browser allow no script on that page, and the old button needed one.
- **Other option:** keep the button and add an exception for its script to the rules of every page.
- **Ticket:** #39.

## The name of a copy of a plan with a long name

- **What you see:** "Duplicate" on a plan whose name has more than 113 characters opens the copy with the name cut short, so that it still ends in "(copy)" and fits the 120 characters a name may have. Before, "Save plan" refused the copy until you shortened the name yourself. A copy made by an agent that gives no name is cut the same way and ends in "Copy".
- **Chosen:** as above. The name can still be changed before you save.
- **Other option:** let "Save plan" ask for a shorter name, as it does for a merge, whose name you see made of several.
- **Ticket:** #58.

## Restoring a backup the app cannot use

- **What you see:** on Backups, "Restore" on such a backup changes nothing and says "Nothing was restored, and your data is as it was." with the reason. That holds for a backup from before accounts while `BOOTSTRAP_ADMIN_PASSWORD` is missing or too short, one an update cannot convert, a damaged one, and one with no SwoleMate data in it. Before, these left an app nobody could use, or emptied it, and slight damage went unnoticed. A restore of an old backup also no longer adds automatic backups to the list, which pushed older ones out.
- **Chosen:** as above. A backup made by a newer version than the server still restores as it is.
- **Other option:** refuse a backup of a newer version too.
- **Ticket:** #87.

## #32, old names on a phone

A phone can finish a countdown under the name it started with. When it sends a session, a plan draft or the next exercise from a running plan, the server uses the current name. A renamed exercise takes late rest choices with it. A merge keeps the destination's rest time, even if a phone sends a choice for the discarded name later. The alternative was to reject late logs and ask the person to edit them.

An old spelling stays reserved for that exercise, so a late log cannot start a second history. You can rename the same exercise back. A plan that used both names keeps both lines in order, with their own notes and settings. Dropping one could lose instructions for the second round.

The list counts distinct sessions that contain the name, including a running session and entries without sets, because the change affects those too. The exercise figures still use finished sessions with sets. A name used only in plans appears with zero sessions instead of waiting for the first workout.

## Weight remembers how you entered it

- **What you see:** turn Weight back on and Per-side and Split L/R are as you left them.
- **Chosen:** hide the weight controls and keep both sides of each set, including the next one.
- **Other option:** convert to a single total and lose the difference between left and right.
- **Ticket:** #45.

## A set disappeared while you edited it

- **What you see:** Today says the set or exercise is no longer available.
- **Chosen:** show the warning when the change cannot be applied.
- **Other option:** silently close the editor, making the change look saved.
- **Ticket:** #45.

## Today after a break (#54)

Today keeps the most recent session on screen when the app closed it and a new set would reopen it. The notice explains how to continue. Otherwise the notice says the session closed and the usual Start session button is available. An empty session stays closed. Older records cannot tell us who ended them, so they stay in History.

I chose the existing notice over a separate Resume button because logging the next set already resumes training.

## #66. Switching accounts in another tab

An open tab goes straight to “Today” for the newly signed-in account. After sign-out it goes to “Sign in”. There is no extra message. I chose an automatic reload over a reload button so the previous account’s workout disappears and an old link cannot open a different account’s plan. Offline sessions and plan drafts stay with their owner on a switch.

If the server cannot confirm sign-out, the browser says “Could not confirm sign-out. Please try again.” This avoids showing a sign-in page while the browser may still be signed in.

- On narrow screens, Today puts each set field on its own row.
- Below 450 px of available space, keep both 44 px buttons and the usual type size.
- Keeping the fields side by side would mean smaller buttons or smaller numbers.
- #69
