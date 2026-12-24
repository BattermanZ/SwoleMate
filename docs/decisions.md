# Decisions, December 2026

What the owner settled on 24 December 2026 for this round of work on SwoleMate. Build it as written and do not reopen it. A choice this file lacks is yours: take your recommended answer, and when it changes what the owner sees, add an entry to `docs/choices.md`.

## What the app is for

SwoleMate is a workout log for the owner and a few friends. Each person logs alone, on a phone, at the gym, and looks back at home on a phone or a computer. The question the app has to answer for them is "am I getting stronger?".

## What stays

- The build: a Rust server with SQLite and a SvelteKit client. No rewrite.
- Every account and everything logged so far.
- Every feature: logging offline on Today, the weekly backups, the agent door (MCP) with its sign-in, the admin page.
- The look: colours, type, cards, the bottom menu on a phone and the dark rail on a computer.
- Who can reach it: a public address behind sign-in.
- Settings, Help, More, Admin and Backups keep their screens. More gains one entry, "Exercises".

## What gets built, in this order

1. **Progress tells the truth.** A session the app closed by itself counts in every figure again. The cause of a session that ran for more than two days is found and closed off. Reloading the page between two sets keeps the reps and weight of the exercise.
2. **A rest timer.** Logging a set starts a countdown by itself. Each exercise remembers its own rest time. The countdown has "+15 s" and "Skip". It chimes only while the app is on screen: a web app cannot ring through a locked phone.
3. **The exercise card says where you stand.** Next to last time's sets and note, it shows how many sessions in a row ended on the same weight and reps.
4. **The live session puts the exercise first.** The ring and the four tiles shrink to one strip.
5. **Progress is rebuilt around the list of exercises.** It opens on your exercises, each with a trend, one tap from its own page. Most of the charts go. Every figure matches History.
6. **History.** The filters fold into one row. Any exercise leads to the page with all its sessions.
7. **Exercises can be renamed and merged.**
8. **Plans get one editor.** New, edit, duplicate, merge and "save from a session" all end in the same editor. Built last.

## The rules behind the figures

- **A session the app closed by itself ends at the last thing logged in it.** The sessions already closed that way are corrected the same way. They keep their "Auto-closed" label.
- **One rule says whether an exercise moves.** With weight, a session's best set is its heaviest, then the most reps at that weight. Without weight it is the most reps in one set. For a hold it is the longest time.
- **A trend** compares the best set of the last three sessions of an exercise with the best of the three before. With fewer than four sessions the app says it is too new to tell.
- **The estimated one-rep max** leaves the main views. It shows only on an exercise's own page, and only where it means something.
- **Volume** stays as total kilos moved and is labelled as that.
- **History and Progress show the same figures**, computed once.

## The screens

`prototype/` is the contract for shapes, sizes, positions and wording. The owner picked:

- **Live session: arrangement A, the strip on top.** One dark line with the clock, the count of exercises and sets, and "End session". After a set it turns into the countdown. The rest of the page stays one scrolling page: the plan's next exercises, a field to add another, what is done.
- **Progress: arrangement A, the exercise list.** One list, most recent first. A phone shows two tabs, Exercises and Overview; a computer shows both side by side. Overview keeps the training calendar, the last 30 days against the 30 before, the latest new bests and sessions per month.
- **History, exercise names and Plans as drawn**, one drawing each.

He also accepted these details as drawn:

- Reps and weight of the next set start from last time.
- An exercise never done before rests 1:30. The rest time is changed per exercise, "No rest timer" included.
- When the rest ends, the countdown turns green and counts up until it is dismissed or the next set is logged.
- A hold counts down and logs itself at zero. "Stop early" logs what was held.
- An exercise's page shows its best set per session for the last 12 sessions, every session with its notes, and Rename and Merge.
- Renaming to a name that exists is refused and offers a merge. A merge says how many sessions move, and that it cannot be undone, before the button.
- A plan that cannot be saved says why at the top and marks the field. Nothing typed is lost.

## Plans: the rules already settled

The owner settled these before this round, and they stand as written.

- A plan is a named, ordered list of configured exercises. It prescribes no sets, reps, times or weights.
- New, edit, duplicate, save from a session and merge all open one editor on an unsaved draft.
- A merge takes at least two plans, lets the user order them, joins their exercises in that order, keeps duplicates and leaves every source plan unchanged. The merged draft can be renamed, edited, reordered and shortened before saving.
- Exercises reorder by dragging and by move-up and move-down buttons.
- Choosing an exercise suggests the known ones and still takes free text.
- A saved plan has 1 to 64 valid exercises. Two plans may share a name.
- Every exercise tracks reps or time, or both. "Per side" needs weight. "Left and right apart" needs "per side". Turning a parent off clears what depends on it.
- A setting that is shown needs a name and a value. An incomplete one blocks saving and never disappears silently.
- A draft stays on the device until it is saved. It survives a reload or a restart, one draft per signed-in person per browser, kept by account and never by name. It does not expire. Only a successful save or an explicit discard removes it.
- Leaving the editor, reloading or signing out asks nothing, because the draft is kept. Starting another plan while a draft exists asks: resume, discard and continue, or cancel. Cancelling an editor with unsaved work asks before discarding.
- Editing a saved plan counts as unsaved only when what the person sees differs from what is saved.
- After a save the editor stays open on the saved plan.
- Writing and saving a plan need a connection. Plans are not edited offline.
- Changing a plan changes future sessions only. Past and running sessions keep what they had.

Two questions were left to the build:

- **Who does what.** The client owns the draft and puts together a duplicate, a plan from a session and a merge. The server saves a whole plan in one step, as a create or an update, and checks every rule above itself. An update that started from an older version of the plan is refused, never applied over the newer one. A save sent twice makes one plan.
- **When a plan changed or vanished under a draft**, and how each mistake is worded and where it shows: the building ticket decides, within the rules above, and records what the owner will see in `docs/choices.md`. Nothing is overwritten silently and no draft is lost.

## Out of scope

- AI inside the app. The agent door stays as it is.
- A new look.
- Prescribed sets, reps or weights in a plan, and any programme that changes them over time.
- Editing plans offline.
- Changes to Settings, Help, Admin and Backups.

## Going live

The live app is not touched during the build. Everything is tried on a copy of the data with every login removed. Friends use the live app over the internet, so putting this work live waits for the owner's word, and so does every later release. A ticket of this round ends at its merged pull request. One gated ticket releases everything at once when he says go: it copies the live data aside first, keeps the previous version and names the one command that goes back to it.

## While the owner is away

A ticket session takes its own recommended answer, records it and carries on. A failed check still stops the ticket.
