# Local End-to-End Product Test Runbook

Last validated: March 3, 2026
Applies to: `docker-compose.vm.yml` with `.env.local.vm`

## 1) Goal

Use this runbook to test the full product locally, including:

- UI routes and operator flows
- API routes for each domain
- IAM and RBAC behavior
- security guardrails (BFF-only, query-token blocking, revocation)
- internal service paths (`x-internal-token`)

This runbook is written for Windows PowerShell with `curl.exe`.

## 2) Start The Stack

```powershell
cd D:\AcumenBridge\Repo\Veyviz-app\hub_dashboard
docker compose -f docker-compose.vm.yml --env-file .env.local.vm up -d --build
docker compose -f docker-compose.vm.yml --env-file .env.local.vm ps
```

Optional local-only direct API access (for `http://localhost:3001` / `:7001` checks in this runbook):

```powershell
docker compose -f docker-compose.vm.yml -f docker-compose.vm.local-override.yml --env-file .env.local.vm up -d --build
```

Expected:

- `web`, `caddy`, `api-gateway-core`, `topology-service`, `alerts-service`, `recordings-service`, `watchlist-service`, `reports-service`, `analytics-service`, `keycloak`, `mongo`, `redis`, `mqtt-bridge`, `signaling` are `Up`.

### One-command release verification path

For release signoff on the local VM profile, use:

```powershell
powershell -File tools/release/deploy-verify.ps1 `
  -EnvFile .env.local.vm `
  -ComposeFiles "docker-compose.vm.yml" `
  -EvidenceRoot artifacts/releases `
  -BaseUrl https://hub.localtest.me `
  -DefaultTenant demo
```

If you are using `docker-compose.vm.local-override.yml` for direct host access to the gateway, you can optionally override:

```powershell
-GatewayHealthUrl http://localhost:3001/api/healthz
```

This command:

- brings up the compose stack
- waits for runtime readiness
- runs `tools/quality/runtime-slo-security-check.mjs`
- runs `pnpm --filter @veyviz/web test:e2e:release-signoff` against Docker
- captures `release-verdict.json` and supporting artifacts under `artifacts/releases/<utc-run-id>/`

## 3) URLs And Important Routing Notes

Primary local URLs:

- UI: `https://hub.localtest.me`
- Keycloak realm: `https://hub.localtest.me/keycloak/realms/demo`
- Direct API gateway in hardened profile: not host-exposed by default
- Direct API gateway with local override file: `http://localhost:3001`

Critical routing detail:

- In strict Mode B, protected product APIs are not exposed through Caddy at `https://hub.localtest.me/api/*`.
- Only minimal edge API paths stay exposed on the hub domain (`/api/auth/*`, `/api/health*`, `/api/healthz*`).
- `https://hub.localtest.me/api/docs*` and `https://hub.localtest.me/api/metrics*` are blocked by default in strict Mode B.
- `https://hub.localtest.me/keycloak/admin/*` is blocked on public edge by default.
- Browser/admin flows must use `/web-api/*`.
- For CLI/integration tests of protected APIs:
  - use `http://localhost:3001/api/...` only when local override is enabled
  - otherwise run curl from inside containers (`docker compose exec ...`)

Metrics endpoint purpose and access:

- `/metrics` exposes Prometheus-format operational telemetry for monitoring.
- In hardened mode, gateway metrics require `x-internal-token` matching `METRICS_INTERNAL_TOKEN` (or `INTERNAL_SERVICE_TOKEN` fallback).
- Keep metrics scrape traffic internal-only.

## 3.1 Plain-English: Why `/web-api/*` vs `/api/*`

This section explains exactly which path to use, with real request examples.

### A) Browser UI flow (use `/web-api/*`)

Example: in Settings -> IAM, click "Save role".

1. Browser sends request to:
   - `https://hub.localtest.me/web-api/iam/roles`
2. Caddy routes `/web-api/*` to the Next.js web app.
3. Next.js BFF reads the server session cookie and gets access token server-side.
4. BFF forwards to internal API gateway:
   - `http://api-gateway-core:3001/api/iam/roles`
