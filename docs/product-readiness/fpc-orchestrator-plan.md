# FPC Real Production Cutover Orchestrator Plan

Date: 2026-07-04
Base branch: `codex/prd-final-production-closure`
Cutover branch: `codex/fpc-real-production-cutover`
Approved environment: `vevyiz-tenants`
Forbidden environment: `surveillance-demo-490508`

## Intent

This plan supersedes the prior audit/proof-only closure. The target is a real production cutover attempt: implement, migrate, deploy through controlled paths, prove, or return exact `NO_GO` blockers.

Final states are limited to `GO` and `NO_GO`. Compatibility-mode production, scoped pilot, MVP, UAT-only, source-ready-only, and deferred states are not accepted.

## Non-Negotiable GO Schema

Final `GO` requires every required boolean to be true:

- `durableNotificationDeliveryProven`
- `durableReportDeliveryProven`
- `nativeLprAuthoritative`
- `ledgerDurableTransportProven`
- `analyticsReducedToAnalyticsOwnership`
- `apiGatewayContractsProven`
- `observabilityProven`
- `dbOwnershipAndRestoreProven`
- `multiTenantUatPassed`
- `providerCanariesPassed`
- `cloudBuildTerraformHelmDeployed`
- `rollbackProven`
- `forensicsLiveProcessorProven`

If any required value is false, final decision is `NO_GO`.

## Controlled Paths

Allowed now:

- DB migrations/indexes with migration, rollback, and proof.
- Native LPR routing/cutover behind explicit flag and rollback.
- Service ownership migration with parity/backfill/rollback proof.
- Cloud Build image build/push.
- Terraform apply only after a clean reviewed plan or an explicit operator approval for non-clean drift.
- Helm upgrade/install only with digest-pinned images.
- Provider live canaries through approved Secret Manager references without printing secrets.
- Production seed only when the explicit approval environment variables exist.

Still forbidden:

- `kubectl apply/edit/patch/delete`
- local Docker build/push
- manual GCP Console edits
- manual Secret Manager edits
- secret value printing
- direct DB mutation outside approved migration path
- fake evidence or fake GO

## Agent Matrix

The machine-readable matrix lives at `artifacts/product-readiness/fpc-agent-matrix.json`.

Wave 1:

1. Orchestrator: plan, matrix, final schema, merge rules.
2. Delivery Runtime: durable shared delivery for alerts and reports.
3. Ledger Runtime: durable business-event transport and replay.
4. Native LPR Cutover: native LPR authority, parity, rollback.
5. API Contracts: critical command contracts and catalog checks.
6. Observability: metrics, tenant-safe logs, correlation, runbooks.
7. DB Ownership: migrations, secret replacement resolution, restore/rollback proof.

Wave 2:

8. Live UAT: production chain proof or blocked seed artifact.
9. Provider Canaries: SMTP, Twilio, webhook, GCS, Redis, forensics live proof.
10. Deployment: Cloud Build, Terraform, Helm, convergence, rollback command.
11. Ops Proof: backup, restore, rollback, audit tamper, signed URL expiry, tenant isolation.

Wave 3:

12. Final Integration: merge all branches and issue final `GO`/`NO_GO`.

## Merge Order

1. `codex/fpc-orchestrator`
2. `codex/fpc-delivery-runtime`
3. `codex/fpc-ledger-runtime`
4. `codex/fpc-native-lpr-cutover`
5. `codex/fpc-api-contracts`
6. `codex/fpc-observability`
7. `codex/fpc-db-ownership`
8. `codex/fpc-live-uat`
9. `codex/fpc-provider-canaries`
10. `codex/fpc-deploy`
11. `codex/fpc-ops-proof`

## Conflict Rules

- Source code wins over stale proof docs only when tests and artifacts are updated together.
- No branch may delete proof/blocker artifacts owned by another branch.
- Shared contract changes must be merged before Gateway/service tests are rerun.
- Delivery model/index changes must be reconciled with DB ownership migration inventory.
- Native LPR cutover values must be reconciled with deploy and UAT branches before any Helm rollout.
- Any conflict involving production Helm values, Terraform tfvars, or Secret Manager references requires a re-run of Helm template and Terraform plan.
- No conflict may be resolved by weakening final GO requirements.

## Acceptance

Each agent must report:

- commit SHA
- files changed
- tests run
- runtime mutation status
- deployment/proof status
- blockers

No agent may mark a source-only result as production-ready.

