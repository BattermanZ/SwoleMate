<p align="center">
  <img src="assets/logo.svg" alt="SwoleMate" width="88">
</p>

<h1 align="center">SwoleMate</h1>

<p align="center">
  <a href="https://github.com/BattermanZ/SwoleMate/tags"><img alt="Version" src="https://img.shields.io/github/v/tag/BattermanZ/SwoleMate?label=version&sort=semver"></a>
  <a href="LICENSE"><img alt="License: AGPL v3" src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg"></a>
  <a href="server"><img alt="Backend: Rust" src="https://img.shields.io/badge/backend-Rust%20%2F%20Actix-orange"></a>
  <a href="client"><img alt="Frontend: SvelteKit" src="https://img.shields.io/badge/frontend-SvelteKit-ff3e00"></a>
  <a href="#running-with-docker-or-podman"><img alt="Docker | Podman" src="https://img.shields.io/badge/runs%20on-Docker%20%7C%20Podman-2496ED"></a>
</p>

A self-hosted, phone-first workout logger. Log sets while you lift, keep your history on your own server, and review progress from any screen.

SwoleMate is built for the gym floor, not for filling in a spreadsheet afterward. Start from a plan or a blank session, log reps, weights, timed sets, and notes, then inspect your training history and trends. The app is a SvelteKit progressive web app backed by a Rust API and SQLite.

<p align="center">
  <img src="assets/screenshots/today-hero.png" width="300" alt="Live session on the Today screen: elapsed time, exercises, sets, and volume">
</p>

## Highlights

