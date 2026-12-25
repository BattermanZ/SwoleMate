# AGENTS.md

SwoleMate is a phone-first workout log for a handful of people: a Rust server (Actix, SQLite through sqlx) in `server/`, a SvelteKit client built to static files in `client/`, and an agent door (MCP, with OAuth) inside the server.

- `docs/decisions.md`: what the owner settled in December 2026. Build it as written and do not reopen it.
- `docs/choices.md`: what a session chose alone that the owner will want to see. Its rule is below.
- `prototype/`: the contract for the shapes, sizes, positions and wording of every screen this round changes. `prototype/README.md` says what the owner picked. Serve it with `just proto-serve` (port 2471) and open `index.html` for the list of screens.
- `AGENTS.local.md`, when the machine has one: private notes for this machine. Read it too. Nothing from it goes into a commit, an issue, a pull request or a comment.

Tracker: GitHub issues on `BattermanZ/SwoleMate`, through `gh`. Coding standards: this file, with no separate standards document.

## How a ticket ships

- `development` is the integration branch. `main` is the release branch.
- A ticket is a branch off `development`, then a pull request into `development` whose body says `Closes #<issue>`, merged with `ship-pr <number>`. A workflow closes the issue on that merge.
- Nothing merges into `main`, nothing is tagged and no version number changes outside a release ("Releasing" below).
- Commit subject: `type(scope): summary`, as in `fix(server): count auto-closed sessions in Progress`. The body is bullet lines saying what changed and why.
- A change that people will notice adds its line, in plain words, to the newest entry of `client/src/lib/changelog.ts`. When that entry's version is already released, start the entry of the next version (`3.4.0` follows `3.3.0`) and leave its date for the release to set.

## The owner is away

- Take your recommended answer, record it and carry on. A failed check still stops the ticket.
- The owner's pick of the prototype is his answer on how the screens look. A screen built to its prototype page ships without waiting for him. A visible thing the prototype does not show is your choice, with an entry in `docs/choices.md`.
- **The choices file.** When you choose alone something that changes what a figure or a screen means, add one entry to `docs/choices.md` in the same commit: what the owner sees, what you chose, what the other option was, and the ticket. Technical choices go in the pull request's description.
- A fault you find that makes a later ticket wrong gets a ticket of its own, labelled `ready-for-agent`, before you go on. Make the later ticket, and every open review ticket, wait for it with GitHub's native blocked-by edge:
  `gh api -X POST repos/BattermanZ/SwoleMate/issues/<waiting>/dependencies/blocked_by -F issue_id=<the blocker's id from gh api repos/BattermanZ/SwoleMate/issues/<n> --jq .id>`.

## Rules that hold for every change

