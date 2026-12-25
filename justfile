# One recipe per job, with the names Kamosu and Hatchdoor use. Run `just` with
# no argument to list them. AGENTS.md says when to use which.
#
# The build folder and cargo's own folder are left to the environment: a
# machine that keeps them on another disk says so in `CARGO_TARGET_DIR` or in
# cargo's settings.

backend_port := "2469"
frontend_port := "2470"

# Pid files and logs of the pair that is running. Ignored by git.
dev_dir := ".dev"

# The data copy that live acceptance runs on: the read-only snapshot, and the
# folder the working copy is made in, which must be outside this checkout.
snapshot := env("SWOLEMATE_SNAPSHOT", "/scratch/swolemate/snapshots/swolemate-2026-12-24.db")
export SWOLEMATE_COPY_DIR := env("SWOLEMATE_COPY_DIR", "/scratch/swolemate/live")
export SWOLEMATE_SERVER_PORT := backend_port
export SWOLEMATE_APP_URL := "http://localhost:" + frontend_port

# Node's own SQLite says it is experimental each time it is loaded.
node := "node --disable-warning=ExperimentalWarning"

[private]
default:
    @just --list --unsorted

# ── Checking ──────────────────────────────────────────────────────────────────

# Check formatting and lints, server then client. Changes nothing.
check: check-server check-client

# The query data comes before clippy, which stops at a query that has none
# without saying which recipe adds it.
#
# The server's half of `check`: rustfmt, server/.sqlx, and clippy with warnings as errors.
check-server:
    cd server && cargo fmt --check
    @{{ node }} client/tools/sqlx-data.mjs check
    cd server && cargo clippy --locked --all-targets -- -D warnings

# The client's half of `check`: svelte-check, Prettier, ESLint.
check-client: _client-deps
    cd client && npm run --silent check
    cd client && npm run --silent lint

# Rewrite the formatting `check` complains about, server and client.
format: _client-deps
    cd server && cargo fmt
    cd client && npm run --silent format

# After a change to a checked query (`query!` and its variants) or to the
# schema. It makes an empty database of its own in a scratch folder, and reads
# no other. Commit what it changes.
#
# Make server/.sqlx hold what the server's queries need, and nothing else.
sqlx-refresh:
    @{{ node }} client/tools/sqlx-data.mjs refresh

# Run every test, server then client. Needs no network and no `server.env`.
test: test-server test-client

# The server's tests. A name after it runs only the tests that hold it.
test-server name="":
    cd server && cargo test --locked {{ if name == "" { "" } else { quote(name) } }}