5. Response goes back through BFF to browser.

Why this exists:

- browser JavaScript does not need to hold raw bearer tokens
- same-origin browser behavior is simpler
- auth/session handling is centralized server-side

### B) Browser direct call to protected `/api/*` on hub domain (should fail in Mode B)

Example:

- `https://hub.localtest.me/api/alerts`

Result in strict Mode B:

- `404` from Caddy (`Unrouted API path`)

Reason:

- protected `/api/*` paths are intentionally not exposed on edge domain
- browser must go through `/web-api/*`

### C) CLI/integration test call (use `localhost:3001`)

Example:

- `http://localhost:3001/api/alerts`

Result:

- route exists on gateway
- you get normal API auth behavior (`401` if token missing, `200`/`403` depending on token/permissions)

### D) Side-by-side examples for same operation

Operation: list IAM roles

- Browser path (UI-safe): `https://hub.localtest.me/web-api/iam/roles`
- Direct edge `/api` path: `https://hub.localtest.me/api/iam/roles` -> `404` in strict Mode B
- CLI/integration path: `http://localhost:3001/api/iam/roles`

## 4) Test Accounts

Local source of truth:

- `.env.local.vm`
- `KEYCLOAK_DEMO_ADMIN_USERNAME`
- `KEYCLOAK_DEMO_ADMIN_PASSWORD`
- `KEYCLOAK_DEMO_VIEWER_USERNAME`
- `KEYCLOAK_DEMO_VIEWER_PASSWORD`

The checked-in realm import creates the demo users, and the local Keycloak bootstrap step sets their passwords from `.env.local.vm`.

Default local values:

- Admin: `admin` / `admin123!`
- Viewer: `security-officer` / `viewer123!`

## 5) Token + Claims Helpers

### 5.1 Get admin and viewer access tokens

```powershell
$tokenUrl = 'https://hub.localtest.me/keycloak/realms/demo/protocol/openid-connect/token'
$clientId = 'hub-web'
$clientSecret = '<KEYCLOAK_CLIENT_SECRET_WEB>'
$adminPassword = '<ADMIN_PASSWORD>'
$viewerPassword = '<VIEWER_PASSWORD>'

$adminToken = (
  curl.exe -sk -X POST $tokenUrl `
    -H "Content-Type: application/x-www-form-urlencoded" `
    -d "grant_type=password&client_id=$clientId&client_secret=$clientSecret&username=admin&password=$adminPassword" |
  ConvertFrom-Json
).access_token

$viewerToken = (
  curl.exe -sk -X POST $tokenUrl `
    -H "Content-Type: application/x-www-form-urlencoded" `
    -d "grant_type=password&client_id=$clientId&client_secret=$clientSecret&username=security-officer&password=$viewerPassword" |
  ConvertFrom-Json
).access_token
```

### 5.2 Decode token payload (`sub`, `sid`, `jti`)

```powershell
function Decode-JwtPayload([string]$jwt) {
  $parts = $jwt.Split('.')
  $payload = $parts[1].Replace('-', '+').Replace('_', '/')
  switch ($payload.Length % 4) { 2 { $payload += '==' }; 3 { $payload += '=' }; 0 {} }
  [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
}

$adminClaims = Decode-JwtPayload $adminToken
$viewerClaims = Decode-JwtPayload $viewerToken

"admin sub=$($adminClaims.sub) sid=$($adminClaims.sid) jti=$($adminClaims.jti)"
"viewer sub=$($viewerClaims.sub) sid=$($viewerClaims.sid) jti=$($viewerClaims.jti)"
```

Use:

- `sub` for IAM user `principalId`
- `sid` or `jti` for IAM revocation tests

### 5.3 Admin authorization behavior in strict mode

Current policy:

- `admin` role alone does **not** auto-authorize protected business APIs.
- Permission checks are enforced even for `admin` on routes like `/api/alerts`, `/api/sites`, `/api/cameras`, etc.
- Narrow bootstrap exception exists for `/api/iam/*` when admin has no IAM bindings yet.

