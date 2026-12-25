#!/usr/bin/env bash
# Prepares a fresh Claude Code cloud machine for this repo: the outside
# libraries of both halves, downloaded and, for the server, compiled. The setup
# script of the machine (scripts/cloud-setup.sh of BattermanZ/batterskills)
# runs it as root from the repo's root, stops it after 200 seconds and keeps
# the disk for later sessions. What is not finished by then, a session's first
# `just check` or `just test` does. Safe to run again.
#
# It holds no secret, and builds none of this repo's own code.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Rust's tools are not on every shell's PATH there.
PATH="$HOME/.cargo/bin:$PATH"

# npm refuses to install the client's packages under another Node than the one
# .nvmrc names. The machine starts with another one, and keeps this one in
# /opt. The links make it the Node of the sessions too: ~/.local/bin comes
# first on their PATH.
major=$(<.nvmrc)
if [ -x "/opt/node$major/bin/node" ]; then
    mkdir -p "$HOME/.local/bin"
    ln -sfn "/opt/node$major/bin/"{node,npm,npx} "$HOME/.local/bin/"
fi
PATH="$HOME/.local/bin:$PATH"
echo "node $(node --version), $(cargo --version)"

# The downloads come first, both at once. Each half goes on without the other.
failed=0
just _client-deps &
client=$!
(cd server && cargo fetch --locked) || failed=1

# Then the server's libraries, as `just check-server` and `just test-server`
# compile them. They are compiled for an empty package that has the server's
# dependencies and a name of its own. The name matters: under the server's
# name, cargo takes the empty package's result for the server's, and a check of
# the real code passes without looking at it.
server_libraries() (
    set -e
    target=$(just _target-dir)
    empty=$(mktemp -d)
    trap 'rm -rf "$empty"' EXIT
    for file in Cargo.toml Cargo.lock; do
        sed 's/^name = "swolemate-server"$/name = "cloud-prepare"/' "server/$file" > "$empty/$file"
        if grep -q '"swolemate-server"' "$empty/$file" || ! grep -q '^name = "cloud-prepare"$' "$empty/$file"; then
            echo "error: the server's package has another name in $file; put it in this script" >&2
            exit 1
        fi
    done
    mkdir "$empty/src" "$empty/tests"
    touch "$empty/src/lib.rs"
    for test in server/tests/*.rs; do touch "$empty/tests/${test##*/}"; done
    cd "$empty"
    export CARGO_TARGET_DIR="$target"
    cargo clippy --offline --lib --tests
    cargo test --offline --lib --no-run
)
server_libraries & server=$!
wait "$server" || failed=1

wait "$client" || failed=1
echo "done after $SECONDS s, failed=$failed"
exit "$failed"
