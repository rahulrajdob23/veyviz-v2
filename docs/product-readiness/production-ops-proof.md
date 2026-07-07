# Production Ops Proof

Date: 2026-07-04
Agent: Agent 9
Branch: `codex/fpc-ops-proof`
Environment checked: `vevyiz-tenants`
Namespace: `vevyiz-tenants`
Helm release: `vevyiz-tenants`

## Mini Plan

Goal: produce a truthful production operations proof packet for backup, restore, rollback, audit, signed URL expiry, tenant isolation, Cloud SQL deletion protection, and Velero posture without deploying or mutating production.

Files owned:

- `docs/product-readiness/production-ops-proof.md`
- `artifacts/ops-proof/live-ops-proof.json`
- `artifacts/ops-proof/live-ops-proof.BLOCKED.json`

Risks:

- Accidentally mutating production while collecting proof.
- Printing secrets, signed URL query strings, or tenant payload data.
- Overstating restore, rollback, audit tamper, or expiry drills that were not approved.

Tests:

- Parse both JSON artifacts.
- Grep this document for required proof sections.
- Run `git diff --check`.

Deployment impact: none. No deploy, Helm upgrade, Terraform apply, restore, direct DB mutation, or kubectl mutation was run.

Rollback impact: none for this branch. Runtime rollback remains an operational procedure and was not executed.

## Executive Result

Overall status: **blocked**.

The read-only checks prove some operational posture:

- Cloud SQL PostgreSQL automated backups exist and PITR is enabled.
- Helm release history has rollback metadata through deployed revision `149`.
- Terraform production validation passes.
- Policy audit retention/runtime config and hash-chain source fields exist.
- Signed URL TTL contracts exist in source and Helm runtime expectations.
- The tenant isolation worklist and self-tests pass.
- Tenant GCS buckets exist; the alerts bucket sample has versioning, soft delete, public access prevention, uniform bucket-level access, and lifecycle transition posture.

The proof does **not** close production ops readiness because restore, rollback, tamper, signed URL expiry, Mongo backup, tenant isolation, Cloud SQL deletion protection alignment, and Velero/replacement proof items remain blocked.

Machine-readable artifacts:

- `artifacts/ops-proof/live-ops-proof.json`
- `artifacts/ops-proof/live-ops-proof.BLOCKED.json`

Prior branch material reviewed:

- `codex/prd-proof-ops-backup-restore:artifacts/ops-proof/ops-proof-evidence.json`

## Read-Only Guardrails

No production mutation was performed.

Confirmed not run:

- restore mutation
- Terraform apply
- Helm rollback
- Helm upgrade
- kubectl patch/apply/delete/rollout/scale
- direct DB mutation
- Secret Manager value read
- signed URL query string logging

Read-only commands used included `gcloud ... list/describe`, `kubectl get`, `helm history`, `terraform version`, `node tools/deploy/validate-terraform-prod.mjs`, `rg`, and local tenant-isolation gates.

## Mongo Backup Evidence

Status: **blocked**.

Evidence found:

- `mongodb` StatefulSet exists in `vevyiz-tenants`.
- Ready replicas: `1/1`.
- Image: `mongo:7`.
- PVC retention policy: `Retain` when deleted and when scaled.
- PVC `data-mongodb-0` is `Bound`, `50Gi`, storage class `standard-rwo`.

Evidence not found:

- No CronJobs were listed.
- Observed Jobs were `mongodb-init` and `operations-ledger-seed`, which are not backup jobs.
- No Velero or native backup schedule was available as replacement proof.

Commands:

- `kubectl -n vevyiz-tenants get sts mongodb -o json`
- `kubectl -n vevyiz-tenants get pvc data-mongodb-0 -o json`
- `kubectl -n vevyiz-tenants get cronjob,job -o json`

Required to close:

- Provide the production Mongo backup mechanism, backup ID or schedule, retention, and non-secret evidence location.
- Run an approved restore or readback drill against a disposable target.

## Cloud SQL/Postgres Backup Evidence

Status: **partial**.

Backup evidence: **passed**.
Restore evidence: **blocked**.
Deletion protection check: **failed**.

Live instance observed:

- Instance: `vevyiz-vevyiz-tenants-keycloak-pg`
- Project: `vevyiz-tenants`
- Region: `asia-south1`
- Version: `POSTGRES_16`
- State: `RUNNABLE`
- Automated backups: enabled
- PITR: enabled
- Retained backups: `7`
- Transaction log retention: `7` days
- Backup start time: `19:00`

Successful automated backups observed:

- `1783105200000`, window `2026-07-03T19:00:00Z`, successful
- `1783018800000`, window `2026-07-02T19:00:00Z`, successful
- `1782932400000`, window `2026-07-01T19:00:00Z`, successful
- `1782846000000`, window `2026-06-30T19:00:00Z`, successful
- `1782759600000`, window `2026-06-29T19:00:00Z`, successful
- `1782673200000`, window `2026-06-28T19:00:00Z`, successful
- `1782586800000`, window `2026-06-27T19:00:00Z`, successful

