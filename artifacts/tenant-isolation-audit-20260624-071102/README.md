# Tenant Isolation Audit Evidence - 2026-06-24

## Scope

Environment:

- Kubernetes namespace: `vevyiz-tenants`
- Helm release: `vevyiz-tenants`
- Last verified Helm revision: `68`
- Expected tenants:
  - `kgf-studio`
  - `indian-oil-corp`
  - `bhive-workspace`
  - `pukalakkatt-builders`
- Operational proof tenants:
  - `kgf-studio`
  - `pukalakkatt-builders`

## Scoped Deferrals

The current open proof rows are explicitly deferred, not silently accepted.
`EVIDENCE.json.deferredBlockers` is now mechanically checked so every open row
must have a scope, owner, expiry, proof, and reason.

| Rows | Scope | Owner | Expiry |
| --- | --- | --- | --- |
| `TI-005` | Operational-tenant MQTT control and HD command propagation using a real browser session and deployed tenant-scoped connector package for `kgf-studio` and `pukalakkatt-builders`. | Operator UAT with connector package rollout | Before production-complete sign-off for live video control workflows. |
| `TI-007` | Exact deployed connector publish-ticket proof using current device certificate material and real enrollment package for `kgf-studio` and `pukalakkatt-builders`. | Operator UAT with connector package rollout | Before production-complete sign-off for connector onboarding and publish-ticket workflows. |
| `TI-009` | Real browser playback and MediaMTX read authorization UAT for tenant-scoped SD/HD/WHEP/RTSP paths on `kgf-studio` and `pukalakkatt-builders`. | Operator product UAT with real users and live connector media | Before production-complete sign-off for live video playback. |
| `TI-025` | Authenticated user load plus live connector/media load for `kgf-studio` and `pukalakkatt-builders`. | Operator load/UAT run with real credentials and connector scenario inputs | Before production-complete sign-off for capacity and autoscaling claims. |
| `TI-026` | Authenticated product-surface UAT for `kgf-studio` and `pukalakkatt-builders` across login, legal acceptance, dashboard, live, alerts, watchlist, recordings, reports, LNPR/LPR, configured modules, and connector state/control behavior. | Operator product UAT with real tenant users and connector package rollout | Before production-complete sign-off for operational tenant readiness. |

Existing proof for those rows:

- MQTT bridge, API Gateway, topology, RTSP auth, and selected Live browser-slice
  simulations pass.
- Strict two-operational-tenant topology proof passes for `kgf-studio` and
  `pukalakkatt-builders`.
- Live auth-entry and signed-out shell checks pass for both operational tenants.
- Docker-backed k6 preflight and low-risk unauthenticated live load smoke pass.

## Source And Deployment Changes Covered By This Evidence

Detailed closure ledger:

- [`WORKLIST.md`](./WORKLIST.md)
- [`EVIDENCE.json`](./EVIDENCE.json)

Pushed commits covered by this evidence:

- `4b1ece2e fix(security): close tenant fallback gaps in machine runtime`
- `8b9a2ecf chore(deploy): pin tenant isolation runtime digests`
- `a17f9c0d test(deploy): assert ingest header spoof stripping`
- `44c68a07 fix(security): harden tenant media isolation gates`
- `a745d266 chore(deploy): add narrow media service cloudbuild configs`
- `5bdd4a85 chore(deploy): pin tenant media isolation digests`
- `57345f01 fix(security): require trusted ingest edge proof`
- `f86cf5ba fix(terraform): keep tenant cell output sensitive`
- `51525090 chore(deploy): pin edge proof service images`
- `52a866aa test(security): require ingest edge proof in boundary audit`
- `f3360312 fix(terraform): wire ingest edge proof across tenant profiles`
- `3939ebde fix(security): extend tenant isolation release gate`
- `2c228c64 fix(security): harden tenant boundary release gate`
- `0319a04d chore(deploy): pin tenant-boundary service images`
- `77e46347 test(security): verify tenant evidence image digests`
- `64a9abef test(security): verify tenant evidence catalog drift`
- `26cf2dc6 docs(security): record tenant catalog evidence gate`
- `d7fb82da fix(security): validate readme tenant evidence`
- `d0171348 test(security): source live audit tenants from evidence`

