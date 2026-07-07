# Phase 4 Product Sync Merge Report

## Summary

- Result: PASS for local merge-forward validation; GKE execute readiness remains blocked by expected operator-owned evidence gaps.
- Target branch: `codex/phase4-product-sync-merge`.
- Product branch merged: `origin/veyviz_hub_with_dashboard`.
- Product branch head merged: `26785dda9ad34213ec427929f45afb7a60d652b0`.
- Merge base: `75fb887f5454a3243a74e292a6dabf90af892ae7`.
- Pre-merge GKE branch head: `58b20cf03ea3ce2bc782a56b6df2d64865d03ab9`.
- Merge command: `git merge --no-ff origin/veyviz_hub_with_dashboard`.
- Cloud/runtime boundary: no cloud, image push, Kubernetes apply, GKE, DNS, IAM, Secret Manager, database, bucket, VM runtime, or production command was run.

## Conflicts Resolved

| File | Resolution |
| --- | --- |
| `context/CURRENT_TASK.md` | Rewritten to keep Phase 4/GKE migration context authoritative, record the product merge-forward, and discard stale product/VM task state as current status. |
| `libs/shared/src/index.ts` | Resolved by unioning exports from both sides: preserved GKE migration exports and added product exports for camera calibration, operations ledger, and Redis publisher domains. |

## Files With Manual Conflict Resolution

- `context/CURRENT_TASK.md`
- `libs/shared/src/index.ts`

No duplicate export conflict required aliasing or renaming. All exported modules referenced by the resolved `libs/shared/src/index.ts` exist in `libs/shared/src/domain`.

## Product Changes Integrated

- Redis publisher access surfaces across shared domain contracts, topology, API gateway, frontend setup flows, Redis tooling, and VM runtime wiring.
- Dedicated auth/session Redis defaults and Redis memory/trim tooling, including root `ioredis` dependency and `check:redis:memory`.
- Camera calibration contracts, topology models/services/controllers, API gateway facades, frontend calibration clients, and operator docs/examples.
- Legal acceptance and scoped IAM/service-client hardening surfaces.
- Demand-driven live playback, SD/HD lease control, WHEP recovery settings, MediaMTX rendering, RTSP TTL changes, MQTT topic routing, and VM direct-UDP profile.
- Watchlist durable object refs, refreshed watchlist/forensics frontend workspaces, and forensics label cleanup.
- Operations Ledger Phase 2 shared contracts, analytics models/services, API gateway routes, frontend workspace, permissions/menu wiring, and VM enablement script.
- Product docs, tests, Keycloak theme/bootstrap updates, VM/Compose scripts, and generated `apps/graphify-out/**` / `services/graphify-out/**` artifacts.

## Package And Lockfile Reconciliation

- `package.json` auto-merged product script/dependency changes.
- Preserved `js-yaml` in `devDependencies` and overrides for GKE/K8s validators.
- Integrated product `ioredis` root dependency and Redis/legal smoke scripts.
- `pnpm-lock.yaml` auto-merged with product dependency graph updates.
- `pnpm install --frozen-lockfile` passed. The optional/native `cpu-features` install emitted the known compiler-detection warning but did not fail pnpm.

## Safety Scan Adjustments

- The merge initially carried concrete product VM host/project/Tailnet examples from the product branch.
- Replaced those with placeholders or reserved example values in product docs/tests and Redis publisher defaults.
- Replaced the Redis external publisher fallback host with `redis.example.test`; production must set `REDIS_EXTERNAL_HOST` or `REDIS_HOST`.
- No real private keys, service-account JSON, API keys, real credential-bearing URIs, or real host/project literals remained in staged additions after sanitization.
- Credential URI scan still sees placeholder examples using `<shown-once-password>` and example domains; these are documentation/test fixtures, not secrets.

## GKE Impact Found

