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
cache configuration rather than silently using localhost.

### Provision a new dev/test environment with Bicep

[`infra/main.bicep`](infra/main.bicep) is **create-only**: it creates a **new** Builder app with a
system-assigned identity, a dedicated Azure Managed Redis instance and a
`managedRedis` Connection. Redis defaults to Balanced B0 in West US 2, with no
high availability, TLS 1.2, port 10000, disabled access keys and the **NoCluster** policy supported by this
single-endpoint ioredis client. The Redis endpoint has public network access;
access still requires TLS and the selected app identity. There is no private
networking setup or automatic larger-SKU fallback. Review pricing and available
cache capacity before creating these billable development/test resources.

Builder remains in **West US 2**. Redis has independent optional `cacheLocation`
and `cacheSku` parameters. If what-if reports `CacheCapacityUnavailable`, choose
another cache region (for example `CACHE_LOCATION=westus3`) or SKU (for example
`CACHE_SKU=Balanced_B1`) after checking capacity and pricing. These examples do
not guarantee availability. The Connection and `redisHost` output read the
cache's actual hostname rather than constructing one from the Builder region,
so no host/mapping change is needed for a cross-region cache. Verify runtime
access after deployment and account for cross-region latency and egress costs.

The Redis data-policy assignment permits the dashboard commands and only the
`leaderboard`, `counter:*` and `demo:*` keys. It does not grant cron, raw-console
administration or `CONFIG`. `INFO` and `KEYS` expose instance metadata, which is
another reason to use only a dedicated disposable cache. With no saved scaling
policy, Builder defaults to zero to one HTTP replica and keeps the idle timeout.
The optional `enableCronPermissions` Bicep parameter defaults to `false`. Setting
it to `true` grants the extra cron hash/list commands, `cron:*` keys and the
database-0 expiration channel to the app identity. For a new cache, it also
defaults `notifyKeyspaceEvents` to `Ex`; otherwise that parameter defaults to
an empty string. You can explicitly set it to the desired notification event
string. These settings do not enable the runtime cron feature flag. Review the
data policy carefully: anyone allowed to use the console can then alter cron
jobs.

Prerequisites: Azure CLI with Bicep support, an explicitly chosen subscription,
an existing dev/test resource group, and permission to create Builder/Managed
Redis resources, enable the app's managed identity and assign Redis data access.
Use unique **new** app/cache names. Review the what-if; **do not rerun this
template over an existing configured app**, even after a partial deployment.
Its Builder PUTs can remove GitHub source settings and runtime variables. Use
the Redis-only update procedure below for an existing deployment.

The template first creates the source-free app with its system identity, then
grants that principal access to Redis and saves the Connection in a dependent
nested deployment. The second app PUT repeats the system-assigned identity;
it is intended only for the new app created by this template, not for updating
an app that already has source, variables, other connections or user identities.
Creating the app or cache can succeed even if a later identity or Connection
operation fails. Inspect partial results and recover the affected resources
individually; do not retry the whole create-only template.

```bash
SUBSCRIPTION='<subscription-id>'
RESOURCE_GROUP='<existing-devtest-resource-group>'
APP='<new-builder-app-name>'
CACHE='<new-managed-redis-name>'
LOCATION=westus2
CACHE_LOCATION=westus2  # Optional: e.g. westus3 if capacity is available there.
CACHE_SKU=Balanced_B0  # Optional: e.g. Balanced_B1 after reviewing pricing.
ENABLE_CRON=false  # Set true only after restricting app access.
REPOSITORY=nirmash/embr-cache-template
BRANCH=main  # For pre-merge testing, use copilot/cron-keyspace-notifications.

case "$ENABLE_CRON" in true|false) ;; *) echo 'ENABLE_CRON must be true or false' >&2; exit 1 ;; esac

az deployment group what-if \
  --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
  --template-file infra/main.bicep \
  --parameters appName="$APP" cacheName="$CACHE" location="$LOCATION" \
    cacheLocation="$CACHE_LOCATION" cacheSku="$CACHE_SKU" enableCronPermissions="$ENABLE_CRON" \
    repository="$REPOSITORY" branch="$BRANCH"

# Run only after reviewing the planned resources, costs and permissions.
az deployment group create \
  --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
  --template-file infra/main.bicep \
  --parameters appName="$APP" cacheName="$CACHE" location="$LOCATION" \
    cacheLocation="$CACHE_LOCATION" cacheSku="$CACHE_SKU" enableCronPermissions="$ENABLE_CRON" \
    repository="$REPOSITORY" branch="$BRANCH"
```

For a new deployment, `ENABLE_CRON=true` provisions cron Redis permissions and
expiration notifications (`Ex`). The separate Builder runtime variable
`ENABLE_CRON_ENGINE=true` and an app redeployment are still required; restrict
app access first.

**Provisioning is not source authorization or application deployment.** The
template deliberately creates a source-free Builder resource and outputs the
intended repository/branch without claiming to connect them. A fresh GitHub
connection requires caller-bound GitHub authorization and App Service Builder
GitHub App repository access; these cannot be supplied by a secret-free template.
No token or credential is a template parameter or output.

