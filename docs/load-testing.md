# Load Testing

This repo now carries two `k6` harnesses under `tools/load-tests`:

- `scenario-catalog.json` + `scenarios/article-top-10.js`
  - the original generic traffic-pattern harness
- `auth-scenario-catalog.json` + `scenarios/app-veyviz-auth.js`
  - the production-safe authenticated harness for `https://app.veyviz.com`

The authenticated harness is the one to use for the current deployed product.

For occupancy hardening, the authenticated `k6` dashboard scenarios are not enough by themselves because they only read the dashboard path. The repo now also carries a topology-native occupancy validator that publishes into the real Redis occupancy stream and verifies the live dashboard contracts end to end.

## Authenticated Core-Ops Coverage

The authenticated harness logs in once during `setup()` through the real NextAuth + Keycloak flow, reuses the session cookies for steady-state traffic, and stays read-only during runtime.

Covered routes:

- Pages: `/`, `/alerts`, `/live`, `/analytics`, `/inventory`, `/recordings`
- Public bootstrap: `/login`, `/api/auth/csrf`, `/api/auth/providers`, `/api/auth/session`, `/manifest.webmanifest`, `/sw.js`, `/offline.html`
- Read-only APIs:
  - `/web-api/dashboard/snapshot`
  - `/web-api/dashboard/history`
  - `/web-api/alerts?limit=1`
  - `/web-api/alerts/stats`
  - `/web-api/analytics/kpis`
  - `/web-api/analytics/global-kpis`
  - `/web-api/analytics/infrastructure`
  - `/web-api/analytics/trends`
  - `/web-api/analytics/leaderboards`
  - `/web-api/analytics/hot-cold-zones`
  - `/web-api/analytics/directory`
  - `/web-api/analytics/conversion`
  - `/web-api/analytics/units/:id/history`
  - `/web-api/sites`
  - `/web-api/cameras?limit=1`
  - `/web-api/zones`
  - `/web-api/recordings?page=1&limit=1`
  - `/web-api/live/cameras`
  - `/web-api/live/credentials`

Excluded from steady-state runtime traffic:

- `POST /api/auth/signin/keycloak`
- Keycloak login pages as a first-class load target
- `POST /web-api/ws-ticket`
- `POST /web-api/live/stream-token`
- `/web-api/live/whep/*`
- create/update/delete admin routes

## Scenarios

List the authenticated catalog:

```powershell
pnpm run loadtest:auth:list
```

Included authenticated scenarios:

- `contract-smoke`
- `pages-baseline`
- `api-baseline`
- `api-step-up`
- `alerts-focus`
- `dashboard-focus`
- `analytics-focus`
- `inventory-focus`
- `recordings-focus`
- `live-control-focus`
- `core-ops-soak`
- `high-concurrency-core-ops`
- `inventory-write-cycle`
- `alerts-ws-handshake`
- `live-signaling`

## Inputs

Start from `tools/load-tests/loadtest.auth.env.example`.

Minimum required values:

```env
BASE_URL=https://app.veyviz.com
LOADTEST_TENANT=demo
LOADTEST_USERNAME=admin
LOADTEST_PASSWORD=replace-me
SESSION_EXPECTED_TENANT=demo
SESSION_EXPECTED_ROLE=admin
```

Optional knobs:

- `REQUEST_TIMEOUT=30s`
- `PAGE_P95_MS=800`
- `API_P95_MS=700`
- `API_STEP_P95_MS=900`
- `PAGE_ERROR_RATE=0.01`
- `API_ERROR_RATE=0.01`
- `DURATION_SCALE=0.25`
- `RATE_SCALE=1.5`
- `VU_SCALE=1`
- `HOST_HEADER=app.veyviz.com`
- `X_FORWARDED_HOST=app.veyviz.com`
- `MAX_REDIRECTS=10`
- `INSECURE_SKIP_TLS_VERIFY=true`

## Running

Validate the authenticated script wiring without executing traffic:

```powershell
pnpm run loadtest:auth:validate
```

Run the authenticated contract smoke:

```powershell
powershell -File tools/load-tests/run-k6.ps1 `
  -CatalogFile tools/load-tests/auth-scenario-catalog.json `
  -ScriptFile tools/load-tests/scenarios/app-veyviz-auth.js `
  -Scenario contract-smoke `
  -EnvFile .tmp\loadtest.auth.env
```

Run the page or API baselines:

```powershell
pnpm run loadtest:auth:pages
pnpm run loadtest:auth:api
pnpm run loadtest:auth:step
```