- No staged changes were introduced under protected GKE migration surfaces: `deploy/k8s/**`, `rendered/k8s/**`, `tools/k8s/**`, `tools/gke/**`, `docs/gke/**`, `docs/k8s-*.md`, or `docs/adr/**`.
- Product env surface expanded with auth Redis, Redis trim/memory controls, stream visibility/WHEP recovery controls, SD H.264 transcode controls, MediaMTX WebRTC UDP/additional-host controls, AI sync signing placeholder, and stricter device mTLS permission defaults.
- Product VM/Compose surfaces added `redis-auth`, TLS/PKI/runtime rendering changes, a direct-UDP compose profile, MediaMTX rendering script, and `tools/redis/Dockerfile`; these remain VM/product files and were not translated into GKE manifests.
- Product runtime-config changes modify `services/runtime-config-refresher/**`; GKE must keep `runtime-config-controller` as the Kubernetes path and port only required semantics in a later reviewed task.
- Product media changes affect WHEP/RTSP/MQTT/live transcoding assumptions; GKE follow-up must keep raw RTSP/MQTT private and avoid public `LoadBalancer`, `NodePort`, `hostPort`, or broad ingress exposure.
- Product Redis changes affect auth sessions, publisher ACLs, and transient media/control-plane stores; GKE follow-up must keep Redis private, transient, bounded, and non-authoritative.
- Product image surfaces changed, including `apps/web/Dockerfile` and service source packages; image inventory/build-readiness evidence needs refresh before any publish lane.
- Operations Ledger, Redis publisher access, camera calibration, legal acceptance, scoped IAM, watchlist object refs, and demand-driven live playback need ServicePack/capability ownership review before GKE parity can be claimed.

## Follow-Up Items

1. Reconcile new product env vars into GKE operator input contracts and runtime-config-controller only after security review.
2. Refresh image inventory and no-push image build evidence for the post-merge product tree.
3. Decide ServicePack/capability ownership for operations ledger, Redis publisher access, camera calibration, legal acceptance, and demand-driven live playback.
4. Review generated `graphify-out` artifacts for repo policy, size, and sanitization; keep them from driving GKE manifests.
5. Add or extend validators for Redis/RTSP/MQTT public exposure, `GOOGLE_APPLICATION_CREDENTIALS` key-file regressions, cloud-literal docs/examples, and generated-artifact denylisting.
6. Reconcile MediaMTX/runtime rendering semantics with `runtime-config-controller`; do not reintroduce `runtime-config-refresher` as a GKE path.
7. Re-run live-readiness evidence only in a future approved execute lane with operator-owned inputs.

## Validation Results

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | PASS |
| `pnpm --filter @veyviz/shared run build` | PASS |
| `node tools/k8s/validate-vm-helper-elimination.mjs` | PASS |
| `node tools/k8s/validate-service-pack-catalog.mjs` | PASS |
| `node tools/k8s/validate-all-kustomize.mjs` | PASS, 103 kustomize entrypoints rendered |
| `node tools/k8s/validate-image-inventory.mjs` | PASS, 26 workload image entries |
| `node tools/k8s/validate-image-build-readiness.mjs` | PASS, 26 workload entries; 18 buildable now; 2 blocked; 6 external/test-only |
| `node tools/k8s/validate-image-release-policy.mjs` | PASS |
| `node tools/k8s/validate-external-image-policy.mjs` | PASS |
| `node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan` | BLOCKED as expected; local plan-mode checks passed and 12 execute-lane blockers remain |
| `node tools/gke/validate-execute-readiness-evidence.mjs --mode plan` | BLOCKED as expected; evidence pack structure passed and 12 execute lanes remain blocked |
| `git diff --check` | PASS |
| `git diff --cached --check` | PASS |
| Safety scan for real secrets/project IDs/hosts/buckets/keys/credential URIs | PASS; `node tools/security/secret-hygiene-check.mjs` passed, real host/project literals were removed from staged additions, and remaining credential URI matches are placeholder/example values |

## Remaining Blockers

- Product merge-forward does not prove live GKE readiness.
- Images are not published, signed, scanned, or digest-pinned.
- External image approvals and mirror/digest evidence remain missing.
- Real GKE project, cluster, WIF, Secret Manager, DNS, certificate, static IP, private endpoint, DB, Redis, GCS, backup, restore, and rollback evidence remain operator-owned and absent from Git by design.
- GKE bootstrap, media proof, backup/restore drill, rollback rehearsal, pilot, and production cutover were not executed.