1. **Test first for a bug.** Write the failing test, see it fail for the reason the ticket gives, then fix.
2. **Real data stays out of the repo.** The database holds what real people lifted, when, and their notes. None of it enters the repo, a ticket, a commit message, a test or a picture attached anywhere. Tests, fixtures and the prototype use invented data. Write counts and totals ("27 of 154 sessions"), never contents. Screens showing the copy of the real data are looked at, not attached or committed.
3. **Tests never contact a real service** and pass with no network and no `server.env`.
4. **Tests hold nothing a scanner reads as a secret.** A test password or token is put together while the test runs, never stored ready-made.
5. **Every changed screen at four sizes**, in a real browser: 390x844, 768x1024, 1280x900 and 1920x1080, with no sideways scroll at any width from 360 px up, compared with its prototype page at the same size. `just screens` photographs the four.
6. **A security pass** when a change touches sign-in, sessions, tokens, the agent door, input from outside, files or dependencies. Say in the pull request what you checked.
7. **Dependencies.** Add one with `cargo add` or `npm install`, so the registry writes the version. Never type a version by hand. Take the current version when a dependency is first added, then hold it: an upgrade is its own ticket. A published vulnerability is the one reason to move a version outside that.
8. **The database changes only through a numbered migration** in `server/src/schema.rs`, with a test that takes a database of the previous version to the new one. After changing a query, refresh `server/.sqlx` so the offline build still works.
9. **Never run `cargo clean`.** On the build machine the Rust build folder is shared with other projects, and it deletes their programs. `just dev-clean` removes only this server's own package there, and leaves the libraries it uses. It empties the whole folder only when that folder is inside this checkout. It tells the server's output by name, so a new file in `server/tests/` gets a `[[test]]` entry named `swolemate_server_…` in `server/Cargo.toml`; a test fails without it.
10. **Whether a session runs or counts is asked in one place.** The view `workout_facts` says it for each session: `running`, `counts` and `duration_minutes`. `server/src/session_rules.rs` defines it. A query joins the view, and the client reads the three values the server sends, through `client/src/lib/sessions/facts.ts`. Nothing else works one of the three out from a session's start and end. Two comparisons serve another purpose and stay: the server refuses an edit whose end is before its start, and an edit of a session's times keeps the "Auto-closed" mark when the end it is given is not after the start. A time of the sessions table is written by binding a `DateTime<Utc>`, or by copying another of these columns as the auto-close does. It is never written by SQLite's `datetime()` or `strftime()`, which write another text format: the queries compare these columns as text.
11. **A session's length is the time the person trained.** A set carries `logged_at`, the time it was logged on the device, and a session's last activity is the time of the last thing logged in it, never the moment a request arrived. `server/src/session_activity.rs` decides what something logged and what "End session" do to a session's last activity and end; `server/src/db/activity.rs` is the only code that writes those decisions. A new way to log something stores the time the device gives and calls `activity::something_logged`. Four other places write these times, because they state them: creating a session, an edit of the times (`update_workout_times`), the auto-close and the migrations. Every request of the client that sends a set builds it with `toSetRequest` (`client/src/lib/today/backend.ts`), so that none drops that time.
12. **Do not grow a large file by default.** `progress.rs` is already too big. New behaviour goes in a module of its own unless it cannot.
13. **Two exercise names are compared in one place, and so are two sets.** Names are the same exercise when they differ only by capitals or by spaces at the ends: `server/src/exercise_names.rs` says so on the server and `client/src/lib/exercises/names.ts` in the client, and `server/src/exercise_names.cases.json` holds both to the same answers. No other code decides whether two names are the same exercise: what is left elsewhere removes the end spaces of a name someone typed before it is saved, or searches the list by a part of a name. A query that needs the rows logged for one exercise asks `Database::spellings_of` first; the rest times (rule 16) hold one row per exercise, under its key. Which set of a session is its best is decided in `server/src/best_set.rs`, and how many sessions in a row ended on it in `server/src/exercise_standing.rs`. The client words the server's answer and compares a set with the numbers the server sends (`client/src/lib/today/records.ts`); it does not rank sets by a rule of its own.
14. **A plan is saved in one place.** `server/src/plan_rules.rs` decides whether a plan may be saved and words each refusal about its content, the name given to "Duplicate" or "Save as plan" included. The template service (`server/src/services/templates.rs`) asks it for every save: a new plan, an update, "Duplicate" and "Save as plan", from the web routes and the agent door. `server/src/db/plan_save.rs` is the only code that writes a plan: it moves the plan's version on at every update, refuses an update that names an older version unless the plan already holds what it asks for, and keeps one plan per `Idempotency-Key`. The refusal of an older version is worded in `server/src/errors.rs` (`PLAN_CHANGED`), and the web route's demand for a version in `server/src/routes.rs`. A new rule for plans goes in `plan_rules.rs`, with its test in `server/tests/plan_save.rs`. The copy of its plan a session keeps is a record of what the plan was and stays under the rules it had (`SessionPlanRequest` in `server/src/models.rs`): a start from a stored plan, and a session sent later with its copy, pass whatever `plan_rules` says.
15. **A plan's draft is kept in one place.** `client/src/lib/plans/draft.ts` says what a draft is, when it holds unsaved work, which request it makes and on which field a refusal of the server lands (`marksOf`). `client/src/lib/plans/draftStore.ts` is the only code that reads or writes the draft on the device: one per account per browser, under the account's id, never written over another tab's unsaved work unless the person said which draft to discard. Unsaved work leaves the device only by a save or a discard the person asked for. A draft that holds none, such as a saved plan put back as it was, is removed or replaced without a word. `client/src/lib/plans/dragOrder.ts` moves a line by its handle. The editor (`client/src/lib/components/plans/PlanEditor.svelte`) checks no rule for saving a plan. It sends the plan and shows what the server refused. The answer to a request changes only the plan it was sent for, also when it comes after the person left the editor or while another page loads: a new request in the editor checks, after its `await`, that the editor still shows that plan (`shown` in `save`, `stillOn`), and what is left of the draft after a save is `afterSaving`'s to say. The editor is told of another tab's change with the draft as the device holds it now (`watchDraft`), never with the value an event carries. A new rule goes in `plan_rules.rs` (rule 14), and a new `field` of a refusal gets its place in `marksOf`, with a case in `client/src/test/plan-editor.test.ts`.
16. **A rest time and its countdown each have one home.** `client/src/lib/rest/restTimes.ts` is the only code that reads or writes how long an exercise rests, on the device and on the server (`exercise_rest_times`, `server/src/db/rest_times.rs`, one row per account and exercise, under `exercise_names::key`). Signing out removes both from the device, by the start of their names (`offline.today.rest`, in `client/src/lib/auth/index.ts`). A choice carries the moment it was made, and the latest one stands whatever the order they arrive in. `client/src/lib/rest/restTimer.svelte.ts` is the countdown. It stores when the rest started and how long it is, and works what is left out from the clock: nothing counts down by itself. It rings only when the clock reaches the end with the page visible. A code path that logs a set by hand goes through `logSet` of the Today page, which starts the rest, and one that ends or deletes the running session calls `restTimer.end()`.