Security boundary changes proved in this artifact:

- MQTT bridge fails closed when tenant context is missing instead of falling back
  to a `default` tenant.
- MQTT bridge control endpoints require tenant context before publishing live
  control or stream-policy commands.
- API Gateway WebSocket ticket/socket paths reject missing tenant context instead
  of assigning a default tenant.
- Topology Redis feature, polygon, and occupancy paths reject missing tenant
  context instead of writing under a default tenant.
- Occupancy runtime no longer creates startup state for a default tenant.
- Runtime config generation no longer creates wildcard tenant MQTT grants when
  topology is empty.
- Terraform ingest edge strips caller-supplied machine-ingress and client-cert
  headers before Google Cloud injects verified mTLS client-certificate headers.
- API Gateway trusts forwarded mTLS identity only when the request arrives on
  the configured ingest host and carries the Terraform load-balancer-injected
  `x-veyviz-ingest-edge-proof` secret value.
- Recordings media metadata now fails closed unless object keys are scoped to
  the authenticated tenant prefix.
- Recordings no longer trusts caller-supplied `publicUrl` values unless they
  reference the same tenant-scoped GCS object.
- Recordings signed URL/delete paths re-check the final storage-resolved object
  key before using it.
- Watchlist, recordings, and reports domain services trim and reject blank
  tenant IDs before calling tenant-scoped service logic.
- Scheduled reports no longer use global email recipient fallback for tenant
  scheduled delivery.
- The inactive legacy forensics repository file was removed because it was not
  wired into the active module and contained tenant-blind SQL patterns.
- The stale forensics build exclude entry for the removed repository file was
  removed.
- Alerts, analytics, LPR, and topology runtime paths now trim/reject blank
  tenant IDs across the audited tenant-boundary read/write/control paths.
- LPR native read-model calls now normalize tenant IDs before DB filters and
  projection cursor access.
- Alerts taxonomy backfill now requires an explicit tenant and no longer runs a
  runtime all-tenant fallback path.
- Analytics destructive/reset and LNPR write helpers now use normalized tenant
  IDs before delegating to tenant-scoped stores.
- Topology live camera state and HD command paths now normalize/reject tenant IDs
  before reading state or publishing control commands.
- The evidence consistency gate now compares each recorded CloudBuild digest
  against the tenant Helm image pin and requires README proof to include that
  digest, so stale digest evidence fails before release signoff.
- The evidence consistency gate now also compares
  `EVIDENCE.json.environment.expectedTenants` against this README tenant list,
  Helm `tenantCatalog` realms, and
  `runtimePlaceholders.keycloak-allowed-tenants-overlay`, so a tenant added to
  Helm or omitted from the human-facing report cannot silently be omitted from
  the audit proof.
- The live tenant-isolation audit now loads its expected tenant list from this
  `EVIDENCE.json` manifest instead of a hardcoded list, so the live audit uses
  the same tenant source that the evidence checker compares against README,
  Helm tenant catalog, and Keycloak allowed-tenants configuration.
- The strict live tenant-isolation audit now reads
  `EVIDENCE.json.environment.operationalTenants`, currently `kgf-studio` and
  `pukalakkatt-builders`, so Indian Oil and Bhive remain configured tenants but
  are not treated as connector/topology failures until they are onboarded with
  real devices.
- The evidence consistency gate now requires every open proof row to be covered
  by `EVIDENCE.json.deferredBlockers` with scope, owner, expiry, proof, and
  reason, so connector/live-UAT exceptions cannot be left as vague partials.
- The web service worker no longer precaches or runtime-caches login pages.
  `/login`, `/en/login`, and `/ar/login` are network-only so stale PWA auth
  pages cannot race NextAuth CSRF cookies across tenant login attempts.

CloudBuild image evidence:

- `runtime-config-controller`: build
  `fd65cde0-0283-433d-a161-9248168b3db1`,
  digest
  `sha256:0c0ce2ec1d13b6745c642a0dd5796fc25eb805b22ca3667a5b2f3a82641ff089`.