Extended production-readiness runs:

```powershell
pnpm run loadtest:auth:soak
pnpm run loadtest:auth:concurrency
pnpm run loadtest:auth:writes
pnpm run loadtest:auth:ws
pnpm run loadtest:auth:media
```

Runtime notes for the extended scenarios:

- `core-ops-soak` mixes authenticated pages and APIs for a one-hour soak.
- `high-concurrency-core-ops` is the scenario to scale up locally or fan out across multiple generators.
- `inventory-write-cycle` requires `LOADTEST_ENABLE_WRITES=true` and performs cleanup in the same run.
- `alerts-ws-handshake` issues websocket tickets and opens real alerts websocket handshakes.
- `live-signaling` checks `/web-api/live/stream-access`, `/web-api/live/rtsp-access`, `/web-api/live/credentials`, `/web-api/live/hd`, `/web-api/bridge/ptz`, `/web-api/live/stream-token`, and the WHEP proxy OPTIONS path.

## Occupancy Hardening Validation

Use the occupancy validator when you need to validate the pending-state batching path itself instead of only page loads or websocket handshakes.

What it does:

- authenticates through the current web session flow
- discovers real tenant cameras from `/web-api/cameras/registry` with fallback to `/web-api/cameras`
- publishes occupancy events directly into `REDIS_STREAM_KEY`
- drives `1000` cameras at `1/sec` for a sustained interval
- drives a same-camera burst and checks newest-write coalescing
- verifies `/web-api/dashboard/snapshot`
- verifies `/web-api/dashboard/history`
- verifies dashboard websocket occupancy messages are actually received after flush
- uses bounded end-to-end probe delivery time as the repo-native lag check, because the current occupancy consumer does not expose Redis consumer-group lag

Start from:

```env
tools/load-tests/loadtest.occupancy.env.example
```

Minimum required values:

```env
BASE_URL=https://app.veyviz.com
LOADTEST_TENANT=demo
REDIS_URL=redis://127.0.0.1:6379/0
LOADTEST_USERNAME=admin
LOADTEST_PASSWORD=replace-me
SESSION_EXPECTED_TENANT=demo
SESSION_EXPECTED_ROLE=admin
```

Important runtime note:

- the validator must have network access to the same Redis that `OccupancyService` consumes from
- for production, run it from the VM or another host that can reach the private Redis endpoint
- for local Compose validation, point it at the local VM profile Redis

Validate wiring only:

```powershell
powershell -File tools/load-tests/run-occupancy-validation.ps1 `
  -EnvFile .tmp\loadtest.occupancy.env `
  -ValidateOnly
```

Run the full hardening validation:

```powershell
powershell -File tools/load-tests/run-occupancy-validation.ps1 `
  -EnvFile .tmp\loadtest.occupancy.env
```

Package-script shortcuts are also available when the same env vars are already exported in the shell:

```powershell
pnpm run loadtest:occupancy:validate
pnpm run loadtest:occupancy
```

Success criteria:

- health checks stay `200` before, during, and after the run
- the websocket stays open and receives `kind: "occupancy"` snapshots after flush
- every sustained probe update is observed within `OCCUPANCY_LOAD_MAX_DELIVERY_MS`
- the final snapshot matches the expected latest counts for the selected `1000` cameras
- sampled camera history entries match the latest sustained rollup values
- same-camera burst websocket observations collapse to the final count only
- same-camera burst history ends at the newest value

Failure signals:

- health endpoint returns non-`200`
- websocket closes or stops delivering occupancy snapshots
- a probe count is not observed before the delivery deadline
- final snapshot counts drift from the expected latest camera values
- sampled history camera series does not end at the expected rollup value
- burst validation shows intermediate same-camera counts instead of only the final coalesced value

The runner prefers a local `k6` binary when present and falls back to Docker only when needed. Results land under `artifacts/load-tests/<timestamp>/` unless `-ResultsDir` is supplied.

## Safety Notes

- Run the load generator from a different machine than the VM under test.
- The authenticated harness establishes login only during `setup()`. Runtime traffic does not re-authenticate.
- If the session expires, the scenario fails instead of silently re-running auth.
- The page baseline samples current `/_next/static/*` assets from the authenticated HTML and only uses them in the page-shell profile.
- The harness treats redirects back to `/login`, `401`, `403`, and `5xx` as failures.
- Keep production runs controlled. Start with `contract-smoke`, then `pages-baseline`, then `api-baseline`.