## Commands

`just` with no argument lists every recipe. Run them from anywhere in the checkout, and use them in place of the raw command.

| Job | Recipe |
|---|---|
| Check formatting and lints | `just check`, or one half: `just check-server`, `just check-client` |
| Fix the formatting | `just format` |
| Test | `just test`, or one half: `just test-server`, `just test-client` |
| Build | `just build` |
| Look for known vulnerabilities | `just audit` (asks the network) |
| Run for development | `just dev-start`, then `just dev-wait`; `just dev-status`, `just dev-logs`, `just dev-stop` |
| Free the build folder | `just dev-clean` |
| Run the built app on the data copy | `just copy-start`, `just copy-stop` ("Live acceptance" below) |
| Sign a test browser in to the copy | `just dev-session <label> [account]`, `just dev-session-end <label>` |
| Photograph screens | `just screens <folder> <path>…`, `just screens-same <before> <after>` |
| Serve the prototype | `just proto-serve [port]` |
| Release ("Releasing" below) | `just release-prepare <version>`, `just release-publish <version>` |

- `just dev-start` needs the checkout's own `server.env`. `just check`, `just test` and `just build` need neither that file nor the network, once the dependencies of both halves have been downloaded. A recipe that needs them runs `npm ci` by itself when the lockfile is newer than the last install.
- The development pair and the pair on the data copy use the same two ports, 2469 and 2470. Starting one stops the other.
- The scripts behind the recipes are in `client/tools/`, and `just test-client` runs their tests. The ones that open a browser need Google Chrome, one needs Playwright's WebKit, and each says "skipped" without its browser.

While working, run only the test the change touches: `just test-server <part of its name>` or `just test-client <file under client/>`. Run the full checks and tests at the gates the `implement` skill names.

**Time limit of the suite.** 5 minutes for the server and 3 minutes for the client, compiling left out. On 24 December 2026 the server's half took 1 min 12 s and the client's 2 min 15 s, with no network and other work on the machine (load 4.5 at the start, 6.8 at the end, on 4 cores). At a load of 10 to 12 the server's half took 4 min 43 s. A ticket that takes the suite past the limit says why in its closing comment, or brings it back under.

A change to Markdown under `docs/`, to `README.md` or to `prototype/` is documentation: it runs no suite and no live acceptance.

## Live acceptance

This is the documented procedure the `implement` skill asks for, so it needs no approval. It touches a copy of the data on this machine and nothing else.

```sh
just copy-start fresh                               # build the app, and start it on a fresh copy
just screens /tmp/<folder> / /workouts              # photograph the paths the change touches
just dev-session <label> user4                      # for a browser script of your own: prints a cookie file's path
just dev-session-end <label>
just copy-stop
```

