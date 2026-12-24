# AGENTS.md

SwoleMate is a phone-first workout log for a handful of people: a Rust server (Actix, SQLite through sqlx) in `server/`, a SvelteKit client built to static files in `client/`, and an agent door (MCP, with OAuth) inside the server.

- `docs/decisions.md`: what the owner settled in December 2026. Build it as written and do not reopen it.
- `docs/choices.md`: what a session chose alone that the owner will want to see. Its rule is below.
- `prototype/`: the contract for the shapes, sizes, positions and wording of every screen this round changes. `prototype/README.md` says what the owner picked. Serve it with `python3 prototype/serve.py` (port 2471) and open `index.html` for the list of screens.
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
5. **Every changed screen at four sizes**, in a real browser: 390x844, 768x1024, 1280x900 and 1920x1080, with no sideways scroll at any width from 360 px up, compared with its prototype page at the same size.
6. **A security pass** when a change touches sign-in, sessions, tokens, the agent door, input from outside, files or dependencies. Say in the pull request what you checked.
7. **Dependencies.** Add one with `cargo add` or `npm install`, so the registry writes the version. Never type a version by hand. Take the current version when a dependency is first added, then hold it: an upgrade is its own ticket. A published vulnerability is the one reason to move a version outside that.
8. **The database changes only through a numbered migration** in `server/src/schema.rs`, with a test that takes a database of the previous version to the new one. After changing a query, refresh `server/.sqlx` so the offline build still works.
9. **Never run `just dev-clean` or `cargo clean`.** On the build machine the Rust build folder is shared with other projects, and cleaning it deletes their programs.
10. **Do not grow a large file by default.** `SessionExercise.svelte` and `progress.rs` are already too big. New behaviour goes in a module of its own unless it cannot.

## Commands

Until the ticket that gives this repo one `just` recipe per job has shipped, these are the commands. That ticket replaces this section.

| Job | Command | Needs |
|---|---|---|
| Check the server | `cd server && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings` | nothing |
| Check the client | `cd client && npm run check && npm run lint` | `npm ci` once |
| Test the server | `cd server && cargo test --locked` | nothing |
| Test the client | `cd client && npm run test:unit` | `npm ci` once |
| Build | `cd client && npm run build`, and `cd server && cargo build --locked` | nothing |
| Run for development | `just dev-start`, `just dev-status`, `just dev-stop` | the checkout's own `server.env` |

While working, run only the test the change touches: `cargo test --locked <name>` or `npx vitest run <file>`. Run the full checks and tests at the gates the `implement` skill names.

**Time limit of the suite.** A full run on 24 December 2026 took 13 min 9 s for the server (94 tests) and 74 s for the client (188 tests in 52 files), on a 4-core machine that other builds kept at a load of 7 to 9. Those figures are too slow to be the baseline. The commands ticket times the suite again on a quiet machine and writes the limit here. Until then the limit is 15 minutes for the server and 2 minutes for the client. A ticket that takes the suite past the limit says why in its closing comment, or brings it back under.

A change to Markdown under `docs/`, to `README.md` or to `prototype/` is documentation: it runs no suite and no live acceptance.

## Live acceptance

This is the documented procedure the `implement` skill asks for, so it needs no approval. It touches a copy of the data on this machine and nothing else.

- **The data.** `/scratch/swolemate/snapshots/swolemate-2026-12-24.db` is a copy of the live database taken on 24 December 2026, with every login removed: accounts are named `user1` to `user5`, no password works, and it holds no session and no token. It has 5 accounts, 154 sessions and 2,694 sets. It is read-only. Make a working copy with `install -m 644 /scratch/swolemate/snapshots/swolemate-2026-12-24.db /scratch/swolemate/live/database/swolemate.db` (a plain `cp` keeps the read-only mode and the server stops at its first write). A pass may wipe and rebuild `/scratch/swolemate/live/database/`.
- **Which account.** `user4` logs the most now (49 sessions, the latest in December 2026) and is the one to judge a screen by. `user1` has the longest history (67 sessions) and is the admin. `user3` has 3 sessions, the nearest thing to a new account.
- **The server.** Start it from the copy's folder, so it reads that folder's `server.env` and database: `cd /scratch/swolemate/live && cargo run --locked --manifest-path <checkout>/server/Cargo.toml`, in the background, and keep its PID. `/scratch/swolemate/live/server.env` sets port 2469, `DATABASE_URL=sqlite:database/swolemate.db`, `APP_ENV=development` and `AUTO_CLOSE_INACTIVITY_MINUTES=0`. The server reads `server.env` from the folder it starts in, then from the two folders above, and that file wins over the shell's variables: to change a setting for a pass, edit that file and put it back. A pass about auto-closing sets the minutes there.
- **The client.** `cd client && npm run build`, then `npm run preview -- --host 127.0.0.1 --port 2470 --strictPort` in the background, PID kept. It sends `/api` to the server on 2469. Judge screens on this built client, not on `npm run dev`, which showed spinners and wrong figures on 24 December 2026. The preview sends no `Content-Security-Policy` header, whatever `vite.config.ts` lists, and under the policy of `client/nginx.conf` as written no page starts (issue #39, which replaces this sentence when it ships). Until then a pass about what the policy blocks adds that policy to each page inside its browser, with the hash of the page's own inline start script added to `script-src`, and judges only pages that showed their content.
- **Signing in.** No password works on the copy, so give the browser a session directly. Make a random token, store its SHA-256 in the copy, and set the cookie `swolemate_session` to the token for `localhost`:
  `tok=$(openssl rand -hex 32); sqlite3 /scratch/swolemate/live/database/swolemate.db "INSERT INTO sessions (user_id, session_hash, expires_at) VALUES (4, '$(printf %s "$tok" | sha256sum | cut -d' ' -f1)', strftime('%Y-%m-%dT%H:%M:%f+00:00','now','+85 days'))"`.
  Keep the expiry more than 30 days away: the server replaces a session that is closer to its end, and the cookie you hold stops working. Keep the token in a file with mode 600 under `/scratch/swolemate/live/`, never in a command another program can read later, and never in the repo.
- **The browser.** `~/.claude/docs/browser-testing.md` says how to drive one. Dismiss the "What's new" dialog first. With service workers blocked, every page logs the console error `sw registration failed`: that one is the block itself, not a fault. On 24 December 2026 WebKit hung when going to `/progress` on the built client with the service worker on; a pass that is not about offline use starts its browser with service workers blocked.
- **Stopping.** Stop the server and the client by the PIDs you kept, each in a command of its own, then check ports 2469 and 2470 are free.
- **Outside services.** The built client adds one script from the owner's analytics server, `analytics.battercloud.cc`, to every page (`client/src/routes/+layout.svelte`). Answer that address inside the pass's browser with an empty script, so no test page view leaves this machine. The app calls nothing else. The agent door and its sign-in are exercised against the server on the copy.
- **The live app** takes no part in a pass. A change reaches it only through a release.

## Releasing

The live app is public and other people use it. A ticket of the December 2026 round ends at its merged pull request. One gated ticket releases everything on the owner's word (`docs/decisions.md`, "Going live"). Do not build an image, bump a version, merge into `main` or tag unless your ticket is that one.

A release is a squash merge of `development` into `main`, a tag `v<version>`, then `development` realigned to `main`:

1. Confirm the squash merge is on the remote `main`.
2. Stop if the working tree is dirty.
3. Make a dated backup branch from `development` and push it to every remote.
4. Reset `development` to `origin/main` and push it with `--force-with-lease` to every remote.
5. Check the remote `development` and `main`.
