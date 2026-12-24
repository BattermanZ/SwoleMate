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
export SWOLEMATE_APP_URL := "http://localhost:" + frontend_port

# Node's own SQLite says it is experimental each time it is loaded.
tool := "node --disable-warning=ExperimentalWarning client/tools"

[private]
default:
    @just --list --unsorted

# ── Checking ──────────────────────────────────────────────────────────────────

# Check formatting and lints, server then client. Changes nothing.
check: check-server check-client

# The server's half of `check`: rustfmt, and clippy with warnings as errors.
check-server:
    cd server && cargo fmt --check
    cd server && cargo clippy --locked --all-targets -- -D warnings

# The client's half of `check`: svelte-check, Prettier, ESLint.
check-client: _client-deps
    cd client && npm run --silent check
    cd client && npm run --silent lint

# Rewrite the formatting `check` complains about, server and client.
format: _client-deps
    cd server && cargo fmt
    cd client && npm run --silent format

# Run every test, server then client. Needs no network and no `server.env`.
test: test-server test-client

# The server's tests. A name after it runs only the tests that hold it.
test-server name="":
    cd server && cargo test --locked {{ if name == "" { "" } else { quote(name) } }}

# The client's tests, then those of the tools behind these recipes.
test-client: _client-deps
    cd client && npm run --silent test:unit
    cd client && node --test --disable-warning=ExperimentalWarning 'tools/*.test.mjs'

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
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p {{ dev_dir }}
    logs="$PWD/{{ dev_dir }}"
    echo development > "$logs/running"
    cd server
    setsid cargo run --locked > "$logs/backend.log" 2>&1 &
    echo $! > "$logs/backend.pid"
    cd ../client
    setsid npm run dev -- --host 0.0.0.0 --port {{ frontend_port }} --strictPort > "$logs/frontend.log" 2>&1 &
    echo $! > "$logs/frontend.pid"
    echo "starting {{ SWOLEMATE_APP_URL }}; \`just dev-wait\` returns once it answers"

# Say what is running, since when, and how big the build folder is.
dev-status:
    #!/usr/bin/env bash
    set -uo pipefail
    for name in backend frontend; do
        pid=$(cat "{{ dev_dir }}/$name.pid" 2>/dev/null)
        if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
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
            pid=$(cat "{{ dev_dir }}/$name.pid" 2>/dev/null || true)
            if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then why="is not running"; fi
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
        file="{{ dev_dir }}/$name.pid"
        [ -f "$file" ] || continue
        group=$(cat "$file")
        if kill -TERM -- "-$group" 2>/dev/null; then
            for _ in $(seq 50); do
                kill -0 -- "-$group" 2>/dev/null || break
                sleep 0.1
            done
            kill -KILL -- "-$group" 2>/dev/null || true
            echo "stopped the $name"
        fi
        rm -f "$file"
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