- `mqtt-bridge`: build `37600716-50d8-408d-9dee-c6c5d40220c3`,
  digest
  `sha256:c784a3a510c9dbdd89b72499b6629d7dc99cae0d814014d33ff6e045b7ff7f28`.
- `signaling`: build `6e89681a-a551-44e7-bfc2-43572add23a5`,
  digest
  `sha256:80c0cb1a34b76681bb2218e8051063a2568f5fb226bd10acde5090d1ccb87b85`.
- `recordings-service`: build
  `fd685efa-12a3-4301-87d5-4c9fd26fd1f1`,
  digest
  `sha256:a6f5db10c9ce571e3c5af69577cbb6e25b77412398e7d258abea7aeea8c10fc8`.
- `reports-service`: build `25609c69-355e-4b9c-b29d-e6db4b620dc8`,
  digest
  `sha256:6d7c5f6d0fd8fdf24d31a0f7afd150d0d22e676a36ef79be3c2c0d6b7ba256ff`.
- `watchlist-service`: build
  `12ded881-dab6-4ab9-9012-cfe982a6bb43`,
  digest
  `sha256:f41ac3f906d6ad88ec292d6e04d798aee2bde69f489f0b74890ddb2fe2896aed`.
- `api-gateway`: build `58c83e94-5c2b-4e9b-98b5-1183d81f4d81`,
  digest
  `sha256:c2caf4a085726b05aab6cd33cb0f184cfb0fde32397dc96c431dde99b76dd8ea`.
- `watchlist-service`: build
  `aaf0cda0-3c26-42d3-8bba-7e4188fc0388`,
  digest
  `sha256:b24d9c665c2937ea1aa91bb84cebf98118a6c7c2acffaf22fd246fa07928feb2`.
- `forensics-service`: build
  `567e27c2-35cf-41f8-b1e9-84d1637a3f90`,
  digest
  `sha256:0d5d16d38c993769a569d885146c985543653b3f6006f7521f401fb5dc4e782a`.
- `operations-ledger-service`: build
  `1a1157da-c93b-4157-9e07-b495490454c6`,
  digest
  `sha256:b881f41d05ab15fe65c226f4f95a865e40aec19b46dc7f77955fe2cca5e20086`.
- `alerts-service`: build `ea4dd46c-cc27-4412-ba48-062bd41c5722`,
  digest
  `sha256:455a73141d2fc7c0858644b1069289d5612ce9b677be329f7be790b883310841`.
- `analytics-service`: build `32fc7f06-abd0-47c2-bb37-7466db070f46`,
  digest
  `sha256:522fa4692fbdfbf3219f75285c42628aa904b70e1d997e31ad459f993a7715f8`.
- `lpr-service`: build `d731b182-e5e1-4a45-a17c-4258f21f8923`,
  digest
  `sha256:161429fcd33fc170d00ab2f63db41cf8fd5c31c28e805f68522c5941e3b1dcc0`.
- `topology-service`: build `0cccfd29-f66f-45fe-b5f5-c0ba83c0c116`,
  digest
  `sha256:b3c1941a1d3af3d38e7f05cfd39ace18bbb5636b67bc912808d1e17bdbfb48ea`.
- `web`: build `65bef452-8249-4f94-a001-70f5617f323c`,
  digest
  `sha256:b79723924e991c5c82776432496f5e8e47cd42f3630ba2a242459628daf0992a`.

Terraform evidence:

- Terraform applied an in-place update to the global URL map
  `vevyiz-tenants-ingest`.
- The live URL map removes spoofable caller-supplied headers such as
  `x-machine-ingress-kind`, `x-client-cert-fingerprint`,
  `x-client-cert-uri-sans`, and `x-client-cert-tenant` before forwarding to the
  backend.
- `tools/deploy/terraform-global-edge.test.mjs` now asserts the full spoofable
  header removal contract so this does not regress silently.

## Fresh Verification On 2026-06-24

Fast source/static gates:

```powershell
node tools/security/check-tenant-isolation-worklist.mjs
node tools/security/check-tenant-isolation-evidence.mjs
node tools/security/check-tenant-isolation-source.mjs
node tools/security/audit-tenant-isolation-boundary.mjs
node tools/security/audit-live-tenant-isolation.mjs --self-test
node tools/security/plan-tenant-isolation-cleanup.mjs --self-test
node --test tools/security/audit-live-tenant-isolation.test.mjs
```

