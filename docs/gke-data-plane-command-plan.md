# GKE Data-Plane Command Plan

This Lane 7 plan is non-mutating.

No Cloud SQL instance, MongoDB cluster, Redis instance, GCS bucket, lifecycle policy, Secret Manager secret, IAM binding, DNS record, Kubernetes resource, backup job, restore job, Terraform state, or workload deployment is created by this lane.

The command generator emits placeholder command text only:

```powershell
node tools/gke/generate-data-plane-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
```

`--mode execute` is refused in this lane.

## Purpose

Lane 7 turns the greenfield data-plane wiring plan into reviewable command text. It requires the Lane 3 operator input validator before any command text is emitted and keeps all operator-owned values as placeholders.

The generated output states checked, skipped, and blocked counts and repeats that plan output is not authorization to execute.

## Command Categories

The generator emits command text for:

- Cloud SQL PostgreSQL for Keycloak.
- Cloud SQL PostgreSQL for forensics.
- Managed MongoDB provider and URI placeholders.
- Managed Redis placeholders.
- GCS buckets, prefixes, and lifecycle placeholders.
- Secret Manager references for data-plane credentials.
- Backup and PITR prerequisites.
- Restore-test prerequisites.

## Data-Plane Boundaries

- No data migration is performed or authorized by this lane.
- Redis is transient/cache/stream only.
- Mongo/Postgres/GCS are durable authorities as per ADR-004.
- Redis snapshots are not a business-data restore strategy.
- Backup/restore execution is separate and requires explicit operator approval.
- Real endpoint values, bucket names, database URLs, Redis URLs, Mongo URLs, Secret Manager values, private keys, and credentials must remain outside Git.

## Service Pack Dependency Map

The generator maps these service packs to data-plane dependencies:

- `platform-core`: `keycloak-postgres`, `topology-mongodb`, `topology-redis`.
- `alerts`: `alerts-mongodb`, `alerts-redis`, `alerts-gcs`.
- `external-ingest`: no dedicated datastore; machine ingest uses service-client mTLS and domain APIs.
- `watchlist`: `watchlist-mongodb`, `watchlist-redis`, `watchlist-gcs`; Redis-only authority remains a phase-1 blocker.
- `analytics/LNPR`: `analytics-mongodb`, `analytics-redis`.
- `recordings`: `recordings-mongodb`, `recordings-gcs`.
- `forensics`: `forensics-cloudsql-postgres`; no Redis durable-state binding.
- `reports`: `reports-mongodb`, `reports-gcs`; singleton until idempotent distributed execution is approved.
- `live-video/media`: optional live-video Redis for transient frame/state cache or websocket fanout.
- `runtime-config-controller`: Kubernetes RBAC only by default.

## Placeholder Safety

Generated text uses placeholders such as:

```text
<GCP_PROJECT_ID>
<GCP_REGION>
<PRIVATE_DATA_PLANE_NETWORK>
<CLOUD_SQL_KEYCLOAK_INSTANCE>
<CLOUD_SQL_FORENSICS_INSTANCE>
<MONGO_PROVIDER>
<MONGO_URI_SOURCE>
<REDIS_INSTANCE>
<GCS_ALERTS_BUCKET>
<GCS_WATCHLIST_BUCKET>
<GCS_RECORDINGS_BUCKET>
<GCS_REPORTS_BUCKET>
<GCS_FORENSICS_BUCKET>
<GCS_VELERO_BUCKET>
<SECRET_NAME>
```

The plan intentionally omits secret versions and credential-bearing URI strings. Provider-specific MongoDB and restore-test commands are operator-owned evidence items and are not expanded into live endpoint values.

## Validation

Run:

```powershell
node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node tools/gke/generate-data-plane-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node --test tools/gke/generate-data-plane-commands.test.mjs
node tools/k8s/validate-service-pack-catalog.mjs
git diff --check
```

Then scan changed files for real project IDs, registry hosts, credentials, service-account keys, private keys, DNS names, bucket names, database URLs, Redis URLs, Mongo URLs, Secret Manager values, and secret values. Placeholder resource shapes and product datastore names are command-plan references, not committed credentials.

## Blocked Before Real Data-Plane Provisioning

Real data-plane provisioning remains blocked until:

- an operator supplies approved input YAML outside Git
- project, region, private network path, private services access or PSC posture, and naming conventions are approved
- Cloud SQL instance sizes, backup windows, PITR, maintenance windows, database names, users, and IAM are approved
- managed MongoDB provider, private connectivity, TLS, backup/PITR, logical database layout, users, and URI secret delivery are approved
- managed Redis provider, private connectivity, TLS, ACLs, TTLs, stream bounds, and recreation drill plan are approved
- GCS bucket names, locations, lifecycle, versioning, replication, prefix model, and workload identity access are approved
- Secret Manager secret names, replication, labels, IAM scopes, and rollout owners are approved
- restore-test targets and isolation network are approved
- watchlist MongoDB authority blocker is closed
- analytics and LNPR stream retention is enforced
- a separate execute lane is explicitly approved
