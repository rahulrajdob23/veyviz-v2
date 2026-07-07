# Phase 11F/12F Private DB Ownership Execution Plan

## Objective

Phase 11F/12F prepares the exact private database/schema ownership plan for `lpr-service`, `legal-service`, `policy-audit-service`, `device-identity-service`, and `runtime-config-service`.

This phase is documentation and validation only. It does not create databases, schemas, users, secrets, migrations, manifests, or runtime traffic changes.

## Required Fields

Private DB/schema plan created: `true`.

LPR DB target: `veyviz_lpr`.

Legal DB target: `veyviz_legal`.

Policy Audit DB target: `veyviz_policy_audit`.

Device Identity DB target: `veyviz_device_identity`.

Runtime Config DB target: `veyviz_runtime_config`.

DB mutation performed: `false`.

Migration execution approved: `false`.

Production ready: `false`.

## Service Execution Plan

`lpr-service` -> `veyviz_lpr`

- Target owner: `lpr-service`.
- Target application principal: `veyviz_lpr_app`.
- Required env contract: `LPR_DATABASE_ISOLATION_MODE`, `LPR_DATABASE_CLUSTER_REF`, `LPR_MONGO_URI_FILE`, `LPR_MONGO_DB`, `LPR_MONGO_USER`, `LPR_MONGO_PASSWORD_FILE`.
- Future execution sequence: approve maintenance ticket, confirm backup evidence, create private logical DB, create least-privilege principal, apply idempotent LPR migrations, verify LPR-only access, then switch runtime config after rollback approval.

`legal-service` -> `veyviz_legal`

- Target owner: `legal-service`.
- Target application principal: `veyviz_legal_app`.
- Required env contract: `LEGAL_DATABASE_ISOLATION_MODE`, `LEGAL_DATABASE_CLUSTER_REF`, `LEGAL_DB_URL_FILE`, `LEGAL_DB_NAME`, `LEGAL_DB_USER`, `LEGAL_DB_PASSWORD_FILE`.
- Future execution sequence: approve legal acceptance parity plan, confirm backup evidence, create private target, create least-privilege principal, apply LegalDocument/LegalAcceptance migrations, verify acceptance audit semantics, then switch ownership after topology compatibility proof.

`policy-audit-service` -> `veyviz_policy_audit`

- Target owner: `policy-audit-service`.
- Target application principal: `veyviz_policy_audit_app`.
- Required env contract: `POLICY_AUDIT_DATABASE_ISOLATION_MODE`, `POLICY_AUDIT_DATABASE_CLUSTER_REF`, `POLICY_AUDIT_DB_URL_FILE`, `POLICY_AUDIT_DB_NAME`, `POLICY_AUDIT_DB_USER`, `POLICY_AUDIT_DB_PASSWORD_FILE`.
- Future execution sequence: approve retention and legal correlation requirements, create private target, create least-privilege principal, apply append-only audit migrations, verify tenant-scoped audit reads, then switch dependent services after replay and rollback proof.

`device-identity-service` -> `veyviz_device_identity`

- Target owner: `device-identity-service`.
- Target application principal: `veyviz_device_identity_app`.
- Required env contract: `DEVICE_IDENTITY_DATABASE_ISOLATION_MODE`, `DEVICE_IDENTITY_DATABASE_CLUSTER_REF`, `DEVICE_IDENTITY_DB_URL_FILE`, `DEVICE_IDENTITY_DB_NAME`, `DEVICE_IDENTITY_DB_USER`, `DEVICE_IDENTITY_DB_PASSWORD_FILE`.
- Future execution sequence: approve enrollment/certificate rotation rollback requirements, create private target, create least-privilege principal, apply identity migrations, verify tenant-scoped enrollment and active certificate lookup, then switch ownership after mTLS canary proof.

`runtime-config-service` -> `veyviz_runtime_config`

- Target owner: `runtime-config-service`.
- Target application principal: `veyviz_runtime_config_app`.
- Required env contract: `RUNTIME_CONFIG_DATABASE_ISOLATION_MODE`, `RUNTIME_CONFIG_DATABASE_CLUSTER_REF`, `RUNTIME_CONFIG_MONGO_URI_FILE`, `RUNTIME_CONFIG_MONGO_DB`, `RUNTIME_CONFIG_MONGO_USER`, `RUNTIME_CONFIG_MONGO_PASSWORD_FILE`.
- Future execution sequence: confirm `runtime-config-controller` remains the Kubernetes runtime path, create private logical DB, create least-privilege principal, apply idempotent runtime config migrations, verify MQTT/processor/transcoder convergence without VM refresher reintroduction, then switch ownership after Kubernetes controller parity proof.

## No Live Mutation

This phase performs no live mutation:

- No database creation.
- No schema migration execution.
- No database user creation.
- No secret creation or rotation.
- No GKE, VM, Terraform, DNS, or Secret Manager change.
- No production traffic switch.
- No external AI, service-client, mTLS, Redis, or connector contract change.

## Execution Approval Boundary

A later execution phase must obtain explicit operator approval naming the target environment before any mutation. The approval packet must include fresh backup evidence, reviewed idempotent migration jobs, tenant isolation checks, rollback commands, scoped service restart lists, and secret mount path confirmation without secret values.

Migration execution approved: `false`.

## Rollback and Redeploy

Rollback for this phase is branch/doc removal only because no runtime state changes. A later approved execution must provide per-service rollback to the previous owner before mutation and restart only affected services.

## Validation

Phase 11F/12F is validated by:

- `node tools/architecture/check-phase-11f-12f-private-db-ownership-plan.mjs`
- `node --test tools/architecture/check-phase-11f-12f-private-db-ownership-plan.test.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

The checker enforces required artifact fields, exact private DB targets, plan-only execution state, approval-required service records, forbidden secret-looking fragments, and report coverage.

## Residual Risks

- This is an execution plan only; future migration jobs still need implementation and dry-run proof.
- Future cutovers still need explicit operator approval, backup evidence, scoped deployment commands, and rollback rehearsal.
- Future service ownership changes must preserve tenant scope, mTLS/service-client identity propagation, legal audit correlation, and runtime-config-controller Kubernetes behavior.
