# PulseBoard - App Service Builder Redis sample

A real-time React dashboard and Express API demonstrating Redis/Valkey sorted
sets, atomic counters and expiring cache entries. One Node.js web component
serves both the frontend and API at their existing URLs.

This sample targets [App Service Builder](https://builder.appservice.azure.com/docs/)
Preview for **development/test**, in West US 2. It does not provision Redis and is
not a production application. The repository name is unchanged.

## Local development

Use Node.js 24 and a disposable local Redis/Valkey instance on `127.0.0.1:6379`.
Do not point this sample at a database containing real data.

```bash
npm ci
npm run dev
```

Open the Vite URL printed in the terminal (normally `http://localhost:5173`).
Vite proxies `/api` and `/health` to Express on port 3000.

To run the same single-server shape used on Builder:

```bash
npm run build
npm start
```

Open `http://localhost:3000`. The app seeds a leaderboard and counters on first
use. No `.env` loader is included; set variables in your shell or your process
manager. Keep local services and the demo server accessible only to trusted users.

## Prepare for Builder

The root [`builder.yaml`](builder.yaml) replaces the old `embr.yaml`.
It declares one **web** component, Node.js **24**, the `/` mount, port **3000**
and `/health`. Express binds `0.0.0.0` and honors `PORT`. Do not change this to a
static-only Vite component: that would drop the backend.

The custom build installs locked dependencies, builds the frontend, then runs
[`scripts/build-builder.js`](scripts/build-builder.js). It stages this complete
runnable output directly under Builder's `$DESTINATION_DIR`:

```text
dist/                    # Vite browser assets
server/                  # Express API, cache client and optional cron engine
scripts/                 # Demo scripts and build helper
package.json
package-lock.json
node_modules/            # Production dependencies, installed with npm ci --omit=dev
```

There is deliberately no static `output` field. Express serves `dist`, handles
SPA fallback and keeps `/api/*` and `/health` on the same origin. Vite and its
React build plugin are development dependencies, not runtime requirements.
The startup command sets `NODE_ENV=production`, which requires an explicit
`REDIS_URL` rather than silently using localhost.

### Connect a cache

Provisioning and deployment are separate actions; neither is performed by this
repository. Use a **dedicated, disposable, reachable Redis/Valkey instance** with
standard Redis protocol/password authentication and trusted TLS. Set `REDIS_URL`
in Builder's Portal **Variables**, selecting **App runtime only** (never Build).
Verify the saved target; if runtime-only variables are unavailable, do not put a
credential in build-visible variables. Enter its value through the masked Portal
UI, not source, a manifest, CLI arguments
or a frontend `VITE_*` variable. The URL shape is
`rediss://<username>:<URL-encoded-password>@<host>:<tls-port>/0`;
use the provider's actual endpoint/port and percent-encode credentials.
Remote plaintext `redis://` URLs are rejected. TLS certificate verification is
not disabled.

Builder's [Connections](https://builder.appservice.azure.com/docs/guides/connect-to-services/)
catalog also includes `managedRedis`. Prefer that route for an app implemented
for its identity contract, subject to current Preview qualification. This
sample's existing ioredis client uses a password URL, **not** the mapped
`REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_TLS`/Entra-token contract.
It does not acquire or refresh Entra tokens; do not paste a short-lived access
token into `REDIS_URL` or assume adding a Connection adapts this client. The
explicit TLS URL is the minimal existing-service configuration for this sample,
not a claim that Builder provisions an embedded/managed cache.

The cache must allow `PING`, `INFO`, `EXISTS`, `GET`, `SET`, `SETEX`, `TTL`, `INCR`,
`DEL`, `KEYS`, sorted-set operations and pipelines. The app uses `leaderboard`,
`counter:*`, `demo:*` and (only with privileged demos) `cron:*` keys. `KEYS` and
`INFO` may be restricted by hosted services. Use a small standalone/non-clustered
instance: this client is not cluster-aware, and keyspace notifications are not a
durable distributed scheduler. Do not share a production cache or broaden its
permissions/network exposure to accommodate the sample.

Save configuration before a separately authorized deployment. See the official
[manifest guide](https://builder.appservice.azure.com/docs/guides/builder-yaml/),
[runtime reference](https://builder.appservice.azure.com/docs/reference/runtimes/),
[variables guide](https://builder.appservice.azure.com/docs/guides/variables/)
and [Node.js tutorial](https://builder.appservice.azure.com/docs/tutorials/nodejs/).
For GitHub source, select the reviewed branch and the repository root; connecting
source can enable automatic deployments. Do not assume the old `autoDeploy`
manifest field exists. For local ZIP source, include root `builder.yaml` and the
source/build inputs (not just `dist`); exclude `.git`, `.env` and `node_modules`.
No Azure resources, account connection or deployment are implied by local setup.

After an actual deployment, verify `/`, a built asset, `/health` and bounded
counter/leaderboard/cache operations on the returned app URL. `/health` returns
200 only if Redis responds to `PING`, or 503 if it cannot; this alone does not
prove that all required commands are permitted. A local build does not verify
Builder activation, networking, credentials or runtime variable delivery.

## Demo features and safety

The default UI includes a sorted-set leaderboard, atomic counters, TTL cache
explorer and Redis memory/connection statistics. These demos intentionally let
visitors change and delete demo data without app-level authorization. Use only
disposable data and restrict visitors before sharing a hosted instance.

**Cron Engine and Redis CLI are disabled by default**, including their API routes
and the background cron subscriber. A disabled API returns 403; the UI explains
the restriction. This prevents unauthenticated visitors from submitting shell
commands, arbitrary HTTP requests or raw Redis commands in a new preview.

For **trusted local use only**, enable them explicitly:

```bash
ENABLE_ADMIN_FEATURES=true REDIS_CONFIGURE_NOTIFICATIONS=true npm start
```

Do not enable these features on an anonymously accessible deployment. The Redis
console's command blocklist is not a security boundary: permitted commands can
still modify/delete data and cron definitions. Existing persisted jobs can execute
when the engine is enabled. Restrict access independently before any hosted use.

The optional cron demo accepts five-field or six-field (including seconds) cron
expressions. It stores a trigger with a TTL; expiration notifications execute an
HTTP **PUT** or shell action and reschedule it. Redis must have
`notify-keyspace-events` including `E` and `x`, and allow subscription to
`__keyevent@<selected-db>__:expired`, hash/list commands and trigger writes.
`REDIS_CONFIGURE_NOTIFICATIONS=true` attempts `CONFIG SET notify-keyspace-events Ex`
for disposable local Redis. It is off by default because managed services may
deny `CONFIG`; configure notifications through the service administrator instead.
This option replaces that Redis setting, so never use it on a shared service.
Denied configuration/subscription is logged; basic cache features can still work,
but cron requires separate verification. Events can be lost during disconnects,
and multiple app replicas can execute a job more than once. Keep the optional
cron demo to one instance; it is not a reliable job service.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Express listening port; matches the manifest |
| `NODE_ENV` | unset locally | Builder startup sets `production` |
| `REDIS_URL` | `redis://127.0.0.1:6379` locally | Required in production; remote URLs must use `rediss://` |
| `ENABLE_ADMIN_FEATURES` | `false` | Explicit trusted-use opt-in for cron and raw Redis console |
| `REDIS_CONFIGURE_NOTIFICATIONS` | `false` | Optional local `CONFIG SET`; used only when admin features are enabled |
| `DESTINATION_DIR` | supplied by Builder | Required by `npm run build:builder` |

## Checks

```bash
npm run build
npm test
```

The smoke tests start an isolated process and use a deliberately closed loopback
Redis port; they check static/SPA serving, feature gates, URL validation and an
unhealthy cache response without contacting any external service. For a local
publication check, set `DESTINATION_DIR` to a new temporary directory and run
`npm run build:builder`, then run the staged server from that directory with a
disposable Redis URL. This verifies runnable packaging, not a hosted deployment.
If Builder CLI and its local analyzer prerequisites are already installed,
`builder manifest validate . --json` checks the existing manifest separately.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Redis-backed health check |
| GET | `/api/features` | Whether privileged demos are enabled |
| GET | `/api/stats` | Redis memory/connections and leaderboard size |
| GET/POST | `/api/leaderboard` | List/add players |
| POST/DELETE | `/api/leaderboard/:name/increment`, `/api/leaderboard/:name` | Boost/remove player |
| GET | `/api/counters` | List counters |
| POST | `/api/counters/:name/increment`, `/api/counters/:name/reset` | Increment/reset counter |
| POST | `/api/cache-demo/set` | Set a demo value with TTL |
| GET | `/api/cache-demo/get/:key`, `/api/cache-demo/keys` | Read/browse demo values |
| POST | `/api/cache-demo/flush` | Delete demo keys only |
| GET/POST | `/api/cron` | List/create jobs (privileged opt-in) |
| POST/DELETE | `/api/cron/:id/toggle`, `/api/cron/:id` | Toggle/delete job (privileged opt-in) |
| GET | `/api/cron/:id/logs` | Execution history (privileged opt-in) |
| POST | `/api/redis-cli` | Raw Redis command (privileged opt-in) |
