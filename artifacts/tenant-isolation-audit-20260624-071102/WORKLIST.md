# Tenant Isolation Boundary Worklist

This worklist is the closure ledger for the `vevyiz-tenants` tenant-isolation
audit gate. It maps the current controls to the evidence that proves them and
keeps deferred production proof explicit.

Statuses:

- `PASS`: current source/live evidence proves the stated invariant for the
  covered scope.
- `PARTIAL`: source/static evidence exists, but full live product behavior still
  needs UAT or tenant onboarding proof.
- `DEFERRED`: blocked by missing operational topology, load runner, or external
  production-like test input. This is not accepted as complete.

## Current Gate Evidence

Latest passing gate:

```powershell
$env:RUNTIME_BASE_URL='https://app.veyviz.com'
$env:RUNTIME_GATEWAY_HEALTH_URL='https://app.veyviz.com/api/healthz'
$env:RUNTIME_LOGIN_URL='https://app.veyviz.com/login'
pnpm run check:tenant-isolation:worklist
node tools/security/check-tenant-isolation-evidence.mjs
pnpm run check:tenant-isolation:release-gate
```

Latest strict gate result:

```powershell
$env:RUNTIME_BASE_URL='https://app.veyviz.com'
$env:RUNTIME_GATEWAY_HEALTH_URL='https://app.veyviz.com/api/healthz'
$env:RUNTIME_LOGIN_URL='https://app.veyviz.com/login'
pnpm run check:tenant-isolation:release-gate:strict
```

Strict result is intentionally not closed:

```text
operationalTenants: kgf-studio, pukalakkatt-builders
configured-only tenants not tested for connector topology in this gate: indian-oil-corp, bhive-workspace
```

## Worklist