Deletion protection:

- Live `settings.deletionProtectionEnabled`: `false`
- Terraform intent in `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json`: `cloud_sql_deletion_protection: true`

Commands:

- `gcloud sql instances list --project vevyiz-tenants --format=json(...)`
- `gcloud sql backups list --project vevyiz-tenants --instance vevyiz-vevyiz-tenants-keycloak-pg --limit=10 --format=json(...)`
- `gcloud sql instances describe vevyiz-vevyiz-tenants-keycloak-pg --project vevyiz-tenants --format=json(name,settings.deletionProtectionEnabled,deletionProtectionEnabled)`
- `rg -n "deletionProtection|deletion_protection|cloudSqlDeletionProtection|deletion_protection_enabled|cloud_sql_deletion" deploy/config deploy/terraform`

Required to close:

- Approve and run a restore to a disposable Cloud SQL target.
- Align live deletion protection with Terraform intent through an approved plan/apply, or document an approved exception.

## Restore Target

Status: **blocked**.

No disposable restore target was provided. No restore command was run.

Required target inputs:

- disposable namespace or project
- Cloud SQL restore target instance
- Mongo restore target or dump target
- approved GCS restore prefix
- source backup IDs
- validation checklist
- explicit approver and allowed mutation boundary

Reference runbooks:

- `docs/k8s-backup-restore-proof-plan.md`
- `docs/operations/backup-restore-runbook.md`

## Restore Drill

Status: **blocked**.

No restore drill was executed because explicit approval and disposable targets were missing.

Blocked drills:

- Cloud SQL restore to clone
- Mongo restore/readback
- GCS object generation restore/readback
- Redis recreation/failover drill
- Secret Manager version rollback drill
- Velero object restore drill

## Helm Rollback Proof

Status: **partial**.

Rollback history proof: **passed**.
Rollback execution proof: **blocked**.

Read-only Helm history showed deployed revision `149` and prior revisions `140` through `148`.

Command:

- `helm history vevyiz-tenants -n vevyiz-tenants --max 10`

Required to close:

- Approve a target revision and rollback/re-forward window.
- Run `helm rollback vevyiz-tenants <revision> -n vevyiz-tenants --wait`.
- Verify health after rollback and after re-forward.

## Terraform Rollback Notes/Proof

Status: **partial**.

Validation proof: **passed**.
Rollback apply proof: **blocked**.

Evidence:

- `terraform version -json` reported Terraform `1.15.2` on `windows_amd64`.
- `node tools/deploy/validate-terraform-prod.mjs` passed Terraform init and validate.

Rollback model:

- Terraform owns cloud infrastructure rollback through reviewed plan/apply.
- Helm owns runtime release rollback.
- Terraform apply was not approved or run.

Commands:

- `terraform version -json`
- `node tools/deploy/validate-terraform-prod.mjs`

## Audit/Tamper Drill

Status: **partial**.

Retention/runtime config proof: **passed**.
Hash-chain source proof: **passed**.
Live tamper drill: **blocked**.

Live runtime evidence:

- ConfigMap: `policy-audit-service-config`
- `POLICY_AUDIT_RETENTION_DAYS=365`
- `POLICY_AUDIT_TRAFFIC_SWITCHED=true`
- DB name: `veyviz_policy_audit`
- DB user: `veyviz_policy_audit_app`
- Deployment `policy-audit-service` ready replicas: `1/1`
- Container image pinned by digest.
- `readOnlyRootFilesystem=true`
- `allowPrivilegeEscalation=false`

Source evidence:

- `services/policy-audit/src/policy-audit-runtime.service.ts`
- `services/policy-audit/src/health/policy-audit-health.controller.ts`
- hash-chain fields include `prev_hash`, `entry_hash`, and `expires_at`

Commands:

- `kubectl -n vevyiz-tenants get cm policy-audit-service-config -o json`
- `kubectl -n vevyiz-tenants get deploy policy-audit-service -o json`
- `rg -n "previousHash|hashChain|tamper|retention|POLICY_AUDIT_RETENTION_DAYS|prev_hash|entry_hash|expires_at" services/policy-audit deploy/helm/veyviz-hub`

Required to close:

- Run an approved read-only hash-chain verifier or a controlled audit/tamper drill without exposing tenant rows or secrets.

## Signed URL Expiry Negative Test

Status: **blocked**.

Source/runtime TTL contract: **passed**.
Live negative expiry probe: **blocked**.

Evidence:

- Helm/runtime expectations include `GCS_SIGNED_URL_TTL_SEC=300` and `SIGNED_URL_TTL_SECONDS=300`.
- Signed URL source paths exist for alerts, reports, recordings, watchlist, API Gateway media upload, and forensics recording access.

Command:

- `rg -n "SIGNED_URL_TTL|signedUrlExp|getSignedUrl|expiresInSeconds|expiresAt|X-Goog-Expires" services tools deploy`

Reason blocked:

- A live negative expiry proof would require an approved sample object, generation of a signed URL, waiting past expiry, and recording denial without logging query strings. No approved non-mutating proof command or sample object was supplied.

Required to close:

- Provide approved sample object IDs and a safe proof tool that redacts signed URL query strings.
- Record only expiry timestamp, elapsed wait, HTTP status, and redacted headers.

## Tenant Isolation Gates

Status: **blocked**.

Passed:

- `node tools/security/check-tenant-isolation-worklist.mjs`
- `node tools/security/audit-live-tenant-isolation.mjs --self-test`
- `node tools/security/plan-tenant-isolation-cleanup.mjs --self-test`

Failed:

- `node tools/security/check-tenant-isolation-source.mjs`
- `node tools/security/audit-tenant-isolation-boundary.mjs`

Current source gate failures:

- `deploy/helm/veyviz-hub/templates/runtime-config-generated-skeletons.yaml`: bootstrap runtime-config MQTT ACL skeleton must not start with broad tenant wildcards.
- `services/alerts/src/app.service.ts`: alerts AI-rule topology fallback must require returned cameras to carry the request `tenantId`.
- `services/analytics/src/services/analytics.service.ts`: analytics registry hydration must reject missing or mismatched topology `tenantId`.
- `services/analytics/src/services/analytics-queries.service.ts`: analytics LPR visit read-after-write reloads must be tenant-qualified, expected `2`, found `3`.

Current boundary audit failures:

- `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`: `pukalakkatt-builders` must have `operationsLedger=false` and `forensics=false`.
- Repeated analytics and alerts tenant enforcement failures listed above.

Required to close:

- Fix the listed source/boundary findings.
- Rerun tenant isolation gates and record passing output.

## Cloud SQL Deletion Protection Check

Status: **blocked**.

Live Cloud SQL deletion protection is `false`.

Terraform intent for `vevyiz-tenants` is `true`:

- `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json`
- `cloud_sql_deletion_protection: true`

Required to close:

- Align live Cloud SQL deletion protection with Terraform intent through an approved Terraform plan/apply, or document an approved production exception with owner and expiry.

## Velero Posture

Status: **blocked**.

Evidence:

- `kubectl get namespace velero -o name` returned namespace not found.
- `kubectl -n velero get schedule,backupstoragelocation,backup,restore -o wide` failed because the server does not have Velero resource types.
- `velero version --client-only` failed because the Velero CLI is not installed.
- No Velero CRDs matched the read-only CRD query.

Repository scaffold exists but is not live proof:

- `deploy/k8s/base/backup/README.md`
- `deploy/k8s/base/backup/velero/backup-storage-location.yaml`
- `deploy/k8s/base/backup/velero/restore-drill-profile.yaml`

Required to close:

- Install and prove Velero posture in the approved environment, or provide an approved replacement cluster-object backup/restore proof.

## GCS Backup Artifact Posture

Status: **partial**.

Tenant buckets observed:

- `vevyiz-tenants-alerts`
- `vevyiz-tenants-forensics`
- `vevyiz-tenants-recordings`
- `vevyiz-tenants-reports`
- `vevyiz-tenants-watchlist`

Alerts bucket sample:

- Location: `ASIA-SOUTH1`
- Versioning: enabled
- Soft delete retention: `604800` seconds
- Public access prevention: `enforced`
- Uniform bucket-level access: enabled
- Lifecycle: set storage class to `NEARLINE` after `30` days

Commands:

- `gcloud storage buckets list --project vevyiz-tenants --format=json`
- `gcloud storage buckets describe gs://vevyiz-tenants-alerts --format=json`
- `gsutil versioning get gs://vevyiz-tenants-alerts`
- `gsutil uniformbucketlevelaccess get gs://vevyiz-tenants-alerts`

Still blocked:

- Object generation restore/readback was not run.
- Application signed URL readback after restore was not run.

## Validation Notes

Attempted but blocked:

- `node --test tools/deploy/helm-runtime-chart.test.mjs` failed because local package `js-yaml` is missing.

Required validation for this branch:

- JSON parse of `artifacts/ops-proof/live-ops-proof.json`
- JSON parse of `artifacts/ops-proof/live-ops-proof.BLOCKED.json`
- Required-section grep in this document
- `git diff --check`

## Closure Decision

Status: **not ready**.

Ops proof cannot be called closed until these blockers are resolved:

- Mongo backup evidence.
- Approved restore target and restore drill.
- Helm rollback execution.
- Terraform rollback apply proof, if infra rollback is required.
- Audit tamper drill.
- Signed URL expiry negative live test.
- Tenant isolation source and boundary gates.
- Cloud SQL deletion protection drift.
- Velero or approved replacement cluster-object backup/restore posture.
- GCS object restore/readback drill.