Bootstrap toggles:

- `IAM_ALLOW_ADMIN_IAM_BOOTSTRAP=true`: allow admin to access `/api/iam/*` with zero bound permissions, so admin can create roles/bindings.
- `IAM_ADMIN_PERMISSION_BYPASS=false`: disables legacy global admin bypass.

Example:

- `POST http://localhost:3001/api/alerts` with admin token and no matching permission -> `403`.
- `POST http://localhost:3001/api/iam/bindings` with same token -> allowed (bootstrap path), so you can grant the needed permissions.

## 6) Baseline Smoke Checks

```powershell
curl.exe -sk https://hub.localtest.me/api/healthz
curl.exe -sk https://hub.localtest.me/api/healthz

# direct localhost health only when docker-compose.vm.local-override.yml is enabled
curl.exe -s  http://localhost:3001/api/healthz
```

Run built-in runtime/security smoke:

```powershell
node tools/quality/runtime-slo-security-check.mjs
```

Expected: all checks `PASS`.

Tenant uniqueness pre-migration hygiene (required before applying tenant-scoped unique indexes in non-empty environments):

```powershell
pnpm run check:tenant-uniqueness
```

Optional for alternate snapshot/runtime profiles:

```powershell
powershell -File tools/scripts/check-tenant-uniqueness.ps1 `
  -ComposeFile docker-compose.vm.yml `
  -EnvFile .env.local.vm `
  -MongoDb veyviz `
  -OutputPath artifacts/tenant-hygiene/tenant-uniqueness-manual.json
```

Expected:

- Script exits `0`.
- Output table shows `DuplicateGroups=0` for every check.
- JSON report is written under `artifacts/tenant-hygiene/`.

Note about another script:

- `node tools/regression/domain-boundary-regression.mjs` should pass in the current stack and verifies the Mode B web-api forwarding boundary.

Alert taxonomy smoke:

- Settings exposes both `Operational` and `Suspicious`.
- `Load defaults` keeps custom rows intact and only fills missing starter types.
- The alerts banner and dashboard sidebar reflect the active category instead of assuming operational-only data.

## 7) Seed Minimal Test Data (Topology + Alerts + Recordings)

Use this once to guarantee UI screens have data.

