# Final Production Closure Master Plan

## Goal

Close Veyviz for real production use on the approved `vevyiz-tenants` environment. The final result is only `GO` or `NO_GO`; compatibility-mode production, scoped-pilot production, MVP production, and fake green evidence are rejected.

## Approved Environment

- GCP project: `vevyiz-tenants`
- Terraform backend: `deploy/terraform/envs/prod/backend-vevyiz-tenants.hcl`
- Production tfvars: `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json`
- Artifact Registry: `asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz`
- GKE cluster: `vevyiz-tenants-gke-asia-south1`
- Namespace: `vevyiz-tenants`
- App host: `app.veyviz.com`
- Ingest host: `ingest.veyviz.com`

The `surveillance-demo-490508` project is not an approved target for this closure.

## Non-Negotiable GO Gates

`GO_WITH_ANALYTICS_COMPATIBILITY` and `GO_WITH_SCOPED_PILOT_CAP` are forbidden final states.

GO requires all of the following to be true and proven by source tests plus deployed/runtime evidence:

- Native LPR is authoritative for recognition ingest, visit sessions, vehicle policies, visit decisions, authority flags, visitor logs, LPR alerts, and LPR report/export facts.
- Analytics no longer owns production LPR runtime authority or Operations Ledger ingestion authority.
- Operations Ledger receives events through a durable replayable transport with checkpointing, idempotency, tenant isolation, and dead-letter handling.
- Notification and report delivery use durable jobs/attempts/status/retry/provider IDs, and report generation is queued through artifact plus delivery state.
- API Gateway critical internal command contracts are typed/versioned/schema-validated and covered by contract tests.
- Observability is production-ready: correlation IDs, tenant-safe structured logs, protected metrics, and runbooks.
- DB ownership, migrations/indexes, least-privilege access, restore, rollback, and audit proof are complete.
- Full multi-tenant live UAT passes with no cross-tenant leakage.
- Provider canaries pass, except live Forensics may remain disabled only if the product claim excludes live Forensics and UI/API copy clearly marks it unavailable.
- Cloud Build, Terraform, and Helm deployment complete through approved paths with immutable digests.
- Backup/restore/rollback/audit/signed URL negative proof passes.

If any required boolean in the final schema is false, final decision is `NO_GO`.

## Runtime Mutation Rules

Allowed mutating paths are only:

- Cloud Build for image build/push.
- Terraform for infrastructure, after clean reviewed plan.
- Helm for runtime release, after digest pin validation.

Forbidden paths include direct `kubectl apply/edit/patch/delete`, local Docker build/push, manual GCP Console edits, manual Secret Manager edits, direct DB mutation scripts, live data mutation outside the approved application/Terraform/Helm flow, fake digests, fake provider proof, fake Terraform proof, and fake Helm evidence.

Read-only checks may use `kubectl get/describe/logs/rollout status/events`, `gcloud describe/list/log`, `terraform plan`, `helm lint/template/status/history`, and HTTP checks.

## Agent Waves

### Wave 1: Source Hardening

1. Agent 1 Orchestrator: this plan and the agent matrix.
2. Agent 2 Delivery Outbox: durable notification/report delivery.
3. Agent 3 Ledger Transport: replayable durable event transport for Operations Ledger.
4. Agent 4 Native LPR Authority: native LPR authoritative path behind `LPR_SERVICE_AUTHORITY_ENABLED=true`.
5. Agent 5 API Gateway Contracts: shared command constants, schemas, and contract tests.
6. Agent 6 Observability + DB Ownership: metrics/logging hardening plus ownership/migration/restore inventories.

### Wave 2: Proof And Build

7. Agent 7 Full UAT Proof: multi-tenant product proof and seed gate.
8. Agent 8 Provider Canaries: dry-run and live provider proof where approved.
9. Agent 9 Ops Proof: backup/restore/rollback/audit/signed URL proof.
10. Agent 10 Cloud Build Digests: Cloud Build image digests and provenance evidence.

### Wave 3: Deployment

11. Agent 11 Terraform/Helm Deploy: Terraform plan/apply gate and Helm digest release.

### Wave 4: Final Integration

12. Agent 12 Final Integration: merge closure branches, validate evidence, and emit final GO/NO_GO.

## Merge Order

1. `codex/fpc-orchestrator`
2. `codex/fpc-api-gateway-contracts`
3. `codex/fpc-delivery-outbox`
4. `codex/fpc-ledger-transport`
5. `codex/fpc-native-lpr-authority`
6. `codex/fpc-observability-db`
7. `codex/fpc-full-uat-proof`
8. `codex/fpc-provider-canaries`
9. `codex/fpc-ops-proof`
10. `codex/fpc-cloudbuild-digests`
11. `codex/fpc-terraform-helm-deploy`
12. Finalize on `codex/fpc-final-integration`, then fast-forward or merge to `codex/prd-final-production-closure`.

Contract work merges before service slices so later branches can rebase onto shared command/type surfaces. Deployment branches merge only after source/proof gates are present.

## Conflict Prevention

- Agent 1 owns only final closure planning docs and the matrix artifact.
- Agent 2 owns delivery contracts, alert/report delivery code, delivery tests, and notification/report proof artifacts.
- Agent 3 owns Operations Ledger event transport source, replay/dead-letter tests, and ledger proof artifacts.
- Agent 4 owns native LPR authority routing/backfill/parity source and proof artifacts.
- Agent 5 owns shared API command contracts, gateway dispatch changes, service contract tests, and command proof artifacts.
- Agent 6 owns observability instrumentation, DB ownership docs, migration/index inventories, and ops proof artifacts.
- Agents 7-11 must not modify Wave 1 source files unless the owning branch has already merged or the change is only a proof harness adjustment.
- Agent 12 owns integration conflict resolution and final GO/NO_GO artifacts.

## Production Status Semantics

- `COMPLETE_SOURCE_READY`: source and focused tests pass, but deployed/runtime proof is not complete.
- `BLOCKED_FOR_PRODUCTION`: source may be ready, but live proof, approvals, provider evidence, seed approval, deploy evidence, or restore evidence is missing.
- `REJECTED`: branch accepts compatibility-mode production, scoped-pilot production, fake evidence, or forbidden mutation.
- `PRODUCTION_PROVEN`: source, deployment, and runtime evidence satisfy the agent's production acceptance criteria.

An agent may not mark `PRODUCTION_PROVEN` from source-only work.

## Final Schema

The final artifact must use this boolean gate set:

```json
{
  "finalDecision": "GO",
  "compatibilityModeAccepted": false,
  "scopedPilotAccepted": false,
  "nativeLprAuthoritative": true,
  "ledgerDurableTransportProven": true,
  "analyticsReducedToAnalyticsOwnership": true,
  "durableNotificationDeliveryProven": true,
  "durableReportDeliveryProven": true,
  "apiGatewayContractsProven": true,
  "observabilityProven": true,
  "dbOwnershipAndRestoreProven": true,
  "multiTenantUatPassed": true,
  "providerCanariesPassed": true,
  "cloudBuildTerraformHelmDeployed": true,
  "rollbackProven": true,
  "blockers": []
}
```

If any required boolean is false, `finalDecision` must be `NO_GO`, and `blockers` must list exact missing input, owner, resume command, and reason production cannot go live.

## Current Orchestrator Decision

This branch performs no runtime mutation and does not deploy. It only defines closure ownership, gates, and final evidence semantics.