| ID | Boundary | Required invariant | Evidence | Status |
| --- | --- | --- | --- | --- |
| TI-001 | Tenant catalog and module flags | `kgf-studio`, `indian-oil-corp`, `bhive-workspace`, and `pukalakkatt-builders` exist in Helm values; Indian Oil, Bhive, and Pukalakkatt have `forensics=false` and `operationsLedger=false`. | `node tools/security/check-tenant-isolation-source.mjs`; `node tools/security/audit-tenant-isolation-boundary.mjs`; Helm release revision `67`; `EVIDENCE.json`. | PASS |
| TI-002 | Runtime config MQTT ACL generation | Empty or incomplete topology must not create tenantless or wildcard write grants; internal ACL fallback must fail closed. | Source gate checks `libs/runtime-config/src/renderers.ts`, renderer tests, Helm runtime bundles, and live `runtime-config-mqtt-acl`. | PASS |
| TI-003 | MQTT machine telemetry topics | Machine telemetry must use `tenants/{tenantId}/...` topics; tenantless `agents/...` topics are not accepted. | Source gate checks `services/mqtt-bridge/src/topic-routing.ts`, `services/mqtt-bridge/src/index.ts`, and runtime ACL output. | PASS |
| TI-004 | MQTT durable heartbeat/live-state writes | Durable heartbeat and live-state writes must come from explicit source tenant and fail closed without tenant. | Source gate checks MQTT bridge and API Gateway heartbeat/live-state handlers; live audit verifies Mongo rows for operational tenants from `EVIDENCE.json.environment.operationalTenants`. | PASS for operational tenants `kgf-studio` and `pukalakkatt-builders`; Indian Oil and Bhive are configured-only in this gate. |
| TI-005 | MQTT control and HD command publish | Control commands and HD stream policy commands must publish only with tenant context. | Source gate checks tenant-aware MQTT bridge helpers and rejects default tenant fallback; `pnpm --filter @veyviz/mqtt-bridge exec tsx src/telemetry-forwarding.spec.ts`; `pnpm --filter @veyviz/topology test -- topology.service.spec.ts`. | DEFERRED: focused MQTT bridge and topology simulations prove tenant-scoped HD/control publishing; live command propagation with real connector/browser remains operational-tenant UAT under a human-approved production exception with scope and expiry in `EVIDENCE.json`. |
| TI-006 | Ingest mTLS header trust | Browser/client-supplied `x-machine-ingress-kind`, `x-client-cert-*`, `x-client-cert-tenant`, and `x-veyviz-ingest-edge-proof` headers must be stripped at the Terraform edge before verified mTLS headers and the trusted edge proof are injected. | `node --test tools/deploy/terraform-global-edge.test.mjs`; API Gateway source gate requires `x-veyviz-ingest-edge-proof` before trusting forwarded mTLS identity; live `gcloud compute url-maps describe vevyiz-tenants-ingest`; Terraform-applied URL map. | PASS |
| TI-007 | Device mTLS identity and publish-ticket auth | Device mTLS identity must preserve tenant from URI SAN and publish-ticket grants must reject topology tenant mismatch. | Source gate checks `service-client-mtls-identity`, `oidc.guard`, and `device.service`; `pnpm --filter @veyviz/api-gateway test -- device-mtls-identity.spec.ts device-mtls.guard.spec.ts device.service.spec.ts oidc.guard.spec.ts`; live no-client-cert request closes at TLS. | DEFERRED: focused tests prove URL-encoded/base64 URI SAN tenant extraction, edge-proof enforcement, spoofed-header rejection, and publish-ticket tenant/path mismatch rejection; full connector publish-ticket proof remains paused if connector package redeploy is required under a human-approved production exception with scope and expiry in `EVIDENCE.json`. |
| TI-008 | Device mapping and broker identity | Topology must trust broker-sourced MQTT user properties over JSON body device IDs and run device mapping in enforce mode. | Source gate checks topology device service, runtime bundle, and `DEVICE_TRUST_USER_PROPERTY_ONLY=true` / `DEVICE_MAPPING_MODE=enforce`. | PASS |
| TI-009 | MediaMTX path and JWT authorization | RTSP/WHEP publish/read paths must include tenant, agent, camera, and variant; JWT permissions must match exact tenant-qualified path. | Source gate checks API Gateway live service, RTSP auth service, web stream-token routes, and Helm MediaMTX path template; `pnpm --filter @veyviz/api-gateway test -- live.service.spec.ts rtsp-auth.service.spec.ts`; selected `apps/web/tests/e2e/live.spec.ts` mocked browser-slice tests. | DEFERRED: focused API live/RTSP tests prove exact tenant-qualified paths and deny tenantless/cross-tenant paths; mocked browser-slice tests prove site filtering, SD/HD token timing, and H265 compatibility flow; real browser playback UAT remains required for operational tenants under a human-approved production exception with scope and expiry in `EVIDENCE.json`. |
| TI-010 | Live-transcoder manifest routing | Transcoder source and target stream paths must be tenant-scoped and bind source/target to the same agent/camera. | Source gate checks `services/live-transcoder/main.py`, tests, internal controller, and runtime config templates. | PASS |
| TI-011 | Cloud processor runtime paths | Processor camera manifests, RTSP paths, MQTT state topics, SD frame topics, and fallback-demand topics must include tenant. | Source gate checks `services/cloud-processor/main.py`, cloud processor tests, and Helm runtime bundle. | PASS for configured source; `cloud-processor` is intentionally `0/0` in this deployment. |
| TI-012 | Topology operational data | Agents, cameras, devices, bindings, live states, and heartbeats must have tenant IDs and same-tenant references. | `node tools/security/audit-live-tenant-isolation.mjs`; Mongo snapshot in live gate; strict operational check reads `EVIDENCE.json.environment.operationalTenants`. | PASS for operational tenants `kgf-studio` and `pukalakkatt-builders`; Indian Oil and Bhive are configured-only in this gate. |
| TI-013 | Topology internal health/read commands | Internal agent health reads must require tenant and query by tenant; no fallback all-tenant inventory. | Source gate checks topology domain service, agents service, and focused tests. | PASS |
| TI-014 | Redis-backed topology features, polygons, occupancy | Redis keys and snapshots must require explicit tenant; no startup default tenant state. | Source gate checks features, polygons, occupancy services and default-tenant absence. | PASS |
| TI-015 | Analytics topology hydration and realtime fanout | Returned topology records without matching tenant must be dropped; websocket/realtime fanout must target exact tenant. | Source gate checks analytics services, realtime websocket service, and tests. | PASS |
| TI-016 | Analytics/LNPR writes and resets | Read-after-write reloads, destructive rebuilds, and global resets must keep tenant filters. | Source gate checks analytics query service, analytics service, and focused tests. | PASS |
| TI-017 | Alerts topology fallback and outbox | Alerts topology fallback records must carry tenant ownership; outbox claim/publish/fail transitions must be tenant-qualified. | Source gate checks alerts service, alerts outbox store, and focused tests. | PASS |
| TI-018 | LPR workflow/outbox | Native writes and workflow outbox transitions must require tenant and update by tenant-qualified identity. | Source gate checks LPR controller/store and focused tests. | PASS |
| TI-019 | Operations ledger outbox | Enqueue, claim, replay, publish, and fail transitions must require tenant and skip tenantless rows. | Source gate checks operations-ledger outbox store and foundation tests. | PASS |
| TI-020 | IAM binding cleanup and maintenance | Duplicate cleanup, object-id deletes, and maintenance updates must repeat tenantId and avoid tenant-blind `_id` updates. | Source gate checks IAM service and binding tests. | PASS |
| TI-021 | Integration dispatcher cursor state | Subscription cursor updates must use tenantId, clientId, and domain, not `_id` alone. | Source gate checks integration dispatcher update identity and rejects `_id`-only writes. | PASS |
| TI-022 | Legal and policy-audit global exceptions | Global records are allowed only for explicitly global legal docs and IAM permission policy-audit actions; other tenantless/unknown tenant rows fail live audit. | Live audit `collectionSummaries`; allowed exception sets in `audit-live-tenant-isolation.mjs`. | PASS for current snapshot. |
| TI-023 | Tenant-owned indexes and media pointers | Tenant-owned projection IDs and live-state camera IDs must use tenant-scoped unique indexes, not global unique fields; recordings media pointers must stay under the authenticated tenant object prefix. | Source gate checks topology, alerts, analytics, reports model/index maintenance files, and recordings media object-key/publicUrl tenant-scope checks. | PASS |
| TI-024 | Browser/API gateway auth and tenant context | Websocket tickets, stream tokens, BFF guards, and service-client/device mTLS paths must fail closed without tenant. | Source gate checks API Gateway, signaling, web stream-token/auth helpers, and runtime smoke checks browser BFF block/query-token rejection; revision `68` web PWA auth-cache fix keeps login pages network-only; live `auth-entry.spec.ts` passed for `kgf-studio` and `pukalakkatt-builders`. | PASS for auth-entry and gate smoke; full browser product UAT remains required. |
| TI-025 | Load and resource behavior | Tenant isolation must remain stable under expected concurrent user/device load. | `pnpm loadtest:validate`; `pnpm loadtest:auth:validate`; selected safe load smoke. | DEFERRED: k6/Docker preflight and low-risk unauthenticated steady-state smoke pass; authenticated/load-with-real-users and live connector/media load remain pending credentials and scenario execution under a human-approved production exception with scope and expiry in `EVIDENCE.json`. |
| TI-026 | Operational tenant product UAT | Operational tenants must prove login, legal acceptance, dashboard, live, alerts, watchlist, recordings, reports, LNPR/LPR, configured modules, and connector publish/state/control behavior. | Strict gate plus product UAT with real users/connectors for `kgf-studio` and `pukalakkatt-builders`; live `auth-entry.spec.ts`; signed-out `prod-matrix.spec.ts` shell for both operational tenants; focused MQTT/API/RTSP/topology and mocked Live browser-slice simulations passed; Indian Oil/Bhive stay configured-only until real onboarding. | DEFERRED: two-tenant strict topology proof, auth-entry, signed-out shell, and focused command/auth/live-browser simulations are in scope; full authenticated product-surface UAT, real browser playback, and connector redeploy-related live-tab/stream-health work remain pending/left out if connector package redeploy is required under a human-approved production exception with scope and expiry in `EVIDENCE.json`. |

## Closure Rule

Do not call the tenant-isolation goal complete until:

1. every `PARTIAL` or `DEFERRED` row is converted to `PASS` with command/runtime evidence, or
   a human-approved production exception is recorded with scope and expiry;
2. `pnpm run check:tenant-isolation:release-gate:strict` passes;
3. the load-test preflight and selected load scenarios run;
4. operational tenant product UAT is executed with real users and operational topology.