Result:

- `check-tenant-isolation-worklist.mjs`: passed with 26 rows, 0 partial rows,
  and 5 explicitly deferred rows.
- `check-tenant-isolation-evidence.mjs`: passed for Helm revision `67` and now
  verifies CloudBuild digest evidence against Helm image pins plus README proof,
  and verifies expected tenants against README, Helm tenant catalog, and
  Keycloak allowed-tenants overlay.
- `check-tenant-isolation-source.mjs`: passed.
- `audit-tenant-isolation-boundary.mjs`: passed.
- `audit-live-tenant-isolation.mjs --self-test`: passed.
- `plan-tenant-isolation-cleanup.mjs --self-test`: passed; the planner is
  non-mutating and only emits review candidates for tenantless or
  unexpected-tenant rows.
- `audit-live-tenant-isolation.test.mjs`: passed and proves the live audit loads
  expected tenants and operational tenants from `EVIDENCE.json` rather than a
  source-code constant.

Focused continuation checks:

```powershell
pnpm --filter @veyviz/recordings test -- recordings.service.spec.ts
pnpm --filter @veyviz/recordings build
pnpm --filter @veyviz/watchlist build
pnpm --filter @veyviz/reports build
pnpm --filter @veyviz/forensics build
```

Result:

- Recordings media tenant-scope tests passed.
- Recordings, watchlist, reports, and forensics service builds passed.
- Full package Jest runs for those four services were attempted together, but
  the shell killed them at 120 seconds; they are not counted as passed.

Live release gate:

```powershell
$env:RUNTIME_BASE_URL='https://app.veyviz.com'
$env:RUNTIME_GATEWAY_HEALTH_URL='https://app.veyviz.com/api/healthz'
$env:RUNTIME_LOGIN_URL='https://app.veyviz.com/login'
pnpm run check:tenant-isolation:release-gate
```

Result:

- Worklist closure gate: passed.
- Source tenant-isolation gate: passed.
- Boundary audit: passed.
- Live tenant isolation audit: passed.
- Runtime SLO/security smoke: passed.
  - `https://app.veyviz.com/api/healthz` returned `200`.
  - `https://app.veyviz.com/login` returned `200`.
  - Browser-call block for BFF camera registry returned `403`.
  - Query-token rejection returned `400`.
- Production-complete caveat: non-strict release-gate success still reports 5
  explicitly deferred worklist rows, so this is not full browser/product UAT
  proof.
- Warnings:
  - `indian-oil-corp` exists as a configured tenant but is not in the current
    operational proof tenant set.
  - `bhive-workspace` exists as a configured tenant but is not in the current
    operational proof tenant set.

Post media-isolation rollout verification:

```powershell
helm upgrade --install vevyiz-tenants deploy/helm/veyviz-hub `
  -n vevyiz-tenants `
  --create-namespace `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
  --timeout 30m `
  --debug

kubectl -n vevyiz-tenants rollout status deploy/recordings-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/reports-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/watchlist-service --timeout=5m
```

Result:

- Helm release `vevyiz-tenants` upgraded to revision `64`, status
  `deployed`.
- `recordings-service`, `reports-service`, and `watchlist-service` rolled out
  successfully.
- Running images:
  - `recordings-service@sha256:a6f5db10c9ce571e3c5af69577cbb6e25b77412398e7d258abea7aeea8c10fc8`
  - `reports-service@sha256:6d7c5f6d0fd8fdf24d31a0f7afd150d0d22e676a36ef79be3c2c0d6b7ba256ff`
  - `watchlist-service@sha256:f41ac3f906d6ad88ec292d6e04d798aee2bde69f489f0b74890ddb2fe2896aed`
- Fresh post-rollout non-strict release gate passed against
  `https://app.veyviz.com`.

Post rev65/rev66/rev67 rollout verification:

```powershell
helm lint deploy/helm/veyviz-hub `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml

helm upgrade --install vevyiz-tenants deploy/helm/veyviz-hub `
  -n vevyiz-tenants `
  --create-namespace `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
  --timeout 30m `
  --debug