- Phone-first session logging: exercises, sets, timed sets with countdown timers, a rest timer that starts by itself, notes, per-side weights, optional equipment settings.
- Plans: ordered lists of exercises you can start a session from and log through one exercise at a time.
- History with a search over your notes, exercises and plans, and full session detail with editable start and end times.
- Progress: every exercise with its trend (up, holding or down), its own page with a chart and every session, a training calendar, the last 30 days against the 30 before, and your newest bests.
- Optional offline logging on the Today page (local-first queue that syncs once you're back online).
- Automatic weekly backups with a retention policy, plus admin-triggered manual backups and restore.
- Admin-only user management, so one person can run it for a household without giving everyone admin rights.
- An MCP endpoint so you can connect compatible AI tools to your own data using a personal token.

## Who it's for

- People who want their workout history on their own hardware, not a fitness company's cloud.
- People who log sets mid-workout on a phone and want that to be fast, not a chore.
- People comfortable running a couple of Docker or Podman containers, or building from source.

**SwoleMate is not:**

- A hosted service. There is no managed instance; you run your own.
- A multi-tenant gym platform, coaching app, or social feed. It has users and an admin role, but it is built for a household, not an organization.
- Ready for direct public exposure by itself. Put it behind your own HTTPS reverse proxy.

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/today-logging.png" width="100%" alt="Logging a set: reps and weight steppers with a big Log set button">
      <p align="center"><sub><b>Log as you lift</b>: tracking modes, completed sets, steppers, and notes</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/timer-mobile.png" width="100%" alt="Full-screen countdown timer for a one-minute plank set, with pause and restart controls">
      <p align="center"><sub><b>Stay focused</b>: a full-screen countdown for timed sets</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="assets/screenshots/progress-desktop.png" width="820" alt="Progress dashboard on desktop: training calendar heatmap and exercise charts">
  <br><sub><b>Review the work</b>: training calendar, records, comparisons, and exercise trends on desktop</sub>
</p>

## How it works

- You sign in with a username and password (cookie session, no third-party auth).
- You start a session, add exercises, then add sets and notes as you go.
- Marking an exercise done locks its inputs until you explicitly reopen it, so you can't accidentally edit a finished set mid-workout.
- If you forget to end a session, the server closes it automatically after 30 minutes of inactivity by default (configurable, see [Configuration](#configuration)). An auto-closed session ends at the last thing you logged, and is flagged "Auto-closed". Tapping "End session" long after the last thing you logged ends it there too.
- Everything lives in a SQLite file on your server. Backups are `.tar.gz` snapshots you can download or restore from the UI.

## Quick start

### Running with Docker or Podman

SwoleMate ships two Dockerfiles (`server/Dockerfile`, `client/Dockerfile`) and a `docker-compose.yml` that builds both from source. It works with `docker compose` or `podman compose` interchangeably.

1. Clone the repo and create your backend config:

   ```bash
   git clone https://github.com/BattermanZ/SwoleMate.git
   cd SwoleMate
   cp server.env.example server.env
   ```

2. Edit `server.env` and set at least:

   ```bash
   APP_ENV=production
   BOOTSTRAP_ADMIN_PASSWORD=<a strong password, at least 12 characters>
   ```

3. The included [`docker-compose.yml`](docker-compose.yml) builds both services from source; optionally edit `TZ` (defaults to UTC, used for weekly backup scheduling):

   ```yaml
   services:
     client:
       build: ./client
       container_name: swolemate-client
       ports:
         - "2470:2470" # Frontend port
       restart: unless-stopped
       depends_on:
         - server

     server:
       build: ./server
       container_name: swolemate-server
       expose:
         - "2469" # Backend port (internal)
       working_dir: /data
       user: "1000:1000" # match your host UID/GID so SQLite can write
       volumes:
         - ./database:/data/database
         - ./backups:/data/backups
         - ./server.env:/data/server.env:ro
       environment:
         - TZ=Etc/UTC # set to your local timezone; used for weekly backup scheduling
         - TRUST_PROXY_HEADERS=true
       restart: unless-stopped
       networks:
         default:
           aliases:
             - swolemate-server
   ```

4. Build and start:

   ```bash
   docker compose up -d --build
   # or, with Podman:
   podman compose up -d --build
   ```

5. Open `http://localhost:2470` and sign in with `admin` / the password you set in `server.env`. You'll be forced to change it on first login.

### Running from source (development)

This path requires Rust, Node.js 24, npm, and [`just`](https://github.com/casey/just). Copy `server.env.example` to `server.env` and set `BOOTSTRAP_ADMIN_PASSWORD` in it to a password of at least 12 characters, then:

```bash
just dev-start   # installs the frontend dependencies the first time
just dev-wait    # returns once the server is compiled and both answer
```

Open `http://localhost:2470` and sign in with `admin` / that password. Stop both services with `just dev-stop`.

The frontend runs on port `2470` and proxies API requests to the backend on port `2469`. Logs and process IDs live under `.dev/`, and `just dev-logs` follows them. `just` lists the other recipes: checks, tests, builds, audits.

## Data and safety defaults

- **Storage**: a single SQLite file (default `database/swolemate.db`). There is no external database or third-party fitness service.
- **Backups**: `.tar.gz` archives containing a consistent DB snapshot. Auto backups run weekly (Monday 01:00 local time). Retention keeps the most recent 6 weekly backups plus 1 monthly checkpoint for each of the last 6 months (max 12 total). Admins can also trigger manual backups and restores from the UI. A backup the server cannot bring up to its own version is refused, and the current data stays in use. One from before accounts needs a valid `BOOTSTRAP_ADMIN_PASSWORD`.
- **Auth**: passwords are hashed server-side. Browser sessions use HttpOnly, SameSite=Lax cookies. Production cookies are Secure and require HTTPS.
- **Roles**: admin users manage other users and backups; normal users can only see and log their own data.
- **Forced password changes**: the bootstrap admin account and any user whose password an admin resets are forced to change it on next login. Existing databases upgraded from before v2.1.0 are not forced by default.
- **MCP tokens**: personal, revocable, bearer tokens created from `Settings > AI access`, shown once on creation. They are separate from the browser session and only grant what the token's scopes allow.
- **Public access**: the bundled services do not terminate TLS. Use a trusted reverse proxy, set `APP_ENV=production`, and expose only the proxy.

## Configuration

Backend configuration is environment variables. See `server.env.example` for the full, commented list. The ones you're most likely to touch:

| Variable | Default | Purpose |
|---|---|---|
| `SERVER_PORT` | `2469` | Backend listen port |
| `DATABASE_URL` | `sqlite:database/swolemate.db` | SQLite file location |
| `APP_ENV` | `development` | `development` or `production`; controls Secure cookies |
| `BOOTSTRAP_ADMIN_USERNAME` | `admin` | Username for the initial admin account |
| `BOOTSTRAP_ADMIN_PASSWORD` | none | Password for the initial admin account, at least 12 characters. Needed at the first start, and to upgrade a database from before accounts, in development too |
| `CORS_ALLOWED_ORIGINS` | none | Comma-separated allowed origins; recommended for production |
| `MCP_PUBLIC_BASE_URL` | none | Set to your public app URL if you expose MCP |
| `ENABLE_HSTS` / `HSTS_MAX_AGE` | off | Only if you always serve over HTTPS; works with `APP_ENV=production` only |
| `AUTO_CLOSE_INACTIVITY_MINUTES` | `30` | Minutes of inactivity before an active session auto-closes; `0` disables it |
| `TRUST_PROXY_HEADERS` | `false` | Trust `X-Real-IP` for rate limiting; only enable if the server is reachable exclusively through your proxy |

## Deploying behind a reverse proxy

Recommended production routing is same-origin, so cookies and CORS stay simple:

- Serve the frontend at `https://your-domain/`.
- Proxy `https://your-domain/api/...`, `/mcp`, `/oauth/...`, and `/.well-known/...` to the backend container on port `2469`.

In production (`APP_ENV=production`) session cookies are Secure, so the app must be served over HTTPS. The backend's distroless image has no shell, so it can't `chown` volumes at runtime; if you bind-mount an existing (legacy) database created on the host, run the server container as your host UID/GID (`user: "1000:1000"`) so SQLite can write WAL/SHM files and migrations can run.

## Testing

**Backend**
```bash
cd server
cargo test
```

**Frontend**
```bash
cd client
npm run test:unit
npm run check
npm run lint
```

## Troubleshooting

**Server starts but the frontend can't reach it (CORS errors in the browser console)**
`CORS_ALLOWED_ORIGINS` (or `FRONTEND_URL` as a fallback) doesn't match the origin you're loading the app from exactly, including scheme and port. Cookie auth requires an explicit origin match; wildcards don't work.

**Login works but every request after it 401s**
Usually a Secure-cookie mismatch: `APP_ENV=production` marks the session cookie Secure, so it's silently dropped by browsers over plain HTTP. Either serve over HTTPS or set `APP_ENV=development` for local/non-TLS testing.

**Backend container starts, then crashes writing to the database**
The distroless server image runs as a fixed non-root user and cannot `chown` volumes itself. If `./database` or `./backups` on the host are owned by a different UID, either `chown` them to match, or set `user: "1000:1000"` (or your host UID) in the compose file.

**A session I forgot to end shows a strange duration**
The server auto-closes inactive sessions after `AUTO_CLOSE_INACTIVITY_MINUTES` (default 30). It ends the session at the last thing you logged (a set, or an exercise you added), so a session you walked away from early looks shorter than the time you spent at the gym. "End session" tapped more than that limit after the last thing logged ends the session there as well. Auto-closed sessions are flagged in History. "Edit times" on the session in History corrects its start and end, and an agent can do so through the agent door's `update_workout_times`. A session closed with nothing logged has no length, and is left out of the session count and the average length. If you log again within two hours of the last thing logged, from a page that still shows the session, it carries on.

## Project structure

```
SwoleMate/
├── assets/                 # logo + README screenshots
├── client/                 # SvelteKit frontend (static build + nginx container)
├── server/                 # Rust backend
│   ├── src/                # app code (routes, db modules, middleware)
│   ├── tests/              # integration tests
│   ├── examples/           # makes the empty database the SQL queries are checked against
│   └── .sqlx/              # SQLx offline metadata (checked into git)
├── scripts/                # helper scripts (node)
├── docker-compose.yml      # builds client + server from source
├── server.env.example      # documented backend env vars
└── README.md
```

The helper scripts have their own dependencies. `sqlite3` needs its install
script to fetch or build its native binding, so name it after the install:

```bash
cd scripts
npm ci
npm rebuild --ignore-scripts=false sqlite3
```

## License

[GNU AGPLv3](LICENSE).
