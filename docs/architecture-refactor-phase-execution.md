# Architecture Remediation - Phase Execution and Local Docker Validation

## Scope

This file tracks the 9 drawback items and the phase-by-phase work that was asked for.
Implementation here is production-configuration safe and does not deploy to GCP by default.

## Latest local execution snapshot

- Date: 2026-02-28
- Compose profile: `.env.local.vm` (local desktop environment)
- Execution command:
  - `docker compose -f docker-compose.vm.yml --env-file .env.local.vm up -d --build`

Observed status:
- `api-gateway`, `alerts`, `signaling`, `mqtt-bridge`, `web`, `keycloak`, `mongo`, `redis`, and core deps are up.
- `cloud-processor` now starts in local mode after adding `PROCESSOR_CAMERAS_JSON` to `.env.local.vm`; it remains up, with RTSP `404` stream errors until a live stream is configured.

Contract sanity checks run:
- `https://hub.localtest.me/api/healthz` -> `200 {"ok":true,...}`
- `https://hub.localtest.me/api/auth/providers` -> provider list present
- `https://hub.localtest.me/api/alerts` -> `401 missing bearer token` (expected)
- `https://hub.localtest.me/api/recordings` -> `401 missing bearer token` (expected)
- `https://hub.localtest.me/api/features` -> `401 missing bearer token` (expected)
- `https://hub.localtest.me/api/polygons` -> `401 missing bearer token` (expected)
- `https://hub.localtest.me/api/reports/run` -> `401 missing bearer token` (expected once method/body is POST)
- `.env.vm`: `ALERTS_SERVICE_REQUIRE_INTERNAL_TOKEN=true` and non-empty `INTERNAL_SERVICE_TOKEN`

## Phase status

1. Gateway distributed responsibilities
   - Status: complete for current phase
   - What is complete: `/api/recordings`, `/api/features`, `/api/polygons`, `/api/reports`, and `/api/watchlist` routes in `api-gateway` are forward-only and do not own writes.
   - Runtime chokepoint is removed at route layer by running bounded-context gateway groups in separate processes using `API_GATEWAY_ROUTE_GROUPS` (`core`, `alerts`, `operations`).
   - `api-gateway` remains the ingress edge (shared TLS/auth path) but no longer mixes domain implementations.

2. Alerts boundary
   - Status: complete for request path
   - API Gateway for alerts now performs validate/forward only; internal orchestration is in alerts service handlers.
   - Current design choice: domain APIs for alerts, recordings, watchlist, reports, features, polygons, and analytics are owned by alerts service handlers. If you want stronger runtime isolation, split these domains into dedicated services next.

3. Security controls consistency (CORS)
   - Status: complete
   - Gateway/mqtt-bridge/signaling now enforce explicit allowlist origins and reject wildcard.

4. Token transport in query params
   - Status: complete
   - Query-based token paths were removed from gateway/middleware flows used by reporting/auth boundaries.

5. Data ownership split for web-api routes
   - Status: complete for migrated domains
   - Web API routes in `apps/web/app/web-api/*` forward instead of writing directly.

6. Degraded-mode persistence
   - Status: complete
   - watchlist failures now fail fast on Redis unavailability instead of silently using local fallback.

7. Realtime multi-instance consistency
   - Status: complete for bridge/signaling transport
   - Redis pub/sub fanout is in place for state/frame propagation between service copies.

8. Web build reliability guardrails
   - Status: done
   - `apps/web/next.config.mjs` requires explicit error reporting and compile checks.

9. Static secret files
   - Status: done
- `INTERNAL_SERVICE_TOKEN` is explicit config; legacy `ALERTS_SERVICE_INTERNAL_TOKEN` is blocked by startup check.

10. Production readiness checklist updates
   - Status: complete for this track
   - Multi-instance consistency for realtime remains based on Redis pub/sub.
   - Security posture keeps query-token rejection, explicit CORS allowlists, and internal-token hard fail.
   - Local VM/deployment parity remains via `COMPOSE_ENV_FILE` switching between `.env.local.vm` and `.env.vm`.

## Current hardening done in this track

- Added strict startup check for internal token config:
  - `services/api-gateway/src/main.ts`
  - `services/alerts/src/main.ts`
  - `services/alerts/src/app.controller.ts` (defense-in-depth)
- Added explicit token env contract:
- `.env.vm`
- `.env.local.vm`

## Env contract for local vs VM

- Use local profile for Docker Desktop:
  - `.env.local.vm` + `COMPOSE_ENV_FILE=.env.local.vm`
- `INTERNAL_SERVICE_TOKEN` must be set in this file.
- Use VM profile for production-like deploy:
  - `.env.vm` + `COMPOSE_ENV_FILE=.env.vm`
- `INTERNAL_SERVICE_TOKEN` must be set and match the same string in all service containers.
- `ALERTS_SERVICE_REQUIRE_INTERNAL_TOKEN=true` is required during this phase while validating internal calls.

## `INTERNAL_SERVICE_TOKEN` generation example

PowerShell:

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Max 256 }))
```

Copy one generated value into both:
- `INTERNAL_SERVICE_TOKEN` in `.env.local.vm` for local testing
- `INTERNAL_SERVICE_TOKEN` in `.env.vm` for VM/gateway production profile

## Local phase validation (Docker Desktop)

Run these once per phase as code changes land.

```powershell
$composeFile = "docker-compose.vm.yml"
$envFile = ".env.local.vm"

docker compose -f $composeFile --env-file $envFile config > $null
docker compose -f $composeFile --env-file $envFile up -d --build
```

Smoke checks:

```powershell
curl -k "https://hub.localtest.me/api/healthz"
curl -k "https://hub.localtest.me/api/auth/providers"
curl -k "https://hub.localtest.me/api/alerts"  # should return 401/403 because no auth token on request
curl -k "https://hub.localtest.me/api/recordings"  # should return 401/403 without auth token
```

Service-level health (optional for local container-level proof):

```powershell
docker compose -f docker-compose.vm.yml --env-file .env.local.vm ps
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec api-gateway curl -s http://localhost:3001/api/healthz
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec mqtt-bridge curl -s http://localhost:4000/healthz
docker compose -f docker-compose.vm.yml --env-file .env.local.vm exec signaling curl -s http://localhost:5000/healthz
```

Tear down:

```powershell
docker compose -f docker-compose.vm.yml --env-file .env.local.vm down
```

## Production (VM/GCP) note

The VM guide remains valid for deployment (`docs/deploy-vm.md`, `docs/deployment-guide.md`), but this runbook only uses local compose by default.

## GCP runtime identity note (no key file in local)

- Do not check in a static service-account JSON for runtime auth.
- For local desktop testing:
  - Leave `GOOGLE_APPLICATION_CREDENTIALS` unset.
  - Keep `GCS_*` usage in mock/disabled mode.
  - `ALERTS_SERVICE_REQUIRE_INTERNAL_TOKEN` can still be `true`.
- For VM/GCP deployment:
  - Prefer VM-attached service account with IAM roles.
  - Or use Workload Identity Federation by mounting credentials and using short-lived tokens.
  - If you use an external OIDC provider, the JWT/token file is for that provider session only and not a Google service-account file.

