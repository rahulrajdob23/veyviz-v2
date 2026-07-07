# Phase 4 Product Delta Inventory

This inventory compares the latest product branch against the GKE migration baseline branch point. It is informational only: no product code was merged, no cloud resources were touched, no images were pushed, and no production or VM runtime configuration was changed.

## Scope

- Source product branch: `origin/veyviz_hub_with_dashboard`
- Source product SHA after fetch: `26785dda9ad34213ec427929f45afb7a60d652b0`
- GKE comparison target: `codex/phase3-gke-runtime-execution`
- GKE comparison target SHA: `0ab4a3298c78a335a54dbff1c46817932db4e2d0`
- Merge-base: `75fb887f5454a3243a74e292a6dabf90af892ae7`
- Product commits after merge-base: 25
- File delta command: `git diff --name-status 75fb887f5454a3243a74e292a6dabf90af892ae7..origin/veyviz_hub_with_dashboard`

## Product Commits Found

| SHA | Date | Subject |
| --- | --- | --- |
| `bb8d1bbd` | 2026-04-24 | Codex/occupancy hardening clean (#12) |
| `fb1e19bb` | 2026-04-27 | graphify |
| `58212c00` | 2026-04-27 | Merge branch `veyviz_hub_with_dashboard` of `https://github.com/accumenbridge/veyviz_hub_dashboard` into `veyviz_hub_with_dashboard` |
| `44573a52` | 2026-04-29 | [codex] Add Redis publisher access (#15) |
| `1ba1038d` | 2026-04-29 | Combine Redis publisher, RTSP TTL, and calibration fixes (#17) |
| `df99c068` | 2026-05-02 | fix: harden demo iam bootstrap and dispatch retries |
| `7e423fc4` | 2026-05-06 | Fix/livestream 04 05 2026 (#19) |
| `cf3952dc` | 2026-05-06 | Harden enterprise access control (#20) |
| `b3418f94` | 2026-05-07 | [codex] Phase 0 company safety gate and UX fixes (#22) |
| `42867d1e` | 2026-05-08 | [codex] Fix IAM binding revoke and duplicate grants (#23) |
| `62452ed7` | 2026-05-08 | [codex] Harden scoped IAM access controls (#24) |
| `4bffba6c` | 2026-05-10 | feat: render tenant media runtime config |
| `4973eea8` | 2026-05-10 | feat: add demand-driven SD compatibility control plane |
| `6b204f1b` | 2026-05-11 | feat: make live playback demand-driven and resilient |
| `e61dad9d` | 2026-05-04 | fix(auth): isolate web sessions onto dedicated Redis |
| `4533f063` | 2026-05-11 | fix: right-size redis memory defaults |
| `1fdb14ff` | 2026-05-11 | fix(web): use app locale type for live messages |
| `982ded60` | 2026-05-11 | fix(deploy): wire auth redis runtime defaults |
| `79cab953` | 2026-05-11 | fix(deploy): refresh pki for auth redis rollout |
| `84e7b96e` | 2026-05-11 | fix(deploy): avoid waiting twice for pki refresh |
| `1937d714` | 2026-05-11 | feat(web): refresh watchlist and forensics workspaces (#26) |
| `d711df58` | 2026-05-11 | feat(watchlist): add durable object refs for sync payloads (#27) |
| `88585929` | 2026-05-11 | fix(web): clean forensics user-facing labels (#28) |
| `b827a076` | 2026-05-11 | docs: restore new project tenant runbook (#29) |
| `26785dda` | 2026-05-12 | Operations Ledger Phase 2 rollout hardening (#30) |

## Product Change Themes

- Redis publisher access: new frontend setup flow, API gateway routes, topology services/models, ACL and CA-certificate surfaces, MQTT topic routing, and related docs/tests.
- Camera calibration: topology camera calibration models/services, API gateway facade routes, frontend clients, readiness/correlation helpers, and operator examples.
- Live video and media: tenant MediaMTX runtime rendering, direct UDP VM compose profile, demand-driven SD/HD lease control plane, RTSP auth TTL, live transcoder/cloud processor/MQTT bridge changes, and frontend playback demand tracking.
- Enterprise access and security: legal acceptance guard and UI, scoped IAM hardening, duplicate grant fixes, mTLS certificate-status handling, service-client access hardening, Keycloak theme/bootstrap updates, and phase-0 legal smoke tooling.
- Auth Redis split: dedicated web-session Redis settings, memory sizing, PKI refresh and runtime env rendering changes.
- Watchlist and forensics: refreshed frontend workspaces, durable object refs in watchlist sync payloads, and forensics label cleanup.
- Operations Ledger Phase 2: new frontend workspace, shared domain contracts, analytics models/services, API gateway controllers/object auth, permission/menu updates, and a VM enablement script.
- Generated analysis artifacts: `apps/graphify-out/**` and `services/graphify-out/**` add large generated graph/report/cache outputs.

## Changed File Classification

The raw delta contains 1128 changed paths. Of those, 696 are generated graphify artifacts and are collapsed by tree below.

| Category | Count | Key paths and notes |
| --- | ---: | --- |
| app/frontend | 138 | `apps/web/app/**`, `apps/web/components/**`, `apps/web/hooks/**`, `apps/web/i18n/**`, `apps/web/lib/**`, `apps/web/public/**`; includes legal acceptance, Redis publishers, camera calibration, live playback, watchlist/forensics, operations ledger, PWA/brand assets, auth/session Redis changes, and menu/permission wiring. |
| backend services | 94 | `services/api-gateway/**`, `services/analytics/**`, `services/topology/**`, `services/watchlist/**`, `services/live-transcoder/**`, `services/cloud-processor/**`, `services/mqtt-bridge/**`, `services/integration-dispatcher/**`, `services/runtime-config-refresher/**`, `services/forensics/**`; includes API facades, domain services, lease stores, dispatch retries, analytics operations ledger services, live media service changes, and MQTT routing. |
| shared libs/domain contracts | 6 | `libs/shared/src/domain/camera-calibration.ts`, `libs/shared/src/domain/operations-ledger.ts`, `libs/shared/src/domain/redis-publisher.ts`, `libs/shared/src/domain/permission-catalog.ts`, `libs/shared/src/index.ts`, `libs/shared/src/types.ts`. |
| Docker/Compose/VM deployment | 11 | `apps/web/Dockerfile`, `docker-compose.vm.yml`, `docker-compose.vm.direct-udp.yml`, `docker/caddy/Caddyfile`, `docker/internal-tls-proxy/Caddyfile`, `tools/redis/Dockerfile`, `vm-setup/deploy-code.ps1`, `vm-setup/enable-operations-ledger.mongosh.js`, `vm-setup/render-mediamtx-config.py`, `vm-setup/render-runtime-env.sh`, `vm-setup/start-stack.sh`. |
| database/migrations | 30 | New analytics operations ledger models, topology calibration/legal/Redis publisher models, changed perimeter and IAM/service-client/topology-sync models, and `vm-setup/enable-operations-ledger.mongosh.js`. No `migrations/` tree was added in this product delta. |
| infra/env/secrets | 15 | `.env.example`, `.env.vm.example`, `docker/internal-http-pki/init.sh`, `docker/redis/start-tls.sh`, Keycloak bootstrap/theme files and assets, `vm-setup/initialize-secret-manager.ps1`; these are example/runtime wiring changes and must be reviewed before any GKE secret model update. |
| package/dependency/lockfile | 5 | `.eslintrc.cjs`, root `package.json`, `pnpm-lock.yaml`, `services/analytics/package.json`, `services/mqtt-bridge/package.json`. |
| tests/docs | 133 | Product docs/runbooks, context handoff docs, frontend/backend specs, Playwright E2E specs, load-test changes, legal smoke, Redis tooling, security checks, regression test for MediaMTX config, and `.gitignore`. |
| tests/docs - generated graphify artifacts | 696 | `apps/graphify-out/**` has 243 files. `services/graphify-out/**` has 453 files. These are generated cache/report/graph outputs and should not drive GKE manifest changes directly. |

## Direct GKE Tree Delta

No paths changed under these GKE baseline surfaces in the product branch delta:

- `deploy/k8s/**`
- `rendered/k8s/**`
- `services/runtime-config-controller/**`
- `tools/k8s/**`
- `tools/gke/**`

That means Phase 4 merge-forward work is not a straight manifest merge. It needs product-to-GKE reconciliation.

## GKE Impact Summary

| Surface | Impact | Inventory finding |
| --- | --- | --- |
| Kubernetes manifests | High | No manifests changed directly, but product runtime surfaces expanded. Future work should reconcile env vars, ports, probes, volumes, services, jobs, and network policies for `web`, `api-gateway`, `analytics`, `topology`, `watchlist`, `mqtt-bridge`, `live-transcoder`, `cloud-processor`, `integration-dispatcher`, and runtime config rendering. |
| Service packs | High | Operations ledger, legal acceptance, Redis publisher setup, scoped IAM, camera calibration, watchlist object refs, and demand-driven live video may require ServicePack capability decisions and menu/permission projections. `integration-dispatcher` dispatch retry changes should stay aligned with the optional `integrations` pack. |
| Image inventory | High | Service and frontend code changed across existing image targets, `apps/web/Dockerfile` changed, and `tools/redis/Dockerfile` was added for VM/helper use. If merged, application image build readiness and image inventory must be refreshed before any publish lane. |
| runtime-config-controller | High | Product changes modify `services/runtime-config-refresher/**` plus VM scripts for tenant MediaMTX config rendering. The GKE baseline replaces the VM refresher pattern with `runtime-config-controller`, so the MediaMTX/runtime env rendering semantics need to be ported or explicitly documented as a gap. |
| Data-plane wiring | High | New or changed Redis usage includes dedicated auth/session Redis, Redis publisher ACLs, live HD/SD lease stores, and transient media/control-plane Redis behavior. New Mongo/ODM model surfaces include operations ledger, calibration, legal acceptance, Redis publisher access, and watchlist durable object refs. GKE data-plane plans must keep Redis transient where required and map durable data to Mongo/Postgres/GCS authorities. |
| Security/secret model | High | Legal acceptance, scoped IAM, mTLS certificate-status checks, Redis publisher CA/ACL/password rotation surfaces, Keycloak theme/bootstrap changes, Secret Manager initialization changes, and PKI refresh scripts all touch security-sensitive runtime behavior. No real secret values should be introduced during merge-forward; only placeholders/operator-owned inputs belong in Git. |
| Live-video/media | High | Direct UDP VM compose profile, MediaMTX rendering, SD/HD leases, RTSP auth TTL, WHEP handling, live transcoder changes, MQTT routing, and frontend viewport demand tracking all affect the live-video GKE pack. Ports, service discovery, network policy, TURN/WHEP paths, and media proof tools need review after merge-forward. |

## Merge-Forward Watchlist

- Re-run image inventory and build-readiness checks after product code is merged into the GKE baseline; the current Phase 3 evidence does not cover these product deltas.
- Treat all VM helper and PKI script changes as inputs to the VM-helper elimination gate, not as Kubernetes implementation instructions.
- Reconcile `runtime-config-refresher` media rendering with the GKE `runtime-config-controller` design before claiming parity.
- Decide whether operations ledger is part of `analytics`, a distinct capability pack, or a tenant-gated optional pack before adding Kubernetes ownership.
- Reconcile Redis auth split and Redis publisher access with Secret Manager and external-secrets design; do not embed passwords, certificates, or real endpoint values in manifests.
- Add or update GKE media proof coverage for demand-driven playback, SD transcode leases, HD leases, WHEP proxy behavior, and direct UDP/MediaMTX runtime config.
- Review generated graphify output before merge-forward; it is large and appears documentary/generated rather than runtime-critical.

## Validation Notes

- `git fetch origin` was run before computing the merge-base.
- Merge-base was computed between `origin/veyviz_hub_with_dashboard` and `codex/phase3-gke-runtime-execution`.
- `git diff --check` passed after the inventory file was visible to Git as an intent-to-add path.
- Added lines in this inventory were scanned for common credential value patterns; no secret-value patterns were found.
- No merge, cherry-pick, product-code edit, cloud command, image push, GKE command, IAM command, Secret Manager command, database command, bucket command, DNS command, VM command, or production runtime change was performed.
