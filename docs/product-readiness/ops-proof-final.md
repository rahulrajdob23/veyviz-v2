# Ops Proof Final

Date: 2026-07-04
Agent: Agent 11 Ops Proof
Branch: `codex/fpc-ops-proof`
Approved environment: `vevyiz-tenants`
Namespace reviewed: `vevyiz-tenants`
Result: `NO_GO`

## Scope

This packet covers operations proof gates for rollback, DB ownership/restore,
observability, ledger replay/backfill, native LPR operations readiness,
forensics live processor proof, and final blocker clarity.

No deploy, Terraform apply, Helm upgrade/install, restore, direct DB mutation,
provider send, Secret Manager payload read, or Kubernetes mutation was
performed. All GCP metadata commands used explicit `--project=vevyiz-tenants`.
The forbidden project `surveillance-demo-490508` was not used.

## Production Booleans

| Gate | Value | Why |
| --- | --- | --- |
| `observabilityProven` | `false` | Source and cluster monitoring posture are partially proven, but live metrics-token and scrape proof for `vevyiz-tenants` were not collected. |
| `dbOwnershipAndRestoreProven` | `false` | Source ownership inventory exists and Cloud SQL backups/PITR are on, but full restore, Mongo backup, DB migration apply, and deletion-protection alignment remain blocked. |
| `rollbackProven` | `false` | Helm history and Terraform validation are partial proof only; no approved Helm rollback or Terraform rollback apply was run. |
| `ledgerDurableTransportProven` | `false` | Source and in-memory replay proofs pass, but live `vevyiz-tenants` replay/backfill was not approved or run. |
| `nativeLprOpsProven` | `false` | Native LPR source proof passes, but live deployment, backfill dry-run, parity, tenant isolation, and rollback rehearsal remain blocked. |
| `forensicsLiveProcessorProven` | `false` | Mock canary and secret metadata exist, but Helm keeps processor disabled with placeholder URL and no live callback proof exists. |

## Evidence Summary

Source and read-only evidence reviewed:

- Existing live ops proof:
  `artifacts/ops-proof/live-ops-proof.json` and
  `artifacts/ops-proof/live-ops-proof.BLOCKED.json`.
- Wave 1 proof artifacts from final integration:
  `artifacts/ops-proof/observability-proof.json`,
  `artifacts/ops-proof/observability.BLOCKED.json`,
  `artifacts/ops-proof/db-ownership-proof.json`,
  `artifacts/ops-proof/db-ownership.BLOCKED.json`,
  `artifacts/ops-proof/ledger-runtime-source-proof.json`, and
  `artifacts/product-proof/native-lpr-cutover-source-proof.json`.
- Final integration decision:
  `artifacts/product-readiness/final-production-closure-go-no-go.json`.

Fresh non-mutating checks run in this lane:

- Backup/restore packet validators passed.
- DB ownership source readiness validator passed.
- LPR and alerts in-memory dispatch replay proofs passed.
- Native LPR source proof passed.
- Forensics processor mock canary passed.
- Phase 11H-T rollback evidence validator passed, but it is `veyviz-qa`
  evidence and is not accepted as `vevyiz-tenants` production rollback proof.
- Phase 11H-N legacy validator failed because it still expects
  `outboxImplemented: false`; current merged source now has the Operations
  Ledger outbox implemented. This is recorded as stale legacy validator
  evidence, not as production live proof.

Read-only `vevyiz-tenants` metadata refreshed:

- Project `vevyiz-tenants` is active.
- GKE cluster `vevyiz-tenants-gke-asia-south1` is running with workload logs,
  workload monitoring, and managed Prometheus enabled.
- Cloud SQL instance `vevyiz-vevyiz-tenants-keycloak-pg` is runnable with
  automated backups enabled, PITR enabled, seven retained backups, and recent
  successful automated backups.
- Cloud SQL deletion protection is live `false`, while tenant Terraform intent
  is `true`.
- Artifact Registry repository `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz`
  exists.
- Secret Manager metadata shows enabled versions for forensics processor token
  and provider credentials; no secret payloads were read.
- Tenant GCS buckets exist. Object restore/readback and signed URL expiry
  negative proof were not run.

## Exact Blockers

The final blocker artifact is
`artifacts/ops-proof/ops-proof.BLOCKED.json`. The highest-impact blockers are:

- No production Mongo backup schedule/native backup proof.
- No disposable restore target and no restore drill approval.
- Cloud SQL deletion protection drift: live `false`, Terraform intent `true`.
- No approved Helm rollback execution or re-forward proof.
- No approved Terraform rollback apply proof.
- No audit tamper drill or live hash-chain verifier.
- No signed URL expiry negative live probe with redacted query strings.
- Tenant isolation release gates fail in source and boundary audit.
- No live Velero posture or approved replacement cluster-object backup proof.
- No GCS object restore/readback drill.
- Observability live metrics token/scrape proof is blocked.
- Ledger live replay/backfill proof is blocked.
- Native LPR live backfill, parity, rollback, and tenant-isolation proof are blocked.
- Forensics live processor remains disabled with placeholder URL and no callback canary.

## Tenant Isolation Gate Results

Passed:

- `node tools/security/check-tenant-isolation-worklist.mjs`
- `node tools/security/audit-live-tenant-isolation.mjs --self-test`
- `node tools/security/plan-tenant-isolation-cleanup.mjs --self-test`

Failed:

- `node tools/security/check-tenant-isolation-source.mjs`
- `node tools/security/audit-tenant-isolation-boundary.mjs`

Current failures:

- `deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml`:
  bootstrap runtime-config MQTT ACL skeleton must not start with broad tenant
  wildcards.
- `services/alerts/src/app.service.ts`: alerts AI-rule topology fallback must
  require returned cameras to carry the request tenant id.
- `services/analytics/src/services/analytics.service.ts`: analytics registry
  hydration must reject missing or mismatched topology tenant id.
- `services/analytics/src/services/analytics-queries.service.ts`: analytics LPR
  visit read-after-write reloads must be tenant-qualified.
- `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`:
  `pukalakkatt-builders` must have `operationsLedger=false` and
  `forensics=false`.

## No Forbidden Mutation Confirmation

Confirmed not run by this lane:

- Terraform apply
- Helm upgrade/install
- Helm rollback
- Kubernetes apply/edit/patch/delete/rollout/scale
- direct DB mutation
- restore command
- DB migration apply
- provider live send/canary
- Secret Manager payload access
- local Docker build or push
- forbidden project access

## Decision

Ops proof is not production-closed. The correct final state for this lane is
`NO_GO` until the blockers above are resolved with approved live evidence in
`vevyiz-tenants`.
