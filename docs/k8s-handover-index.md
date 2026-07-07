# Veyviz GKE Greenfield Handover Index

This is a Veyviz GKE Greenfield Enterprise Handover Candidate. It is not a production cutover package until live GKE deployment, real cloud wiring, data plane validation, media proof execution, backup/restore verification, and rollback rehearsal pass.

## Status

- Date: 2026-04-27
- Branch: `codex/day2-gke-handover`
- Base checkpoint: `gke/greenfield-handover-day1-validated-2026-04-27`
- Scope: Day 1 validated Kubernetes handover plus Day 2 deployability evidence, readiness gates, and proof plans.
- Production status: not deployed.
- Cutover status: blocked until every readiness gate in `docs/k8s-gke-readiness-gate.md` has passing evidence.

## What Is Ready

- Kustomize topology renders across the current repo entrypoints.
- Service-pack catalog and tenant rendered outputs have static validation coverage.
- Runtime Config Controller now has an image-readiness Dockerfile and local smoke overlay path.
- Integration dispatcher now has an optional `integrations` ServicePack owner with default-deny webhook egress placeholders.
- Platform-core image readiness is documented with scaffold image blockers separated from the real external Keycloak image.
- Greenfield data-plane wiring is documented for Cloud SQL, managed MongoDB, managed Redis, GCS, Secret Manager, and private network access.
- Security evidence, backup/restore proof, and rollback proof plans exist with explicit evidence paths.
- Media proof harnesses exist for synthetic RTSP, MediaMTX, TURN/signaling, and live-transcoder static checks.

## What Is Not Ready

- Most application workload manifests still use `:phase-1-scaffold` images.
- No production application images were built, pushed, signed, or pinned by digest for this handover.
- GKE cluster bootstrap, WIF, Secret Manager, DNS, certificates, managed databases, object buckets, and private endpoints have not been live-provisioned from this branch.
- Media proof has not been executed against a real GKE namespace with live camera/data-plane connectivity.
- Backup and restore are documented as proof plans only; no restore drill evidence is attached.
- Rollback is documented as a proof plan only; no rehearsal evidence is attached.
- Watchlist greenfield acceptance remains blocked until MongoDB authority is proven in service code and Redis-only authority is not required for durable watchlist state.

## Architecture Decisions

