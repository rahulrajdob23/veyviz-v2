# Phase 3K-K-PLAN QA Reports DB Connection Plan

## Scope

- Phase: 3K-K-PLAN
- Project: `veyviz-qa`
- Expected account: `quadbridgeltd@gmail.com`
- Observed active account: `quadbridgeltd@gmail.com`
- Observed active project: `veyviz-qa`
- Plan-only: yes

No DB was created.

No DB user was created.

No secret version was created.

No secret payload was stored.

No secret payload was accessed.

No deploy/apply occurred.

No DB option is approved for creation by this phase.

## Read-Only Inspection

The inspection confirmed that the QA reports Mongo Secret Manager metadata entries exist and currently have zero versions:

- `veyviz-qa-reports-mongo-uri`: 0 versions
- `veyviz-qa-reports-mongo-password`: 0 versions

No QA GKE cluster was listed. The Phase 3K-J QA network foundation remains present:

- VPC: `veyviz-qa-vpc`
- Subnet: `veyviz-qa-gke-subnet`
- Region: `asia-south1`
- Primary range: `10.50.0.0/20`
- Pod secondary range: `veyviz-qa-gke-pods=10.52.0.0/16`
- Service secondary range: `veyviz-qa-gke-services=10.53.0.0/20`

The current kubectl context observed during inspection was `gke_surveillance-demo-490508_asia-south1_veyviz-gke-prod-asia-south1`; no kubectl mutation was run.

## Options Compared

### `mongodb-atlas-qa-cluster`

Managed MongoDB compatibility is the strongest fit for a production-like reports validation path. A separate Atlas project or QA cluster is preferred so QA credentials and network policy cannot reuse production state. Future runtime approval must decide whether connectivity uses Atlas network access rules first or a private endpoint/VPC peering path later. The reports service should use a separate logical database `veyviz_reports` and least-privilege user `veyviz_reports_app`. Credentials remain operator-managed and must be delivered only through QA Secret Manager values in a later approved phase. Cost and idle-retention risk require separate approval before creation.

### `temporary-qa-mongo-instance`

This has the lowest setup friction for a short-lived validation run, but it is not production-like. It must not be publicly exposed, must not reuse production credentials, and must still receive credentials through the QA secret value path. Backup, retention, teardown, and network reachability decisions are required before any creation approval.

### `operator-provided-internal-qa-mongo-endpoint`

This is the cleanest Codex-safe default because the operator supplies endpoint and credentials out of band and Codex creates no DB resource. It must be QA-only, must not reuse production credentials, must support the reports logical database `veyviz_reports`, must support the application user `veyviz_reports_app`, and must be reachable from the future QA GKE reports workload.

### `managed-mongo-compatible-service`

This remains an evaluation-only option until a concrete managed service is approved. Any candidate must be compatible with the Mongo driver behavior already used by reports, and networking, cost, compatibility, backup, and support boundaries need a separate review.

## Recommendation

Use `operator-provided-internal-qa-mongo-endpoint` or `mongodb-atlas-qa-cluster` for the first reports DB opt-in validation path.

The operator-provided endpoint is preferred when the immediate goal is to keep Codex away from DB creation and credential generation. The Atlas QA cluster is preferred when a more production-like managed Mongo path is needed and the cost/network plan is explicitly approved.

## Future Reports DB Settings

These values are planned only and were not applied to any runtime:

```json
{
  "REPORTS_DATABASE_CONFIG_OPT_IN": "true",
  "REPORTS_DATABASE_ISOLATION_MODE": "logical-db-per-service",
  "REPORTS_DATABASE_CLUSTER_REF": "qa-reports-mongodb",
  "REPORTS_MONGO_DB": "veyviz_reports",
  "REPORTS_MONGO_USER": "veyviz_reports_app",
  "REPORTS_MONGO_URI_FILE": "/run/secrets/veyviz/reports-mongo-uri",
  "REPORTS_MONGO_PASSWORD_FILE": "/run/secrets/veyviz/reports-mongo-password"
}
```

## Future Secret Manager Mapping

These mappings are planned only. No secret versions or values were created, stored, or read.

```json
{
  "veyviz-qa-reports-mongo-uri": "/run/secrets/veyviz/reports-mongo-uri",
  "veyviz-qa-reports-mongo-password": "/run/secrets/veyviz/reports-mongo-password"
}
```

## Validation Required Before Runtime Approval

- reports pod starts cleanly
- logs do not contain `REPORTS database configuration is invalid`
- reports API smoke passes through gateway
- tenant negative test passes
- no cross-tenant data visible
- rollback by unsetting `REPORTS_DATABASE_CONFIG_OPT_IN` works
- secret version audit confirms only QA values
- external AI/service-client/mTLS/Redis contracts unchanged

## Rollback Expectations

Runtime rollback must be service-local. The future opt-in path must allow unsetting `REPORTS_DATABASE_CONFIG_OPT_IN` to return reports to the previous DB configuration without weakening tenant authorization, changing public routes, changing external client behavior, or modifying production configuration.

## Phase 3K-M-PLAN Secret Value Process Note

Phase 3K-M-PLAN defines the future operator-only secret value process for the reports Mongo URI and password. It does not add values, create secret versions, access payloads, create a DB, create a DB user, or approve runtime cutover.

## Tenant And External Contract Boundary

Reports DB opt-in expansion remains blocked beyond reports.

DB isolation does not replace tenant authorization.

Tenant authorization, tenant-scoped filters, service-client tenant binding, connector tenant binding, camera ownership checks, agent ownership checks, zone ownership checks, site ownership checks, realm semantics, and cell semantics remain unchanged.

No external AI/service-client/mTLS/Redis contract change.

External AI and connector clients must continue to use the documented Hub-issued service-client or connector identity model, advertised endpoint bundles, tenant-bound mTLS certificates, and existing Redis/RTSP contract paths where applicable.

## Commands Not Executed

```text
NOT EXECUTED: database creation
NOT EXECUTED: database user creation
NOT EXECUTED: secret version creation
NOT EXECUTED: gcloud secrets versions add
NOT EXECUTED: kubectl apply
NOT EXECUTED: helm upgrade
NOT EXECUTED: terraform apply
NOT EXECUTED: mongosh
NOT EXECUTED: mongoimport
```