# The limit only stops a tool's test that never ends: 5 minutes, because some
# build an app and drive a browser. Without the forced exit such a test fails
# and its open handles still keep the run going. The app's own tests have their
# limits in client/vite.config.ts.
#
# Both halves run at once, because the tools' tests mostly wait. What those say
# is printed after the app's, and one half that fails does not stop the other.
#
# The client's tests, and those of the tools. A file under client/ after it runs only that.
test-client name="": _client-deps
    #!/usr/bin/env bash
    set -euo pipefail
    cd client
    name={{ quote(name) }}
    # `exec`, so that what is stopped below is the runner and not a shell around it.
    tools() { exec {{ node }} --test --test-timeout=300000 --test-force-exit "$1"; }
    case "$name" in
        "")
            said=$(mktemp)
            tools 'tools/*.test.mjs' > "$said" 2>&1 &
            runner=$!
            trap 'kill "$runner" 2>/dev/null || true; rm -f "$said"' EXIT
            failed=0
            npx --no-install vitest run || failed=1
            wait "$runner" || failed=1
            cat "$said"
            exit "$failed"
            ;;
        tools/*) tools "$name" ;;
        *) npx --no-install vitest run "$name" ;;
    esac

# Build the client's static files, then the server.
build: _client-deps
    cd client && npm run --silent build
    cd server && cargo build --locked

# Asks two databases on the network, so it is no part of `check`. Both halves
# run even when the first one fails. The server's half reads
# server/.cargo/audit.toml; the client's prints everything and fails from
# "high" up.
#
# List known vulnerabilities in the dependencies of the server and the client.
audit:
    #!/usr/bin/env bash
    set -uo pipefail
    failed=0
    if command -v cargo-audit >/dev/null; then
        (cd server && cargo audit) || failed=1
    else
        echo "error: cargo-audit is missing; \`cargo install --locked cargo-audit\` adds it" >&2
        failed=1
    fi
    (cd client && npm audit --audit-level=high) || failed=1
    exit "$failed"

# ── The development pair ──────────────────────────────────────────────────────

# Reads the checkout's own server.env. Safe to run again: whatever holds the
# two ports is stopped first, the data copy's pair included.
#
# Start the server and the client with hot reload, in the background.
dev-start: _client-deps dev-stop
    @mkdir -p {{ dev_dir }} && echo development > {{ dev_dir }}/running
    @just _start backend server cargo run --locked
    @just _start frontend client npx --no-install vite dev --host 0.0.0.0 --port {{ frontend_port }} --strictPort
    @echo "starting {{ SWOLEMATE_APP_URL }}; \`just dev-wait\` returns once it answers"

# Say what is running, since when, and how big the build folder is.
dev-status:
    #!/usr/bin/env bash
    set -uo pipefail
    for name in backend frontend; do
        pid=$(just _pid "$name")
        if [ -n "$pid" ]; then
            echo "$name: running on $(cat {{ dev_dir }}/running) (pid $pid, since $(ps -o lstart= -p "$pid" | xargs))"
        else
            echo "$name: not running"
        fi
    done
    folder=$(just _target-dir)
    [ ! -d "$folder" ] || echo "build folder: $folder ($(du -sh "$folder" 2>/dev/null | cut -f1))"

# Follow both logs. Ctrl+C stops following, not the app.
dev-logs:
    @tail -n 20 -F {{ dev_dir }}/backend.log {{ dev_dir }}/frontend.log

# Fails, with the end of the log, when a half has stopped or the time is up.
#
# Wait until the server and the client both answer.
dev-wait seconds="600":
    #!/usr/bin/env bash
    set -euo pipefail
    end=$((SECONDS + {{ seconds }}))
    for half in "backend http://127.0.0.1:{{ backend_port }}/api/health" "frontend http://127.0.0.1:{{ frontend_port }}/"; do
        read -r name url <<< "$half"
        until curl -fsS -o /dev/null --max-time 5 "$url" 2>/dev/null; do
            why=""
            if [ -z "$(just _pid "$name")" ]; then why="is not running"; fi
            if ((SECONDS >= end)); then why="did not answer within {{ seconds }} s"; fi
            if [ -n "$why" ]; then
                echo "error: the $name $why. The end of {{ dev_dir }}/$name.log:" >&2
                tail -n 15 "{{ dev_dir }}/$name.log" >&2 || true
                exit 1
            fi
            sleep 0.5
        done
    done
    echo "both answer: {{ SWOLEMATE_APP_URL }}"

# Each half is stopped with everything it started. Then whatever else holds
# one of the two ports is stopped too, such as a server started by hand.
#
# Stop the server and the client, and leave ports 2469 and 2470 free.
dev-stop:
    #!/usr/bin/env bash
    set -uo pipefail
    for name in backend frontend; do
        group=$(just _pid "$name")
        if [ -n "$group" ] && kill -TERM -- "-$group" 2>/dev/null; then
            for _ in $(seq 50); do
                kill -0 -- "-$group" 2>/dev/null || break
                sleep 0.1
            done
            kill -KILL -- "-$group" 2>/dev/null || true
            echo "stopped the $name"
        fi
        rm -f "{{ dev_dir }}/$name.pid"
    done
    for port in {{ backend_port }} {{ frontend_port }}; do
        for signal in TERM KILL; do
            fuser -s "$port/tcp" 2>/dev/null || break
            fuser -s -k "-$signal" "$port/tcp" 2>/dev/null
            for _ in $(seq 50); do
                fuser -s "$port/tcp" 2>/dev/null || break
                sleep 0.1
            done
        done
        if fuser -s "$port/tcp" 2>/dev/null; then
            echo "error: something still holds port $port" >&2
            exit 1
        fi
    done

# In a build folder other projects share, only this server's own package goes:
# the libraries it uses stay. In a folder inside this checkout, everything goes.
#
# Remove this server's own output from the Rust build folder.
dev-clean:
    @{{ node }} client/tools/dev-clean.mjs

# Build the client and run both halves in the foreground, on the development data.
prod-check: _client-deps dev-stop
    #!/usr/bin/env bash
    set -euo pipefail
    (cd client && npm run --silent build)
    trap 'kill 0' EXIT INT TERM
    (cd server && cargo run --locked) &
    (cd client && npm run preview -- --host 0.0.0.0 --port {{ frontend_port }} --strictPort) &
    wait

# ── Live acceptance: the built app on the data copy ───────────────────────────

# `just copy-start fresh` makes the working copy again from the read-only
# snapshot, which also ends every `dev-session`. Without `fresh`, the working
# copy is kept as the last run left it. The copy's server.env is written each
# time, so a setting for one pass goes in front of the command. The server
# closes no session by itself unless AUTO_CLOSE_INACTIVITY_MINUTES says so.
#
# Build the app and start it on the data copy. `fresh` rebuilds the copy.
copy-start fresh="": (_data-copy "check" fresh) build dev-stop (_data-copy "make" fresh)
    @mkdir -p {{ dev_dir }} && echo "the data copy" > {{ dev_dir }}/running
    @just _start backend {{ quote(SWOLEMATE_COPY_DIR) }} "$(just _target-dir)/debug/swolemate-server"
    @just _start frontend client npx --no-install vite preview --host 127.0.0.1 --port {{ frontend_port }} --strictPort
    @just dev-wait 60

_data-copy verb fresh:
    @{{ node }} client/tools/data-copy.mjs {{ verb }} {{ quote(snapshot) }} {{ quote(fresh) }}

# Stop the app on the data copy, and leave ports 2469 and 2470 free.
copy-stop: dev-stop

# The token goes in a file only this user can read, in the copy's folder. The
# account is user4 unless named. A label still signed in is handed back.
#
# Sign a test browser in to the data copy. Prints the cookie file's path.
dev-session label account="":
    @{{ node }} client/tools/dev-session.mjs start {{ quote(label) }} {{ quote(account) }}

# End the session `just dev-session <label>` made, and no other.
dev-session-end label:
    @{{ node }} client/tools/dev-session.mjs end {{ quote(label) }}

# At 390x844, 768x1024, 1280x900 and 1920x1080. Fails when a page logs a
# console error, scrolls sideways or could not be photographed. Add
# `--session <label>` for a session of your own, `--webkit` for Safari's
# engine, `--worker` to let the service worker run, and `--at <moment>` to
# hold the pages' clock where another run held it.
#
# Photograph paths of the running data copy at four sizes, into a folder.
[positional-arguments]
screens folder +paths: _client-deps
    @{{ node }} client/tools/screens.mjs "$@"

# Name the pictures that differ between two folders `just screens` filled.
[positional-arguments]
screens-same before after:
    @{{ node }} client/tools/screens-same.mjs "$@"

# ── The prototype ─────────────────────────────────────────────────────────────

# Serve the prototype on every interface, never cached, until Ctrl+C.
proto-serve port="2471":
    @echo "http://localhost:{{ port }}/index.html"
    @python3 prototype/serve.py {{ quote(port) }}

# ── Releasing ─────────────────────────────────────────────────────────────────

# A release is made by these two and by nothing else. AGENTS.md, "Releasing",
# says when. Each one run again after a failure carries on where it stopped.

# Needs a clean `development` and a "What's new" entry for the version. When
# the checks or the tests fail, the version is taken back and nothing is pushed.
#
# Set the version, check it, and open the release pull request. Merges nothing.
[positional-arguments]
release-prepare version:
    @{{ node }} client/tools/release-prepare.mjs "$@"

# Merges the release pull request as one commit, tags it, keeps a backup of
# `development`, puts `development` level with `main` on every remote, then
# runs the program SWOLEMATE_RELEASE_HOOK names, if any, with the version.
#
# Only on the owner's word: merge, tag and realign what release-prepare opened.
[positional-arguments]
release-publish version:
    @{{ node }} client/tools/release-publish.mjs "$@"

# ── Behind the recipes ────────────────────────────────────────────────────────

# Start one half in the background, in a folder of its choice, as a process
# group of its own. The server reads its settings and database from that folder.
# A command given to it holds no bare `--`: some versions of just take it away.
[positional-arguments]
_start half folder +command:
    #!/usr/bin/env bash
    set -euo pipefail
    logs="$PWD/{{ dev_dir }}"
    cd "$2"
    setsid "${@:3}" > "$logs/$1.log" 2>&1 &
    echo $! > "$logs/$1.pid"

# The process that runs one half, or nothing when it is not running. A process
# younger than the pid file only got the same number later, after a restart of
# the machine for one, and belongs to someone else.
_pid half:
    #!/usr/bin/env bash
    file="{{ dev_dir }}/{{ half }}.pid"
    pid=$(cat "$file" 2>/dev/null) || exit 0
    age=$(ps -o etimes= -p "$pid" 2>/dev/null) || exit 0
    if (($(date +%s) - age <= $(stat -c %Y "$file") + 2)); then echo "$pid"; fi

# Install the client's dependencies when there are none, or when the lockfile
# is newer than the last install. A node_modules that links to another disk
# stays a link: npm puts a plain folder in its place, which is moved back.
_client-deps:
    #!/usr/bin/env bash
    set -euo pipefail
    cd client
    if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
        echo "installing the client's dependencies"
        link=""
        [ ! -L node_modules ] || link=$(readlink -m node_modules)
        status=0
        npm ci --no-audit --no-fund || status=$?
        # After a failed install too, so the next one still finds the link.
        if [ -n "$link" ] && [ ! -L node_modules ]; then
            mkdir -p node_modules "$(dirname "$link")"
            rm -rf "${link:?}"
            mv node_modules "$link"
            ln -s "$link" node_modules
        fi
        exit "$status"
    fi

# The Rust build folder, as cargo itself settles it.
_target-dir:
    @cd server && cargo metadata --no-deps --offline --format-version 1 | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).target_directory'