kubectl -n vevyiz-tenants rollout status deploy/forensics-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/operations-ledger-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/reports-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/alerts-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/analytics-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/lpr-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/topology-service --timeout=5m
```

Result:

- Helm release `vevyiz-tenants` is revision `67`, status `deployed`.
- `forensics-service` is running digest
  `sha256:0d5d16d38c993769a569d885146c985543653b3f6006f7521f401fb5dc4e782a`.
- `operations-ledger-service` is running digest
  `sha256:b881f41d05ab15fe65c226f4f95a865e40aec19b46dc7f77955fe2cca5e20086`.
- `alerts-service` is running digest
  `sha256:455a73141d2fc7c0858644b1069289d5612ce9b677be329f7be790b883310841`.
- `analytics-service` is running digest
  `sha256:522fa4692fbdfbf3219f75285c42628aa904b70e1d997e31ad459f993a7715f8`.
- `lpr-service` is running digest
  `sha256:161429fcd33fc170d00ab2f63db41cf8fd5c31c28e805f68522c5941e3b1dcc0`.
- `topology-service` is running digest
  `sha256:b3c1941a1d3af3d38e7f05cfd39ace18bbb5636b67bc912808d1e17bdbfb48ea`.
- `forensics-service`, `operations-ledger-service`, and `reports-service`
  rollouts passed.
- `alerts-service`, `analytics-service`, `lpr-service`, and
  `topology-service` rollouts passed.
- `https://app.veyviz.com/api/healthz` returned `200`.
- `pnpm run check:tenant-isolation:static-gate` passed with 26 tests.
- `pnpm run deploy:config:test` passed with `100` tests.
- `pnpm run check:tenant-isolation:release-gate` passed against
  `https://app.veyviz.com`.

Post rev68 web auth-cache rollout verification:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/pwa-assets.spec.ts --project=chromium -g "offline shell"

gcloud builds submit . `
  --project=vevyiz-tenants `
  --config=cloudbuild.web.yaml `
  --substitutions="_REGISTRY=asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz,_TAG=web-sw-auth-network-only-20260624230136"

helm upgrade --install vevyiz-tenants deploy/helm/veyviz-hub `
  -n vevyiz-tenants `
  --create-namespace `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
  --timeout 30m `
  --debug

kubectl -n vevyiz-tenants rollout status deploy/web --timeout=10m

$env:E2E_WEB_NO_SERVER='1'
$env:E2E_WEB_BASE_URL='https://app.veyviz.com'
$env:E2E_IGNORE_HTTPS_ERRORS='1'
$env:E2E_DEFAULT_TENANT='kgf-studio'
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium

$env:E2E_DEFAULT_TENANT='pukalakkatt-builders'
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium --reporter=line

pnpm --filter @veyviz/web exec playwright test tests/e2e/pwa-assets.spec.ts --project=chromium -g "offline shell" --reporter=line
```

Result:

- Local PWA regression passed: offline shell remains cached while auth entry
  pages stay network-only.
- CloudBuild `65bef452-8249-4f94-a001-70f5617f323c` pushed
  `web@sha256:b79723924e991c5c82776432496f5e8e47cd42f3630ba2a242459628daf0992a`.
- Helm revision `68` deployed the new web digest and `deploy/web` rolled out.
- Live `/sw.js` serves `veyviz-pwa-shell-v9` and does not precache or cache
  login pages.
- Live `auth-entry.spec.ts` passed `5/5` for `kgf-studio`.
- Live `auth-entry.spec.ts` passed `5/5` for `pukalakkatt-builders`.
- Live PWA regression passed `1/1` against `https://app.veyviz.com`.

Strict live gate:

```powershell
$env:RUNTIME_BASE_URL='https://app.veyviz.com'
$env:RUNTIME_GATEWAY_HEALTH_URL='https://app.veyviz.com/api/healthz'
$env:RUNTIME_LOGIN_URL='https://app.veyviz.com/login'
pnpm run check:tenant-isolation:release-gate:strict
```

Result:

- Source tenant-isolation gate: passed.
- Boundary audit: passed.
- Strict live audit checks operational tenants from `EVIDENCE.json`:
  `kgf-studio` and `pukalakkatt-builders`.