# In a build folder other projects share, only this server's own output goes.
# In a folder inside this checkout, everything does.
#
# Remove what building this project left in the Rust build folder.
dev-clean:
    @{{ tool }}/dev-clean.mjs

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
# copy is kept as the last run left it. AUTO_CLOSE_INACTIVITY_MINUTES and
# AUTO_CLOSE_POLL_SECONDS, set in front of the command, reach the server; it
# closes no session by itself otherwise.
#
# Build the app and start it on the data copy. `fresh` rebuilds the copy.
copy-start fresh="": build dev-stop
    #!/usr/bin/env bash
    set -euo pipefail
    case "{{ fresh }}" in "" | fresh) ;; *) echo "usage: just copy-start [fresh]" >&2; exit 1 ;; esac
    copy=$(realpath -m "$SWOLEMATE_COPY_DIR")
    case "$copy/" in "$(pwd -P)"/*) echo "error: the data copy cannot be inside the checkout: $copy" >&2; exit 1 ;; esac
    db="$copy/database/swolemate.db"
    if [ -n "{{ fresh }}" ] || [ ! -f "$db" ]; then
        if [ ! -f "{{ snapshot }}" ]; then echo "error: there is no snapshot at {{ snapshot }}" >&2; exit 1; fi
        mkdir -p "$copy/database"
        rm -f "$db" "$db-wal" "$db-shm"
        # Not `cp`: the server has to write to it, and the snapshot is read-only.
        install -m 600 "{{ snapshot }}" "$db"
        echo "made the working copy again from {{ snapshot }}"
    fi
    printf '%s\n' \
        "SERVER_PORT={{ backend_port }}" \
        "DATABASE_URL=sqlite:database/swolemate.db" \
        "FRONTEND_URL=$SWOLEMATE_APP_URL" \
        "APP_ENV=development" \
        "AUTO_CLOSE_INACTIVITY_MINUTES=${AUTO_CLOSE_INACTIVITY_MINUTES:-0}" \
        "AUTO_CLOSE_POLL_SECONDS=${AUTO_CLOSE_POLL_SECONDS:-60}" > "$copy/server.env"

    mkdir -p {{ dev_dir }}
    logs="$PWD/{{ dev_dir }}"
    checkout="$PWD"
    server="$(just _target-dir)/debug/swolemate-server"
    echo "the data copy" > "$logs/running"
    # From the copy's folder: the server reads the settings and the database there.
    cd "$copy"
    setsid "$server" > "$logs/backend.log" 2>&1 &
    echo $! > "$logs/backend.pid"
    cd "$checkout/client"
    setsid npm run preview -- --host 127.0.0.1 --port {{ frontend_port }} --strictPort > "$logs/frontend.log" 2>&1 &
    echo $! > "$logs/frontend.pid"
    cd "$checkout"
    just dev-wait 60

# Stop the app on the data copy, and leave ports 2469 and 2470 free.
copy-stop: dev-stop

# The token goes in a file only this user can read, in the copy's folder. The
# account is user4 unless named. A label still signed in is handed back.
#
# Sign a test browser in to the data copy. Prints the cookie file's path.
dev-session label account="":
    @{{ tool }}/dev-session.mjs start {{ quote(label) }} {{ quote(account) }}

# End the session `just dev-session <label>` made, and no other.
dev-session-end label:
    @{{ tool }}/dev-session.mjs end {{ quote(label) }}

# At 390x844, 768x1024, 1280x900 and 1920x1080. Fails when a page logs a
# console error, scrolls sideways or could not be photographed. Add
# `--session <label>` for a session of your own, `--webkit` for Safari's
# engine, `--worker` to let the service worker run, and `--at <moment>` to
# hold the pages' clock where another run held it.
#
# Photograph paths of the running data copy at four sizes, into a folder.
[positional-arguments]
screens folder +paths: _client-deps
    @{{ tool }}/screens.mjs "$@"

# Name the pictures that differ between two folders `just screens` filled.
[positional-arguments]
screens-same before after:
    @{{ tool }}/screens-same.mjs "$@"

# ── The prototype ─────────────────────────────────────────────────────────────

# Serve the prototype on every interface, never cached, until Ctrl+C.
proto-serve port="2471":
    @echo "http://localhost:{{ port }}/index.html"
    @python3 prototype/serve.py {{ quote(port) }}

# ── Behind the recipes ────────────────────────────────────────────────────────

# Install the client's dependencies when there are none, or when the lockfile
# is newer than the last install. npm puts a plain folder in the place of a
# node_modules that is a link to another disk.
_client-deps:
    #!/usr/bin/env bash
    set -euo pipefail
    cd client
    if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
        echo "installing the client's dependencies"
        npm ci --no-audit --no-fund
    fi

# The Rust build folder, as cargo itself settles it.
_target-dir:
    @cd server && cargo metadata --no-deps --offline --format-version 1 | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).target_directory'