Follow the [template provisioning guide](https://builder.appservice.azure.com/docs/guides/provision-with-templates/)
and [source-control guide](https://builder.appservice.azure.com/docs/guides/source-control/).
With Builder CLI, Node.js 22+ and `gh` installed, check the installed command
help before these separate steps. Reuse an existing sign-in where possible;
complete GitHub App consent for the intended repository yourself.

```bash
builder login
builder account show
builder source login github
REPOSITORY_ID="$(gh api "repos/$REPOSITORY" --jq .id)"
builder app source connect github \
  --name "$APP" --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
  --repository "$REPOSITORY" --repository-id "$REPOSITORY_ID" \
  --branch "$BRANCH" --root-directory "."

# A new GitHub connection defaults to automatic deployments. Keep this review
# environment manual; omit this update only if you want later pushes to deploy.
builder app update --name "$APP" --subscription "$SUBSCRIPTION" \
  --resource-group "$RESOURCE_GROUP" --auto-deploy-enabled false

builder app deploy --name "$APP" --subscription "$SUBSCRIPTION" \
  --resource-group "$RESOURCE_GROUP"
builder app show --name "$APP" --subscription "$SUBSCRIPTION" \
  --resource-group "$RESOURCE_GROUP"
```

Wait for source integration to be `Configured` before deploying. Saving the
Connection or creating the ARM resources does not prove runtime Redis access;
allow identity/data-policy propagation, verify deployment completion and perform
the app checks below. A failed operation is not permission to broaden grants or
turn on key authentication.

The template follows the
[Builder ARM reference](https://builder.appservice.azure.com/docs/reference/arm-api/),
[managed identity guide](https://builder.appservice.azure.com/docs/guides/managed-identity/),
[Azure Managed Redis clustering guide](https://learn.microsoft.com/azure/redis/choose-clustering-policy)
and [Entra authentication guide](https://learn.microsoft.com/azure/redis/entra-for-authentication).
It uses the `2026-09-01-preview` Builder API, `2026-02-01-preview` Redis
database API and `2026-05-01-preview` Redis custom-ACL assignment API. Some
Bicep releases lack Builder preview type metadata (BCP081); compilation alone
cannot validate that provider's complete schema.
Verify the selected API versions and behavior in your own subscription.

### Update Redis permissions on an existing deployment

Do not rerun `infra/main.bicep`. The separate
[`infra/redis-permissions.bicep`](infra/redis-permissions.bicep) targets only
the named cache's `default/pulseboard` access-policy assignment. It **replaces
that assignment's ACL and principal** with the template values; in the default
incremental deployment mode it does not update the Builder app, cache or
database settings. Never use complete deployment mode here. Confirm the app's
current system-assigned principal ID and existing policy before applying it. For
example:

Set `ENABLE_CRON=true` to opt in to the following existing-cache steps; the
default `false` skips them. Review the policy what-if before running the create
command. These commands require Azure CLI and Python 3.

```bash
ENABLE_CRON=false  # Set true only after restricting app access.
PRINCIPAL_ID='<builder-app-system-assigned-principal-object-id>'

case "$ENABLE_CRON" in true|false) ;; *) echo 'ENABLE_CRON must be true or false' >&2; exit 1 ;; esac
if [ "$ENABLE_CRON" = true ]; then
  az deployment group what-if \
    --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
    --template-file infra/redis-permissions.bicep \
    --parameters cacheName="$CACHE" principalId="$PRINCIPAL_ID" enableCronPermissions=true
fi
```

After reviewing what-if, run:

```bash
if [ "$ENABLE_CRON" = true ]; then
  az deployment group create \
    --subscription "$SUBSCRIPTION" --resource-group "$RESOURCE_GROUP" \
    --template-file infra/redis-permissions.bicep \
    --parameters cacheName="$CACHE" principalId="$PRINCIPAL_ID" enableCronPermissions=true
  ./scripts/enable-keyspace-notifications.sh "$SUBSCRIPTION" "$RESOURCE_GROUP" "$CACHE"
  echo 'Set Builder runtime ENABLE_CRON_ENGINE=true and redeploy the app.'
fi
```

The script reads the existing database properties and PUTs them back with
`notifyKeyspaceEvents=Ex`, then waits up to 30 minutes and verifies the value.
It replaces the existing event types: if others are needed, pass the complete
desired event string as a fourth argument (for example `KEA`), including `E` and
`x` for cron. Do not change the database concurrently; a full PUT can overwrite
changes made after the initial read. Review the
[Azure Managed Redis notification guide](https://learn.microsoft.com/azure/redis/enable-redis-keyspace-notifications)
before making changes. Alternatively, configure event types in Azure Portal
**Advanced settings > Keyspace notification**. To remove cron permissions,
run the policy-only template with `enableCronPermissions=false`; that does not
change notification settings or the app runtime flag.

### Connect an existing cache

Prefer Builder's
[managedRedis Connection](https://builder.appservice.azure.com/docs/guides/connect-to-services/)
with a **system-assigned app identity**, matching the template. The app reads
`REDIS_HOST`, `REDIS_PORT`, generated `REDIS_USERNAME` (the selected principal's
object ID, not its client ID) and `REDIS_TLS=true` at server runtime only.
The Connection's pending `username` value is intentionally empty: Builder
resolves the selected identity's current principal ID during deployment.
It requests `https://redis.azure.com/.default` through `ManagedIdentityCredential`,
checks the token principal against the Connection and renews Redis `AUTH` before
expiry. Failed renewal is logged and a connection is closed if credentials expire.
There is no developer credential-chain fallback, global `AZURE_CLIENT_ID`
selection, build-time credential or stored token. User-assigned identity selection
is not implemented in this sample.

Remove `REDIS_URL` before using these mappings: mixed or incomplete configuration
fails explicitly. Use NoCluster; this client does not implement OSS cluster
discovery. The preview catalog's presence is not proof of qualified hosted access.

For local development or an existing password-based Redis/Valkey instance,
`REDIS_URL` remains available. Set it
in Builder's Portal **Variables**, selecting **App runtime only** (never Build).
Verify the saved target; if runtime-only variables are unavailable, do not put a
credential in build-visible variables. Enter its value through the masked Portal
UI, not source, a manifest, CLI arguments
or a frontend `VITE_*` variable. The URL shape is
`rediss://<username>:<URL-encoded-password>@<host>:<tls-port>/0`;
use the provider's actual endpoint/port and percent-encode credentials.
Remote plaintext `redis://` URLs are rejected. TLS certificate verification is
not disabled.

Never paste an Entra token into `REDIS_URL`; it will expire without this mode's
managed-identity renewal. Neither mode implies an embedded Builder cache.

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
the restriction. Both endpoints lack application-level authorization. Restrict
visitors with Builder sign-in and appropriate authorization before enabling either;
do not expose them anonymously.

To enable only the console, set `ENABLE_REDIS_CLI=true` at app runtime. It is
available in managedRedis and URL modes, but its commands remain subject to the
identity's Redis ACL and the server blocklist. The template permits the dashboard
commands plus `TYPE` and `PTTL` on its demo keys; other console commands may
return `NOPERM`. `KEYS` and `INFO` can expose instance metadata. The console is
not a security boundary and can modify or delete permitted data.

To opt into cron separately, set `ENABLE_CRON_ENGINE=true` **only after
restricting app access**. Cron accepts shell commands and outbound HTTP requests;
existing persisted jobs can execute as soon as the engine starts. The legacy
`ENABLE_ADMIN_FEATURES=true` enables both features in URL mode for compatibility,
but in managedRedis mode it enables **only the console** and logs that cron
requires the separate opt-in. Failed cron startup is logged and leaves the rest
of the application and its health endpoint running; the cron API returns 503.

For **trusted local use**, the legacy flag can enable both demos:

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
only in URL mode for disposable local Redis. It is off by default. Azure Managed
Redis disables `CONFIG SET`; configure `notifyKeyspaceEvents` to include `Ex` in
the database resource or its Azure Portal Advanced settings instead. Follow the
[Azure Managed Redis notification guide](https://learn.microsoft.com/azure/redis/enable-redis-keyspace-notifications)
and preserve the existing cache/database configuration when updating it.
Automatic `CONFIG SET` replaces the entire Redis setting, so never use it on a
shared service.
Denied configuration/subscription is logged; basic cache features can still work,
but cron requires separate verification. Events can be lost during disconnects,
including subscriber token refresh; multiple app replicas can execute a job more
than once. Keep the optional
cron demo to one instance; it is not a reliable job service.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Express listening port; matches the manifest |
| `NODE_ENV` | unset locally | Builder startup sets `production` |
| `REDIS_URL` | `redis://127.0.0.1:6379` locally | URL mode; remote URLs must use `rediss://`; mutually exclusive with Connection mappings |
| `REDIS_HOST`, `REDIS_PORT` | from Connection | Managed Redis host and TLS port (10000 in the template) |
| `REDIS_USERNAME` | generated by Connection | System-assigned identity principal/object ID |
| `REDIS_TLS` | from Connection | Must be `true` in managed-identity mode |
| `ENABLE_REDIS_CLI` | `false` | Opt into the raw Redis console only; restrict visitor access first |
| `ENABLE_CRON_ENGINE` | `false` | Opt into cron shell/HTTP actions; restrict visitor access first and configure Redis permissions/notifications |
| `ENABLE_ADMIN_FEATURES` | `false` | Legacy: console and cron in URL mode; console only in managedRedis mode |
| `REDIS_CONFIGURE_NOTIFICATIONS` | `false` | Optional local `CONFIG SET`; used only when admin features are enabled |
| `DESTINATION_DIR` | supplied by Builder | Required by `npm run build:builder` |

## Checks

```bash
npm run build
npm test
```

Unit tests use fake credentials/timers to check identity selection, token renewal,
reconnection credentials and expiry failures; they never request Azure tokens.
The smoke tests start an isolated process and use a deliberately unavailable loopback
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
| GET | `/api/features` | Console and cron availability |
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