- Indian Oil and Bhive are configured tenants but not operational proof tenants
  in this gate.
- Runtime SLO/security smoke passed:
  - gateway health `200`
  - login page `200`
  - browser BFF camera-registry block `403`
  - query-token rejection `400`
- Docker-backed k6 load preflights passed:
  - `pnpm loadtest:validate`
  - `pnpm loadtest:auth:validate`
- Strict release gate passed. It still prints the expected warnings that Indian
  Oil and Bhive are configured tenants with no operational topology in this
  proof scope.
- The strict gate now reports `0` partial rows and `5` explicit deferred rows:
  `TI-005`, `TI-007`, `TI-009`, `TI-025`, and `TI-026`.

Load-test runner preflight:

```powershell
docker version --format '{{.Server.Version}}'
pnpm loadtest:validate
pnpm loadtest:auth:validate
```

Result:

- Docker Desktop was reachable with server version `29.3.1`.
- Both k6 validation commands now pass with Docker Desktop available.
- This proves the load-test runner path is available again.
- A low-risk live steady-state smoke also passed:
  - command:
    `powershell -File tools/load-tests/run-k6.ps1 -Scenario steady-state -BaseUrl https://app.veyviz.com -ResultsDir .tmp\load-tests\tenant-isolation-steady-smoke-20260624-docker -InsecureSkipTlsVerify`
  - scaled by `DURATION_SCALE=0.02`, `RATE_SCALE=0.25`, `VU_SCALE=0.25`
  - result: 121 iterations, 293 checks, 0 failed HTTP requests, p95
    `http_req_duration=55.93ms`
- This does not yet prove authenticated user load or live connector/media load.

Historical contamination cleanup dry run:

```powershell
node tools/security/plan-tenant-isolation-cleanup.mjs --from-live
```

Result:

- The command is non-mutating and has no apply mode.
- The live plan returned `status=clean`.
- No historical tenantless or unexpected-tenant rows requiring cleanup were
  reported in the audited tenant-owned collections.

Focused simulation/mock proof for the remaining deferred live-UAT rows:

```powershell
pnpm --filter @veyviz/mqtt-bridge exec tsx src/telemetry-forwarding.spec.ts
pnpm --filter @veyviz/api-gateway test -- device-mtls-identity.spec.ts device-mtls.guard.spec.ts device.service.spec.ts oidc.guard.spec.ts
pnpm --filter @veyviz/api-gateway test -- live.service.spec.ts rtsp-auth.service.spec.ts
pnpm --filter @veyviz/topology test -- topology.service.spec.ts

$env:E2E_DEFAULT_TENANT='kgf-studio'
pnpm --filter @veyviz/web exec playwright test tests/e2e/live.spec.ts --project=chromium -g "top-left site selector|main Live opens SD-only|HD playback mints the stream token|SD cameras advertised as H265" --reporter=line
```

Result:

- MQTT bridge tenant command simulation passed. It proves tenantless telemetry
  and tenantless HD control fail closed, heartbeat/live-state forwarding carries
  tenant context, HD control topics are tenant-scoped, and MQTT v5 user
  properties carry the tenant ID.
- API Gateway device mTLS publish-ticket regression pack passed: 4 suites, 49
  tests. It covers URL-encoded and base64 URI SAN tenant/device extraction,
  fail-closed device mTLS auth without complete identity, spoofed header
  rejection without trusted ingest edge proof, and publish-ticket rejection for
  topology tenant/path mismatch before MediaMTX signing.
- API Gateway live/RTSP auth focused tests passed: 2 suites, 40 tests. They
  cover tenant-scoped stream authorization, RTSP read/publish paths, MediaMTX
  readiness gating, stale HD-path suppression, HD/PTZ tenant forwarding,
  tenantless publish rejection, and cross-tenant read-ticket rejection.
- Topology HD command focused tests passed: 1 suite, 20 tests. They cover tenant
  normalization/rejection before live state reads and live HD command
  forwarding.
