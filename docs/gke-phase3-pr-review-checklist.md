# Phase 3 GKE Readiness PR Review Checklist

This checklist prepares the Phase 3 non-mutating readiness PR for review.

It does not approve production cutover, cloud mutation, image push, GKE bootstrap, Workload Identity execution, Secret Manager execution, data-plane provisioning, live deployment, media proof, backup/restore, rollback, or pilot execution.

## Proposed PR

Title:

```text
[codex] Phase 3 GKE runtime execution readiness baseline
```

Base:

```text
gke/greenfield-handover-candidate-2026-04-27
```

Head:

```text
codex/phase3-gke-runtime-execution
```

Draft status:

```text
Draft
```

## Phase 3 Completed Scope

- Local no-push image build proof completed for the earlier 14-image matrix with 14 checked, 14 built, 0 failed, 0 blocked, and 0 skipped; `integration-dispatcher` is now added as the 15th buildable local application image target and still needs fresh no-push build evidence before any image publish lane.
- External-ingest image deferral recorded for `external-ingest-api` and `external-ingest-bootstrap` because this repo still has no owned source package or Dockerfile for those workloads.
- External image approval and mirroring policy added for production external images before GKE use.
- Image release and digest pinning plan added, with immutable digest pinning blocked until publish, SBOM, provenance, signing, scan, and digest evidence exist outside Git.
- Operator input contract added for future plan and execute lanes, with placeholders allowed only in plan mode.
- Artifact Registry publish command plan added as placeholder command text only.
- GKE bootstrap command plan added as placeholder command text only.
- WIF and Secret Manager command plan added as placeholder command text only.
- Data-plane command plan added for Cloud SQL, MongoDB, Redis, GCS, backup, PITR, and restore-test prerequisites, with Redis kept transient only.
- Phase 3 readiness aggregator added to combine non-mutating local checks and expected execute-lane blockers.
- Execute-readiness evidence pack added to define required operator inputs, approvals, evidence paths, rollback/safety checks, and PASS/FAIL gates for later execute lanes.
- VM-helper elimination gate added so Docker Compose helper containers cannot leak into base or production GKE manifests.
- `integration-dispatcher` ownership resolved as an optional `integrations` ServicePack worker with `replicas: 0` in base, placeholder-only secrets, MongoDB as durable authority, Redis as transient watchlist stream source, and default-deny webhook egress posture.

## Not Completed

- Real image push.
- SBOM/provenance/signing execution.
- Immutable digest capture.
- External image mirror, approval, scan, license/security review, and digest evidence.
- Real GKE bootstrap.
- Real WIF and Secret Manager execution.
- Real data-plane provisioning.
- Platform-core live deployment.
- Live media proof execution.
- Backup/restore verification.
- Rollback rehearsal.
- Pilot deployment.
- Production readiness, enterprise readiness, tenant cutover, or traffic migration.

## Required Validation Before Review

Run from the repo root of `codex/phase3-gke-runtime-execution`:

```powershell
pnpm --filter @veyviz/shared run build
node tools/k8s/validate-vm-helper-elimination.mjs
node tools/k8s/validate-service-pack-catalog.mjs
node tools/k8s/validate-all-kustomize.mjs
node tools/k8s/validate-image-inventory.mjs
node tools/k8s/validate-image-build-readiness.mjs
node tools/k8s/validate-image-release-policy.mjs
node tools/k8s/validate-external-image-policy.mjs
node tools/gke/validate-execute-readiness-evidence.mjs --mode plan
node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
git diff --check
```

Expected result:

- Local validators pass.
- `validate-phase3-readiness` returns `BLOCKED phase 3 readiness`, not `FAIL`, because execute-lane/operator-owned evidence is still missing by design.

## Reviewer Checklist

- Confirm the PR is draft and explicitly non-mutating.
- Confirm no real project IDs, registry hosts, credentials, service-account keys, service-account emails, bucket names, DNS names, database URLs, Redis URLs, Mongo URLs, webhook URLs, signing secrets, Secret Manager paths, or secret values were added.
- Confirm the PR body says generated command plans are not authorization to execute.
- Confirm `integration-dispatcher` is not in `platform-core` and is owned by the optional `integrations` ServicePack.
- Confirm base `integration-dispatcher` replicas remain `0` and webhook egress is placeholder-gated.
- Confirm `external-ingest-api` and `external-ingest-bootstrap` remain deferred until ownership/source/Dockerfile decisions exist.
- Confirm scaffold image tags are still treated as blockers for real GKE deployment.
- Confirm external production images still require approval, mirror or exception, scanning, signing policy, and digest evidence.
- Confirm Redis is documented as transient/cache/stream only and not a durable restore authority.
- Confirm the PR does not claim production readiness, enterprise readiness, live GKE deployment, media proof, backup/restore proof, rollback proof, or pilot readiness.

## Draft PR Body

````markdown
## Summary

This PR is a non-mutating Phase 3 readiness baseline for the GKE runtime execution path. It collects the planning, validation, and guardrail work needed before a future execute lane can be requested.

Completed in this baseline:

- local no-push image build proof for the earlier 14-image matrix, with `integration-dispatcher` now added as the 15th buildable image target for the next image-build execution lane
- external-ingest image deferral
- external image approval and mirroring policy
- image release and digest pinning plan
- operator input contract
- Artifact Registry command plan
- GKE bootstrap command plan
- WIF and Secret Manager command plan
- data-plane command plan
- readiness aggregator
- execute-readiness evidence pack
- VM-helper elimination gate
- optional `integrations` ServicePack ownership for `integration-dispatcher`

## Non-Mutating Boundary

This PR does not perform production cutover, cloud mutation, image push, GKE bootstrap, WIF/Secret Manager execution, data-plane provisioning, live deployment, media proof, backup/restore, rollback, or pilot execution.

Generated command-plan text is not authorization to execute. Real operator inputs, approvals, credentials, registry details, cloud resources, image digests, and live evidence must remain outside Git until a separate approved execute lane.

## Current Readiness Result

The expected Phase 3 readiness result is `BLOCKED phase 3 readiness`, not production-ready. Local plan-mode gates pass, but execute-lane evidence is still missing for image publication, signing, digest capture, external image approval, GKE bootstrap, WIF/Secret Manager, data-plane provisioning, live deployment, media proof, backup/restore, rollback, and pilot.

## Validation

Run:

```powershell
pnpm --filter @veyviz/shared run build
node tools/k8s/validate-vm-helper-elimination.mjs
node tools/k8s/validate-service-pack-catalog.mjs
node tools/k8s/validate-all-kustomize.mjs
node tools/k8s/validate-image-inventory.mjs
node tools/k8s/validate-image-build-readiness.mjs
node tools/k8s/validate-image-release-policy.mjs
node tools/k8s/validate-external-image-policy.mjs
node tools/gke/validate-execute-readiness-evidence.mjs --mode plan
node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
git diff --check
```

Expected:

- all local validators pass
- Phase 3 readiness remains blocked only by expected execute-lane/operator-owned evidence gaps

## Merge Boundary

Merge only after reviewers agree this is a non-mutating readiness baseline. Do not use this PR as approval to deploy, push images, provision cloud resources, change DNS, or claim production readiness.
````