- `docs/adr/ADR-001-tenant-deployment-profile.md`
- `docs/adr/ADR-002-capability-pack-deployment-model.md`
- `docs/adr/ADR-003-runtime-config-controller-replacement.md`
- `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md`
- `docs/adr/ADR-005-connectivity-and-ingress-model.md`
- `docs/adr/ADR-006-redis-stability-and-eventing-strategy.md`
- `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
- `docs/adr/ADR-008-migration-and-rollback-strategy.md`

## Control Documents

- `docs/k8s-migration-supervisor-pack.md`: master migration control pack.
- `docs/k8s-migration-runbook.md`: migration execution runbook.
- `docs/k8s-manifest-inventory.md`: manifest inventory.
- `docs/k8s-repo-layout-proposal.md`: repo layout proposal.
- `docs/k8s-gitops-and-env-profiles.md`: GitOps and environment profile model.
- `deploy/k8s/README.md`: Kubernetes tree entrypoint.
- `deploy/k8s/argocd/README.md`: Argo CD entrypoint.
- `deploy/k8s/overlays/README.md`: overlay model.

## Tenant And Service-Pack Contract

- `docs/k8s-tenant-deployment-profile.md`
- `docs/k8s-runtime-config-controller.md`
- `docs/k8s-runtime-config-controller-image-readiness.md`
- `deploy/k8s/base/*/service-pack.yaml`
- `deploy/k8s/base/*/README.md`
- `rendered/k8s/stage/shared/demo/service-pack-decisions.json`
- `rendered/k8s/stage/shared/demo/capability-decisions.json`
- `rendered/k8s/stage/shared/demo/menu-projection.compat.json`
- `rendered/k8s/prod/premium-cell/acme/service-pack-decisions.json`
- `rendered/k8s/prod/premium-cell/acme/capability-decisions.json`
- `rendered/k8s/prod/premium-cell/acme/menu-projection.compat.json`

## Platform Core And Image Readiness

- `docs/k8s-image-build-inventory.md`
- `docs/gke-vm-helper-container-elimination.md`
- `docs/k8s-platform-core-image-readiness.md`
- `services/runtime-config-controller/Dockerfile`
- `deploy/k8s/base/platform-core/README.md`
- `deploy/k8s/base/platform-core/service-pack.yaml`
- `deploy/k8s/base/runtime-config-controller/kustomization.yaml`
- `deploy/k8s/overlays/platform-core/local-smoke/README.md`
- `deploy/k8s/overlays/runtime-config-controller/local-smoke/README.md`

## GKE Bootstrap And Readiness

- `docs/k8s-greenfield-gke-bootstrap-runbook.md`
- `docs/k8s-gke-readiness-gate.md`
- `deploy/k8s/base/foundation/README.md`
- `deploy/k8s/base/connectivity/README.md`
- `deploy/k8s/base/ingress/README.md`
- `deploy/k8s/base/security/README.md`
- `tools/k8s/validate-all-kustomize.mjs`
- `tools/k8s/validate-service-pack-catalog.mjs`
- `tools/k8s/validate-image-inventory.mjs`
- `tools/k8s/validate-vm-helper-elimination.mjs`
- `tools/k8s/validate-local-cluster-bootstrap-smoke.mjs`

## Data Plane

- `docs/k8s-greenfield-data-plane-wiring.md`
- `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md`
- `docs/adr/ADR-006-redis-stability-and-eventing-strategy.md`
- `deploy/k8s/base/backup/README.md`
- `docs/operations/backup-restore-runbook.md`

## Media Proof

- `docs/k8s-media-proof-runbook.md`
- `deploy/k8s/base/live-video/README.md`
- `deploy/k8s/overlays/media-proof/synthetic-rtsp/README.md`
- `tools/k8s/validate-media-proof-synthetic-rtsp.mjs`
- `tools/k8s/media-proof/check-mediamtx-readiness.mjs`
- `tools/k8s/media-proof/check-turn-signaling.mjs`
- `tools/k8s/media-proof/check-live-transcoder.mjs`

## Security Evidence

- `docs/k8s-security-platform.md`
- `docs/k8s-security-evidence-pack.md`
- `docs/security/application-technology-surface.md`
- `docs/security/cryptographic-key-management.md`
- `docs/security/dependency-remediation-policy.md`
- `docs/security/encoding-and-sanitization-model.md`
- `docs/security/federated-session-model.md`
- `docs/security/file-upload-policy.md`
- `docs/security/logging-inventory.md`
- `docs/security/outbound-target-policy.md`
- `docs/security/validation-and-business-rules.md`
- `docs/security/asvs/v5.0.0-L2/matrix.md`

## Backup, Restore, And Rollback

- `docs/k8s-backup-restore-proof-plan.md`
- `docs/k8s-rollback-proof-plan.md`
- `docs/adr/ADR-008-migration-and-rollback-strategy.md`
- `docs/operations/backup-restore-runbook.md`
- `deploy/k8s/base/backup/README.md`

## Rendered Outputs

- `rendered/k8s/kustomization.yaml`
- `rendered/k8s/dev/kustomization.yaml`
- `rendered/k8s/stage/kustomization.yaml`
- `rendered/k8s/prod/kustomization.yaml`
- `rendered/k8s/stage/shared/demo/kustomization.yaml`
- `rendered/k8s/prod/premium-cell/acme/kustomization.yaml`

## Required Evidence Before Cutover

Store evidence under `artifacts/gke-readiness/<YYYY-MM-DD>/` unless a reviewed task record names another folder.

| Evidence                           | Required command or source                                  | Status                             |
| ---------------------------------- | ----------------------------------------------------------- | ---------------------------------- |
| Kustomize render log               | `node tools/k8s/validate-all-kustomize.mjs`                 | Static local pass only             |
| Service-pack catalog log           | `node tools/k8s/validate-service-pack-catalog.mjs`          | Static local pass only             |
| Image inventory log                | `node tools/k8s/validate-image-inventory.mjs`               | Static pass with scaffold blockers |
| Local bootstrap smoke log          | `node tools/k8s/validate-local-cluster-bootstrap-smoke.mjs` | Static local pass only             |
| Media proof logs                   | media proof tools and live namespace runbook                | Static local pass only             |
| Runtime Config Controller test log | `pnpm --filter @veyviz/runtime-config-controller run test`  | Local unit pass only               |
| WIF and Secret Manager inputs      | operator-owned cloud evidence                               | Missing                            |
| Data-plane endpoints               | operator-owned cloud evidence                               | Missing                            |
| Backup/restore drill               | restore proof output                                        | Missing                            |
| Rollback rehearsal                 | rollback proof output                                       | Missing                            |

## Known Blockers

1. Replace or approve every real application scaffold image listed in `docs/k8s-image-build-inventory.md`.
2. Build and publish immutable images for GKE workloads, then pin overlays to approved tags or digests.
3. Provide real GKE project, cluster, WIF, Secret Manager, DNS, certificate, static IP, private endpoint, DB, Redis, and GCS inputs outside Git.
4. Run the readiness gate and attach evidence for every `FAIL` row in `docs/k8s-gke-readiness-gate.md`.
5. Execute media proof in a real namespace with approved synthetic and, later, real edge media paths.
6. Execute backup/restore drill and rollback rehearsal before any production cutover claim.
7. Resolve watchlist durable authority so greenfield watchlist does not depend on Redis as business-data source.

## Day 2 Validation Snapshot

Local validation after merging Day 2 lanes:

- `git diff --check`: pass
- `node tools/k8s/validate-all-kustomize.mjs`: pass, 101 entrypoints rendered
- `node tools/k8s/validate-service-pack-catalog.mjs`: pass
- `node tools/k8s/validate-image-inventory.mjs`: pass, 26 workload image entries
- `node tools/k8s/validate-vm-helper-elimination.mjs`: pass after `integration-dispatcher` ownership moved to the optional `integrations` ServicePack
- `node tools/k8s/validate-local-cluster-bootstrap-smoke.mjs`: pass
- `node tools/k8s/validate-media-proof-synthetic-rtsp.mjs`: pass
- `node tools/k8s/media-proof/check-mediamtx-readiness.mjs`: pass
- `node tools/k8s/media-proof/check-turn-signaling.mjs --json`: pass, `ok: true`, 5 checked, 8 skipped, 0 blocked, 13 total
- `node tools/k8s/media-proof/check-live-transcoder.mjs`: pass
- `pnpm --filter @veyviz/runtime-config-controller run test`: pass, 24 tests

These are local/static checks unless explicitly stated otherwise. They do not prove live GKE deployment, real cloud wiring, production media, backup restore, or rollback.