- Selected Live browser-slice tests passed: 4 tests. They cover site filtering
  without cross-site leakage, SD-only grid behavior without hidden viewer-HD
  start, stream-token minting after cold HD is advertised, and H265 SD
  compatibility through the `sd_h264` path.
- These checks strengthen `TI-005`, `TI-007`, `TI-009`, and `TI-026`, but they
  do not replace real operational tenant browser/playback/connector UAT.

Signed-out live product shell proof for operational tenants:

```powershell
$env:E2E_WEB_NO_SERVER='1'
$env:E2E_WEB_BASE_URL='https://app.veyviz.com'
$env:E2E_IGNORE_HTTPS_ERRORS='1'
$env:E2E_DEFAULT_TENANT='kgf-studio'
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium -g "signed-out shell" --reporter=line

$env:E2E_DEFAULT_TENANT='pukalakkatt-builders'
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium -g "signed-out shell" --reporter=line
```

Result:

- The signed-out shell, redirect, manifest, service worker, and offline page
  checks passed once each for `kgf-studio` and `pukalakkatt-builders`.
- This is not a substitute for authenticated product UAT.

Runtime status checks:

```powershell
helm status vevyiz-tenants -n vevyiz-tenants
kubectl -n vevyiz-tenants get deploy runtime-config-controller mqtt-bridge signaling api-gateway-alerts reports-service cloud-processor -o wide
kubectl top nodes
```

Result:

- Helm release `vevyiz-tenants` is `deployed`, revision `68`.
- Latest deploy time: `Wed Jun 24 23:12:28 2026`.
- Updated runtime deployments are ready and running the expected immutable
  digests:
  - `alerts-service@sha256:455a73141d2fc7c0858644b1069289d5612ce9b677be329f7be790b883310841`
  - `analytics-service@sha256:522fa4692fbdfbf3219f75285c42628aa904b70e1d997e31ad459f993a7715f8`
  - `lpr-service@sha256:161429fcd33fc170d00ab2f63db41cf8fd5c31c28e805f68522c5941e3b1dcc0`
  - `topology-service@sha256:b3c1941a1d3af3d38e7f05cfd39ace18bbb5636b67bc912808d1e17bdbfb48ea`
  - `runtime-config-controller@sha256:0c0ce2ec1d13b6745c642a0dd5796fc25eb805b22ca3667a5b2f3a82641ff089`
  - `mqtt-bridge@sha256:c784a3a510c9dbdd89b72499b6629d7dc99cae0d814014d33ff6e045b7ff7f28`
  - `signaling@sha256:80c0cb1a34b76681bb2218e8051063a2568f5fb226bd10acde5090d1ccb87b85`
  - `recordings-service@sha256:a6f5db10c9ce571e3c5af69577cbb6e25b77412398e7d258abea7aeea8c10fc8`
  - `reports-service@sha256:6d7c5f6d0fd8fdf24d31a0f7afd150d0d22e676a36ef79be3c2c0d6b7ba256ff`
  - `watchlist-service@sha256:f41ac3f906d6ad88ec292d6e04d798aee2bde69f489f0b74890ddb2fe2896aed`
  - `web@sha256:b79723924e991c5c82776432496f5e8e47cd42f3630ba2a242459628daf0992a`
- All expected deployments checked in this pass are ready.
- `cloud-processor` remains intentionally scaled to `0/0`.
- `reports-service` was observed autoscaled between `3/3` and `4/4` during
  this proof window.
- HPA snapshot:
  - `reports-service-hpa`: CPU `130%/70%`, memory `29%/80%`,
    replicas `4`.
  - `web-hpa`: CPU `21%/70%`, memory `56%/80%`, replicas `3`.
  - `api-gateway-core-hpa`: CPU `33%/70%`, memory `25%/80%`,
    replicas `1`.

Current resource note:

- `reports-service` is CPU-bound under current load and has reached its current
  max replica setting of `4`.
- This is not a tenant isolation failure, but it is capacity evidence to carry
  into the load-test and right-sizing phase.

Runtime config status:

```powershell
kubectl -n vevyiz-tenants get cm api-gateway-core-config web-config signaling-config mediamtx-config turn-config -o yaml `
  | Select-String -Pattern "KEYCLOAK_ALLOWED_TENANTS|CONNECTOR_MQTT_PUBLIC_URL|RTSP_PUBLISH_PUBLIC_BASE|DEVICE_MTLS|TURN_EXTERNAL_IP|ICE_TURNS|34.100.128.15|34.14.194.77"