```powershell
$runId = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$siteId = "qa-site-$runId"
$agentId = "qa-agent-$runId"
$zoneId = "qa-zone-$runId"
$cameraId = "qa-cam-$runId"
$alertId = "qa-alert-$runId"
$recordingId = "qa-rec-$runId"
$internalToken = 'local-dev-alerts-internal-token-change-me'

# site
(@{ id=$siteId; name='QA Site' } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/sites `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# agent
(@{ id=$agentId; name='QA Agent'; siteId=$siteId; lastSeen=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/agents/register `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# zone
(@{ id=$zoneId; floorId=$agentId; name='QA Zone'; bounds=@{ x=0.1; y=0.1; width=0.4; height=0.4 } } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/zones `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# camera
(@{ id=$cameraId; agentId=$agentId; cameraId=$cameraId; siteId=$siteId; zoneId=$zoneId; name='QA Camera'; labels=@('qa'); permitted=$true; rtspUrl='rtsp://example.local/stream'; health=@{ status='healthy' } } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/cameras/register `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# alert
(@{ id=$alertId; cameraId=$cameraId; cameraName='QA Camera'; agentId=$agentId; siteId=$siteId; zoneId=$zoneId; floorId=$agentId; floorName='QA Floor'; ts=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); type='intrusion'; severity='high'; category='operational'; payload=@{ score=0.91 } } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/alerts `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# suspicious alert
(@{ id="$alertId-s"; cameraId=$cameraId; cameraName='QA Camera'; agentId=$agentId; siteId=$siteId; zoneId=$zoneId; floorId=$agentId; floorName='QA Floor'; ts=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); type='fight'; severity='high'; category='suspicious'; payload=@{ score=0.93 } } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/alerts `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# ingest recording metadata (requires bearer + x-internal-token)
(@{
  recordingId=$recordingId
  camera=@{ id=$cameraId; name='QA Camera' }
  floor=@{ id=$agentId; name='QA Floor' }
  zone=@{ id=$zoneId; name='QA Zone' }
  time=@{ start=[DateTimeOffset]::UtcNow.AddMinutes(-5).ToUnixTimeMilliseconds(); end=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
  media=@{ bucket='demo'; objectKey="recordings/$recordingId.mp4" }
} | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/media/recordings `
    -H "Authorization: Bearer $adminToken" -H "x-internal-token: $internalToken" -H "Content-Type: application/json" --data-binary '@-'
```

## 8) UI Feature Checklist (Route By Route)

### 8.1 Login and session

- Open `https://hub.localtest.me/login`
- Login with admin account
- Verify landing route is `/`
- Logout from sidebar and confirm redirect to `/login`

Expected:

- successful login and session persistence
- no token shown in URL

### 8.2 Dashboard (`/`)

- Verify KPI cards load
- Verify alerts card links to `/alerts`
- Click report send action

Expected:

- data loads without runtime error
- report action calls `/web-api/reports/run` and returns success toast

### 8.3 Alerts (`/alerts`)

- Verify alert rows visible
- Filter by camera/type/severity/time

Expected:

- list and filters work
- stats panel updates

### 8.4 Analytics (`/analytics`)

Check panels:

- global KPIs
- infrastructure
- trends
- leaderboards
- hot/cold zones
- directory

Expected:

- page renders and primary panels return `200`
- if no perimeter/unit config exists, unit-history and conversion views may fail until data is configured

### 8.5 Live (`/live`)

- Verify camera cards render
- Request HD forwarding from UI (admin)

API equivalent:

```powershell
'{"agentId":"test_ground_floor","cameraId":"cam-01","hdForward":true,"ttlSec":120,"reason":"qa"}' |
  curl.exe -s -X POST http://localhost:3001/api/live/hd `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'
```

Expected:

- HD control returns `{ "ok": true }`
- live grid remains interactive

### 8.6 Recordings (`/recordings`)

- Filter by camera/time
- Open signed URL for a segment
- Delete a segment (admin)

API equivalents:

```powershell
curl.exe -s "http://localhost:3001/api/recordings?cameraId=$cameraId&limit=10" -H "Authorization: Bearer $adminToken"
curl.exe -s "http://localhost:3001/api/recordings/$recordingId/signed-url" -H "Authorization: Bearer $adminToken"
```

Expected:

- list returns paginated data
- signed URL is returned
- delete returns `{ "deleted": true }`

### 8.7 Inventory (`/inventory`) and Drawing Tool (`/admin/tools/drawing`)

Test CRUD:

- sites
- agents (floors)
- zones
- cameras
- perimeters
- polygons

Polygons API quick check:

```powershell
'{"cameraId":"cam-01","id":"qa-poly-1","name":"QA ROI","points":[{"x":0.1,"y":0.1},{"x":0.2,"y":0.2},{"x":0.3,"y":0.1}]}' |
  curl.exe -s -X POST http://localhost:3001/api/polygons -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'
```

Features API quick check (name and color are required):

```powershell
'{"name":"QA Feature","color":"#ff0000","description":"qa feature"}' |
  curl.exe -s -X POST http://localhost:3001/api/features -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'
```

Expected:

- CRUD works for topology entities
- drawing page loads for admin

### 8.8 Settings (`/settings`)

Test all sections:

- Global notifications (localStorage-backed)
- Report delivery emails (`/web-api/reports/recipients`)
- Alert types (`/web-api/alert-types`)
- IAM manager (`/web-api/iam/*`)

Expected:

- save and list actions work
- IAM tables refresh after create operations
- if only some IAM endpoints fail, UI now shows section-level warning (example: `audit (403)`) instead of a generic full-page failure
- if admin lacks `alerts.types.configure`, Alert Rules shows: `Access denied (missing alerts.types.configure permission). Showing defaults.`

### 8.9 Devices, Docs, Reports routes

- `/devices`: functional device identity page (list + enroll + CSR submit + cert rotation + active cert download)
- `/devices` ownership mapping: map one device to many floor `agentId`s and/or specific `cameraId`s, with violation audit and debug resolve panel
- `/docs`: documentation index page with links to key runbooks and architecture docs
- `/reports`: functional page for report run/summary actions and template navigation

CSR source for device flow:

- CSR is created on the device machine (camera gateway/edge host), not inside browser UI.
- Example:

```bash
openssl genrsa -out cam-gw-01.key 2048
openssl req -new -key cam-gw-01.key -out cam-gw-01.csr -subj "/CN=cam-gw-01/O=Veyviz"
cat cam-gw-01.csr
```

Rotation meaning:

- Rotate cert = create new private key + new CSR on device, then submit via `/api/device/rotate-cert`.
- Old active cert is revoked and new cert becomes active.

Device ownership mapping quick checks:

```powershell
# set full mapping
(@{
  agents=@('veyviz_mall_floor1','veyviz_mall_floor2')
  cameras=@(
    @{ cameraId='cam-f1-entrance'; agentId='veyviz_mall_floor1'; siteId='site-a' },
    @{ cameraId='cam-f2-escalator'; agentId='veyviz_mall_floor2'; siteId='site-a' }
  )
} | ConvertTo-Json -Compress) |
  curl.exe -s -X PUT "http://localhost:3001/api/device/cam-gw-01/mappings" `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# resolve allowed devices for pair
curl.exe -s "http://localhost:3001/api/device/mappings/resolve?agentId=veyviz_mall_floor2&cameraId=cam-f2-escalator" `
  -H "Authorization: Bearer $adminToken"

# recent ingest violations
curl.exe -s "http://localhost:3001/api/device/mappings/violations?limit=20" `
  -H "Authorization: Bearer $adminToken"
```

Generate VerneMQ ACL snapshot from current device mappings:

```powershell
pnpm run mqtt:acl:export
# output file: docker/vernemq/vmq.acl.generated
```

### 8.10 Register route behavior

- Public `/register` is available only when `NEXT_PUBLIC_ALLOW_REGISTRATION=true`
- With default local config it is not a public flow

### 8.11 IAM Permission/Scope Quick Reference

Canonical reference:

- `docs/iam-gcp-inspired-authorization-model.md`
- `docs/enterprise-iam-closure-plan.md`
- See sections:
  - `Current Permission Meanings (Operational Matrix)`
  - `Scopes and Constraints: Meaning + Examples (Current Runtime)`
  - `Plain-Language Clarifications You Explicitly Asked For`
  - `Workstreams and Milestones`

Quick recipe: grant one user access to exactly two zones.

```powershell
$viewerSub = (Decode-JwtPayload $viewerToken).sub
$roleId = "qa.zone.viewer.$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"

# 1) create role with dashboard snapshot read for test
(@{
  id=$roleId
  name='qa.zone.viewer'
  permissionIds=@('dashboard.snapshots.read')
} | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/iam/roles `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# 2) create two zone-scoped bindings
(@{ principalType='user'; principalId=$viewerSub; roleId=$roleId; scope='zone'; scopeId='zone-01' } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/iam/bindings `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

(@{ principalType='user'; principalId=$viewerSub; roleId=$roleId; scope='zone'; scopeId='zone-02' } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/iam/bindings `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'
```

Quick verify pattern:

1. Call a scope-filtered route as viewer, for example:
   - `GET /api/dashboard/snapshot`
   - `GET /api/live/cameras`
2. Confirm only authorized-zone data appears.
3. Call a route/operation outside granted permissions and confirm `403`.

## 9) IAM End-to-End Test (Canonical Flow)

This verifies permission -> role -> binding -> enforcement.

Role naming rule in current build:

- role name must be lowercase and can only use letters, numbers, `.`, `_`, `-`
- valid examples: `alerts.operator`, `qa.viewer.snapshot`, `dashboard.readonly`

```powershell
$viewerSub = (Decode-JwtPayload $viewerToken).sub
$roleId = "qa.viewer.snapshot.$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"

# 1) ensure permission exists
'{"key":"dashboard.snapshots.read","service":"dashboard","resource":"snapshots","action":"read","description":"qa"}' |
  curl.exe -s -X POST http://localhost:3001/api/iam/permissions `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# 2) create role
(@{ id=$roleId; name='qa.viewer.snapshot'; permissionIds=@('dashboard.snapshots.read') } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/iam/roles `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# 3) bind viewer sub
$binding = (
  (@{ principalType='user'; principalId=$viewerSub; roleId=$roleId; scope='global' } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/iam/bindings `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-' |
  ConvertFrom-Json
)

# 4) verify viewer can access snapshot (should be 200)
curl.exe -s -o NUL -w "%{http_code}" http://localhost:3001/api/dashboard/snapshot -H "Authorization: Bearer $viewerToken"

# 5) cleanup
curl.exe -s -X DELETE "http://localhost:3001/api/iam/bindings/$($binding.id)" -H "Authorization: Bearer $adminToken"
curl.exe -s -X DELETE "http://localhost:3001/api/iam/roles/$roleId" -H "Authorization: Bearer $adminToken"
curl.exe -s -X DELETE "http://localhost:3001/api/iam/permissions/dashboard.snapshots.read" -H "Authorization: Bearer $adminToken"
```

## 10) Session Revocation Test (`jti`)

```powershell
$viewerToken1 = (
  curl.exe -sk -X POST $tokenUrl -H "Content-Type: application/x-www-form-urlencoded" `
    -d "grant_type=password&client_id=$clientId&client_secret=$clientSecret&username=security-officer&password=$viewerPassword" |
  ConvertFrom-Json
).access_token
$jti = (Decode-JwtPayload $viewerToken1).jti

# before revoke: protected call returns 403 (no permission)
curl.exe -s -o NUL -w "%{http_code}" http://localhost:3001/api/alerts -H "Authorization: Bearer $viewerToken1"

# revoke token jti
(@{ jti=$jti; reason='qa revoke' } | ConvertTo-Json -Compress) |
  curl.exe -s -X POST http://localhost:3001/api/iam/revocations `
    -H "Authorization: Bearer $adminToken" -H "Content-Type: application/json" --data-binary '@-'

# same token now returns 401 revoked
curl.exe -s -o NUL -w "%{http_code}" http://localhost:3001/api/alerts -H "Authorization: Bearer $viewerToken1"
```

## 11) Internal Service Endpoint Tests

These require:

- valid bearer token
- `x-internal-token` header

Example (`live/state/upsert`):

```powershell
'{"agentId":"test_ground_floor","cameraId":"cam-01","status":"online","deviceId":"rpi-store-01"}' |
  curl.exe -s -X POST http://localhost:3001/api/live/state/upsert `
    -H "Authorization: Bearer $adminToken" `
    -H "x-internal-token: local-dev-alerts-internal-token-change-me" `
    -H "Content-Type: application/json" --data-binary '@-'
```

## 12) Security Negative Tests

### 12.1 Browser direct `/api/*` call should be blocked

```powershell
curl.exe -s -o NUL -w "%{http_code}" http://localhost:3001/api/cameras/registry `
  -H "sec-fetch-site: same-origin" -H "sec-fetch-mode: cors" -H "user-agent: Mozilla/5.0"
```

Expected: `403`

### 12.2 Query token parameters should be rejected

```powershell
curl.exe -sk -s -o NUL -w "%{http_code}" "https://hub.localtest.me/web-api/alerts?access_token=blocked"
```

Expected: `400`

### 12.3 Missing token on protected API should fail

```powershell
curl.exe -s -o NUL -w "%{http_code}" http://localhost:3001/api/alerts
```

Expected: `401`

## 13) API Route Coverage Checklist (From Controllers)

Use this as your "every feature" API audit list:

- Health: `GET /api/health`, `GET /api/healthz`
- Dashboard: `GET /api/dashboard/snapshot`, `GET /api/dashboard/history`, `SSE /api/dashboard/events`
- WS ticket: `POST /api/ws/ticket`
- Alerts: `GET /api/alerts`, `GET /api/alerts/stats`, `POST /api/alerts`
- Alert types: `GET /api/alert-types`, `POST /api/alert-types`, `PATCH /api/alert-types/:id`, `DELETE /api/alert-types/:id`
- Analytics: all routes under `/api/analytics/*` including perimeters/history/kpis/global-kpis/tree-grid/trends/floor-traffic/infrastructure/leaderboards/hot-cold-zones/conversion/directory/delete-perimeter/reset-camera
- Topology inventory: `/api/sites*`, `/api/zones*`, `/api/agents*`, `/api/cameras*`
- Drawing data: `/api/features*`, `/api/polygons*`
- Live ops: `GET /api/live/cameras`, `POST /api/live/hd`, `POST /api/live/state/upsert`
- Recordings: `GET /api/recordings`, `GET /api/recordings/:id/signed-url`, `DELETE /api/recordings/:id`
- Watchlist: `GET/POST/PATCH/DELETE /api/watchlist*`
- Reports: `POST /api/reports/run`, `POST /api/reports/summary`, `POST /api/reports/upload`, `POST /api/reports/template-data`, `GET/PUT /api/reports/recipients`
- IAM: `/api/iam/roles`, `/api/iam/permissions`, `DELETE /api/iam/permissions/:permissionId`, `/api/iam/bindings`, `/api/iam/revocations`, `/api/iam/audit`, and migrate legacy route
- Device identity: `GET /api/device`, `POST /api/device/enroll`, `POST /api/device/csr`, `POST /api/device/rotate-cert`, `GET /api/device/ca`, `GET /api/device/:deviceId/certificate`, `GET /api/device/:deviceId/certificates`, `GET|PUT /api/device/:deviceId/mappings`, `POST /api/device/:deviceId/mappings/agents`, `POST /api/device/:deviceId/mappings/cameras`, `DELETE /api/device/:deviceId/mappings/agents/:agentId`, `DELETE /api/device/:deviceId/mappings/cameras/:cameraId`, `GET /api/device/mappings/resolve`, `GET /api/device/mappings/violations`
- Internal ingest: `POST /api/media/recordings`, `POST /api/media/alerts`, `POST /api/heartbeats/ingest`

## 14) Known Current Gaps You Should Treat As Expected

As of March 4, 2026 in this local stack:

- Viewer account usually needs explicit IAM binding(s) to access non-admin data endpoints.
- Admin account also requires explicit IAM permissions for protected business APIs; only `/api/iam/*` has bootstrap access when no IAM bindings exist.
- Device mapping defaults are strict (`DEVICE_MAPPING_MODE=enforce`, `DEVICE_ID_REQUIRED=true`) for secure local parity.
- Throughput defaults are tuned for scale:
  - `LIVE_STATE_POST_INTERVAL_MS=10000` (bridge posts camera live-state every 10s by default)
  - `DEVICE_MAPPING_DECISION_CACHE_TTL_MS=10000` (topology caches mapping decisions for 10s)
  - `DEVICE_MAPPING_DECISION_CACHE_MAX_ENTRIES=20000` (cache size cap)
  - `DEVICE_TRUST_USER_PROPERTY_ONLY=true` (ignore payload-only `deviceId`; trust user-property/broker-origin identity)
  - `MQTT_ACL_INTERNAL_STRICT=true` (internal service ACL generation uses scoped topics; no wildcard fallback)
  - `PROCESSOR_PRODUCER_PRINCIPAL=veyviz-processor` (processor marks producer identity in MQTT user properties)
  - `PROCESSOR_ORIGIN_DEVICE_ID=<deviceId>` (optional bridge/topology correlation for processor-origin streams)

### 14.1 Device Security Modes (Plain English)

Use one consistent example:

- Physical machine: `rpi-store-01`
- Camera container: `agentId=veyviz_mall_floor2`, `cameraId=cam-f2-escalator`

Mode definitions:

- `DEVICE_MAPPING_MODE=enforce`:
  - Event is rejected if mapping check fails.
- `DEVICE_MAPPING_MODE=audit`:
  - Event is accepted.
  - Violation is logged (example: `unknown_device`).
- `DEVICE_ID_REQUIRED=true`:
  - Missing `deviceId` in ingest payload becomes a denial in enforce mode.

### 14.2 MQTT mTLS + ACL (Enterprise Path)

Goal: a random external machine cannot publish fake camera state by typing someone else's `deviceId` string.

What is now wired:

- VerneMQ has TLS listener on `8883` with client certificate required (`MQTT_MTLS_ENFORCE=on`).
- VerneMQ keeps `allow_anonymous=off` with client-certificate identity and `vmq_acl` enabled.
- VerneMQ ACL plugin reads `docker/vernemq/vmq.acl.generated`.
- Topology and VerneMQ share the same device CA material through `mqtt_pki` volume.
- Internal services (`mqtt-bridge`, `signaling`, `cloud-processor`) connect on `mqtts://mqtt:8883` using client certificates.
- ACL export now supports:
  - device identities (`mqttUsername` or fallback `deviceId`)
  - internal service usernames from `MQTT_ACL_INTERNAL_USERS`.

### 14.3 End-to-End Example (`rpi-store-01`)

1. Enroll device in `/devices`.
2. Add ownership mappings for required floors/cameras.
3. Fetch CA bundle once (for agent trust store): `GET /api/device/ca`.
4. Submit CSR for `rpi-store-01` and download active certificate.
5. Export ACL from current mappings:

```powershell
pnpm run mqtt:acl:export
```

6. Restart MQTT so new ACL is active:

```powershell
docker compose -f docker-compose.vm.yml --env-file .env.local.vm restart mqtt
```

7. Run agent with MQTT TLS+mTLS settings (example):

```bash
MQTT_URI=mqtts://hub.localtest.me:8883
DEVICE_ID=rpi-store-01
DEVICE_ID_REQUIRED=true
MQTT_TLS_ENABLED=true
MQTT_MTLS_REQUIRED=true
MQTT_TLS_CA_CERT_FILE=/etc/veyviz/device-ca.crt
MQTT_TLS_CLIENT_CERT_FILE=/etc/veyviz/rpi-store-01.crt
MQTT_TLS_CLIENT_KEY_FILE=/etc/veyviz/rpi-store-01.key
```

Expected behavior:

- Correct cert + mapped topic/payload => accepted.
- Wrong cert or unauthorized topic => blocked by broker.
- Device mapping changes now queue an automatic MQTT ACL refresh; manual ACL export is fallback-only.
- Wrong `(deviceId, agentId, cameraId)` mapping => blocked by topology in enforce mode.

## 15) Cleanup Commands For QA Data

```powershell
# if you used the seed IDs from section 7
curl.exe -s -X DELETE "http://localhost:3001/api/cameras/$cameraId" -H "Authorization: Bearer $adminToken"
curl.exe -s -X DELETE "http://localhost:3001/api/zones/$zoneId"   -H "Authorization: Bearer $adminToken"
curl.exe -s -X DELETE "http://localhost:3001/api/agents/$agentId" -H "Authorization: Bearer $adminToken"
curl.exe -s -X DELETE "http://localhost:3001/api/sites/$siteId"   -H "Authorization: Bearer $adminToken"
```

If you want a full reset:

```powershell
docker compose -f docker-compose.vm.yml --env-file .env.local.vm down -v
```

Warning:

- This is destructive reset only and not a disaster-recovery restore method.
- For backup/restore procedure, use `docs/operations/backup-restore-runbook.md` and scripts under `tools/scripts/backup-vm.ps1` + `tools/scripts/restore-vm.ps1`.
