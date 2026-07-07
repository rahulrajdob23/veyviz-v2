# QA Reports DB Secret Value Operator Runbook

## Status

Phase 3K-M-PLAN is plan-only.

No secret version was created.

No secret payload was stored.

No secret payload was accessed.

No DB was created.

No DB user was created.

No deploy/apply occurred.

No production config changed.

No service source changed.

## Purpose

This runbook defines the future human/operator process for adding the QA reports Mongo secret values to Secret Manager after the reports DB source is approved.

It covers only:

- `veyviz-qa-reports-mongo-uri`
- `veyviz-qa-reports-mongo-password`

The following QA secret metadata entries remain out of scope and must stay without values unless a later approved phase explicitly targets them:

- `veyviz-qa-internal-service-token`
- `veyviz-qa-keycloak-admin-bootstrap`
- `veyviz-qa-service-client-ca`

## Preconditions

Before a future operator adds any value, all of these must be true:

- QA DB source approved: `operator-provided-internal-qa-mongo-endpoint` or `mongodb-atlas-qa-cluster`.
- DB is QA-only.
- DB does not reuse production credentials.
- DB logical database is `veyviz_reports`.
- DB application user is `veyviz_reports_app`.
- Secret metadata exists.
- Secret-level IAM bindings exist.
- Secret versions are currently zero before first add.
- Operator has change record approval.

If any precondition is unclear, abort instead of improvising.

## Operator-Only Secret Value Inputs

The future operator input values are:

- reports Mongo URI value
- reports Mongo password value

Do not paste secret values into repo files.

Do not paste secret values into Codex prompts.

Do not print secret values into terminal logs.

Do not reuse production credentials.

Do not use production DB endpoints.

Codex must not receive, store, print, or validate the actual secret values.

## Approved Future Secret Version Commands

These are examples for a future operator-controlled terminal only. They are not approval for Codex to run them.

```powershell
NOT EXECUTED: $env:VEYVIZ_QA_REPORTS_MONGO_URI | gcloud secrets versions add veyviz-qa-reports-mongo-uri --project=veyviz-qa --data-file=-
NOT EXECUTED: $env:VEYVIZ_QA_REPORTS_MONGO_PASSWORD | gcloud secrets versions add veyviz-qa-reports-mongo-password --project=veyviz-qa --data-file=-
```

PowerShell Write-Output can add newline; operator must choose a method that preserves exact secret bytes.

Do not use real values in documentation, chat, terminal transcripts, screenshots, commit messages, or evidence artifacts.

## Required Evidence

Future operator evidence must capture:

- `changeRecordId`
- `operator`
- `timestamp`
- `projectId`
- secret names
- version count before
- version count after
- payload not printed confirmation
- production credential reuse denied
- DB source approved
- rollback/rotation note

The evidence template for this phase is `artifacts/architecture/qa-reports-db-secret-value-operator-evidence-template.json`.

## Validation After Secret Version Creation

After the future operator-only value action, validation must list versions without reading payloads:

```powershell
gcloud secrets versions list veyviz-qa-reports-mongo-uri --project=veyviz-qa --format=json
gcloud secrets versions list veyviz-qa-reports-mongo-password --project=veyviz-qa --format=json
```

Do not run gcloud secrets versions access during evidence capture.

Evidence must record counts and metadata only. It must not include secret values.

## Rollback And Rotation

Secret versions are immutable.

Rollback means disabling or destroying the bad version after approval, or adding a corrected version after a new approval.

Do not delete secret metadata during rollback.

Do not expose the payload during rollback.

Do not reuse production credentials during rotation.

Rotation must keep reports tenant authorization and tenant-scoped filters unchanged.

## Abort Conditions

Abort immediately if any of these occur:

- wrong gcloud account
- wrong project
- DB endpoint is production
- DB credential is production credential
- secret value appears in terminal output
- secret value appears in repo
- operator lacks change record
- unclear DB source
- payload accidentally printed

## Explicit Non-Goals

This runbook does not approve:

- GKE cluster creation
- namespace/KSA creation
- Workload Identity binding
- database creation
- DB user creation
- image build
- image push
- deployment
- Kubernetes apply
- Helm upgrade
- Terraform apply
- service source change
- production config change
- Docker Compose change
- Kubernetes base manifest change
- ArgoCD, Helm, or Terraform change
- public route change
- live secret change by Codex

## Tenant And External Contract Boundary

DB isolation does not replace tenant authorization.

Reports DB opt-in expansion remains blocked beyond reports.

No external AI/service-client/mTLS/Redis contract change.

Tenant authorization, tenant-scoped filters, realm checks, cell checks, service-client tenant binding, connector tenant binding, camera ownership checks, agent ownership checks, zone ownership checks, and site ownership checks remain unchanged.

No NATS or service mesh is added.