kubectl -n veyviz-machine-ingress get svc machine-ingress-tailnet -o wide
kubectl -n vevyiz-tenants get hpa,vpa
```

Result:

- Allowed tenants are `kgf-studio,indian-oil-corp,bhive-workspace,pukalakkatt-builders`.
- Device mTLS enforcement is enabled:
  - `DEVICE_MTLS_ENFORCE=true`
  - `DEVICE_MTLS_REQUIRE_PERMISSION=true`
- Machine ingress names are tenant-scoped and product-spelled:
  - `mqtts://veyviz-tenants-machine-ingress.tail4507f4.ts.net:8883`
  - `rtsp://veyviz-tenants-machine-ingress.tail4507f4.ts.net:8554`
- Machine ingress Tailscale service exposes:
  - `100.67.86.39`
  - `veyviz-tenants-machine-ingress.tail4507f4.ts.net`
- TURN uses tenant IP `34.100.128.15`.
- No stale `34.14.194.77` value was present in the checked runtime config output.
- HPA is active for application services including web, API gateways, reports, live-video, and service workloads.
- VPA recommender objects exist; most are `Off`, with `mediamtx` in `InPlaceOrRecreate`.

## Interpretation

The deployed system did not show a tenant-isolation violation in the audited Mongo/runtime topology boundary.

The strict live gate now proves operational topology for `kgf-studio` and `pukalakkatt-builders`. For `indian-oil-corp` and `bhive-workspace`, this artifact records them as configured-only tenants; their connector/media/MQTT paths still require operational onboarding before they can be claimed.

This artifact also must not be read as proof that every CRUD path in every service has been manually exercised with every tenant persona. The source/static gates and live structural audit are strong guardrails, but the product still needs full operational UAT for the in-scope tenants with real users, browser flows, and connector/media behavior.

## Explicit Non-Claims

This evidence does **not** claim:

- every read/write/update/delete path in every product service has been
  manually exercised with every configured tenant;
- Indian Oil and Bhive connector/media/MQTT paths are proven; they are
  configured-only tenants in this gate;
- authenticated user load or live connector/media load is production-proven;
- browser-product UAT is complete for the operational tenants.

The safe statement is narrower:

```text
The known tenant-default and spoofable machine-ingress boundary failures found
in this audit were fixed through source, CloudBuild, Terraform, and Helm; the
normal and strict release gates pass for operational tenants KGF and
Pukalakkatt; browser/live UAT and authenticated/load proof remain open.
```

## Production Gate Status

- `kgf-studio`: operational topology present in live audit.
- `pukalakkatt-builders`: operational topology present in live audit.
- `indian-oil-corp`: configured tenant, intentionally outside current operational proof.
- `bhive-workspace`: configured tenant, intentionally outside current operational proof.

## Remaining Required Proof Before Calling Tenant Isolation Fully Production-Proven

1. Keep the strict gate green before every tenant-isolation release:

```powershell
$env:RUNTIME_BASE_URL='https://app.veyviz.com'
$env:RUNTIME_GATEWAY_HEALTH_URL='https://app.veyviz.com/api/healthz'
$env:RUNTIME_LOGIN_URL='https://app.veyviz.com/login'
pnpm run check:tenant-isolation:release-gate:strict
```

2. Run authenticated user load and live connector/media load with real
   credentials and selected scenarios.

3. Run product-surface UAT with real users for `kgf-studio` and
   `pukalakkatt-builders`:
   - login and legal acceptance
   - dashboard
   - live
   - alerts
   - watchlist
   - recordings
   - reports
   - LNPR/LPR
   - forensics where enabled
   - operations ledger where enabled
   - connector publish/state/control paths

4. Leave these explicitly outside the current proof until separately scheduled:
   - Indian Oil connector/media/MQTT topology proof
   - Bhive connector/media/MQTT topology proof
   - live-tab/stream-health connector redeploy work if the current connector
     package must be upgraded before browser playback or HD command propagation