- **The data.** `just copy-start fresh` copies `/scratch/swolemate/snapshots/swolemate-2026-12-24.db`, which is read-only, into `/scratch/swolemate/live/`, where a pass may change anything. Without `fresh` it starts on the copy as the last run left it. The copy's database is `/scratch/swolemate/live/database/swolemate.db`. The snapshot is the live database of 24 December 2026 with every login removed: accounts are named `user1` to `user5`, no password works, and it holds no session and no token. It has 5 accounts, 154 sessions and 2,694 sets. Another machine names its own with `SWOLEMATE_SNAPSHOT` and `SWOLEMATE_COPY_DIR`, and the recipe refuses a folder that holds a SwoleMate it did not make.
- **Which account.** `user4` logs the most now (49 sessions, the latest in December 2026) and is the one to judge a screen by. `user1` has the longest history (67 sessions) and is the admin. `user3` has 3 sessions, the nearest thing to a new account.
- **Settings.** The server reads `server.env` in the copy's folder, and that file wins over the shell's variables. `just copy-start` writes it again each time, so an edit there is lost: a setting for one pass goes in front of the command. Auto-closing is off unless a pass turns it on, as in `AUTO_CLOSE_INACTIVITY_MINUTES=30 AUTO_CLOSE_POLL_SECONDS=5 just copy-start`. The port, the database, `FRONTEND_URL` and `APP_ENV` are fixed; every other variable of `server.env.example` can be given this way.
- **The app** is the built client at `http://localhost:2470`, which sends `/api` to the server on 2469. Judge screens on it, not on `just dev-start`, which showed spinners and wrong figures on 24 December 2026. The server's log is `.dev/backend.log`, and `just dev-status`, `just dev-logs` and `just dev-wait` work on this pair too.
- **The content security policy** is missing here: the preview sends no `Content-Security-Policy` header, whatever `vite.config.ts` lists, and under the policy of `client/nginx.conf` as written no page starts (issue #39, which replaces this sentence when it ships). Until then a pass about what the policy blocks adds that policy to each page inside its browser, with the hash of the page's own inline start script added to `script-src`, and judges only pages that showed their content.
- **Pictures.** `just screens` signs in as `user4` by itself. For another account, make a session and name it: `just dev-session admin user1`, then `just screens <folder> /admin --session admin`. It closes the "What's new" dialog, answers the analytics script with an empty one (with `--webkit --worker` it refuses it, and that is no fault), refuses every other outside address, and holds the pages' clock still. It fails on a console error, a sideways scroll, a page that never settles, a page the app sends elsewhere and a picture it could not take, and names the page and size. The phone's menu stands where the first screenful ends, part way down the picture. Look at the pictures: a clean run says nothing about how a screen looks.
- **Before and after.** Give both runs the same clock, `--at 2026-12-24T18:00`, and `just screens-same <before> <after>` names the pictures that differ.
- **Safari's engine** is `--webkit`. The service worker is blocked unless `--worker` lets it run, for a pass about offline use or about pages under the worker. The first path loads before the worker is in control, so name another one ahead of the page you judge. On 24 December 2026 WebKit hung on `/progress` with the worker on. The likely cause, which reproduces it exactly: every page then waited for a stylesheet of Google's font server, the worker makes WebKit ask for it a second time, and that server did not answer (#24). #20 removed the stylesheet, and `client/src/test/self-hosted-fonts.test.ts` fails when the source links one from another address.
- **A browser script of your own.** `~/.claude/docs/browser-testing.md` says how to drive one. Set the cookie `swolemate_session`, for `localhost`, to what the cookie file holds. Read the file inside the script: the token never goes in a command, in the output or in the repo. Dismiss the "What's new" dialog first. At the phone's size the menu stands over the bottom of the screen and takes a click meant for a button under it: scroll the button to the middle of the screen before clicking. Block service workers, and answer `analytics.battercloud.cc` with an empty script, so no test page view leaves this machine. When the pass needs the worker in WebKit, set no route at all: once the worker is in control WebKit's requests skip the routes, and Playwright does not report one until it is answered. Start the browser with the proxy `http://127.0.0.1:9` and `localhost` bypassed instead, as `client/tools/screens.mjs` does, which refuses the analytics script and every other outside address. With service workers blocked, every page logs the console error `sw registration failed`: that one is the block itself. The app calls nothing else outside.
- **The agent door** and its sign-in are exercised against the server on the copy.
- **The live app** takes no part in a pass. A change reaches it only through a release.

## Releasing

The live app is public and other people use it. A ticket of the December 2026 round ends at its merged pull request. One gated ticket releases everything on the owner's word (`docs/decisions.md`, "Going live"). Do not build an image, bump a version, merge into `main` or tag unless your ticket is that one.

A release is two commands and no step by hand. They are the only thing that writes a version number, merges into `main` or tags.

```sh
just release-prepare <version>   # set the version, check it, push it and open the release pull request
just release-publish <version>   # only on the owner's word: merge, tag, back up, realign, run the hook
```

- **`release-prepare`** needs a clean `development`, level with `origin`, and a "What's new" entry for the version with at least one line. It sets the version in the server's and the client's manifest and lock file, dates the entry, and runs `just check` and `just test` on that commit. When one fails it takes the version back and pushes nothing. From its pull request until the release is out, nothing else merges into `development`. A fix that must go in lands on `development` after that pull request is closed, and `release-prepare` runs again.
- **`release-publish`** runs only after the owner has said, for this version, that it may go out. No script can check that. It squash-merges the pull request, tags `v<version>`, keeps `development` as `backup/development-pre-v<version>-<date>`, puts `development` level with `main` on every remote and reads each remote back. Work that landed on `development` after the merge stays on it, on top of the release. It refuses a commit that `release-prepare` did not check in the same checkout. It never moves a tag, and it never drops a commit that no other branch holds.
- **The hook.** When `SWOLEMATE_RELEASE_HOOK` names a program, `release-publish` runs it last, as `<program> <version>`. Building the images and switching the live app belong to it, and it lives outside this repo. Without it the live app stays as it is. A hook that fails fails the release. It must be safe to run twice for one version: only the checkout that ran it knows that it did.
- **Both resume.** After a failure, put right what the message names and run the same command again: it carries on at the first step not done. Never finish a step by hand in its place.
- The scripts are `client/tools/release-*.mjs`. Their tests, and any trial of them, use a scratch copy with local bare repositories as its remotes, never this checkout.
