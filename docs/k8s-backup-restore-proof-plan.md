# Kubernetes Backup and Restore Proof Plan

Status: proof plan only. Not executed by this document.

## Purpose

Define how to prove phase 1 GKE backup and restore readiness for the Veyviz Hub
storage split described in ADR-004, ADR-006, ADR-007, the GKE bootstrap
runbook, the Kubernetes security platform guide, and the existing Docker
Compose backup/restore runbook.

The plan covers:

- Cloud SQL PostgreSQL restore for Keycloak.
- Cloud SQL PostgreSQL restore for forensics.
- Managed MongoDB restore.
- GCS object restore.
- Managed Redis recreation without critical business-data loss.
- Secret Manager version rollback.
- Velero Kubernetes object restore.

Run this only in an isolated staging or drill environment unless an incident
commander explicitly approves a production recovery.

## Non-Goals

- Do not record production project IDs, tenant IDs, hostnames, bucket names, or
  secret values in this repo or in evidence.
- Do not claim proof until command logs and validation artifacts exist.
- Do not use Velero as the authoritative backup for Cloud SQL, managed MongoDB,
  GCS object payloads, Redis business data, or Secret Manager values.
- Do not treat Redis as durable storage.
- Do not promote restored databases, repoint production, change DNS, or cut
  tenant traffic over as part of this proof plan.

## Placeholder Inputs

| Input | Placeholder |
| --- | --- |
| GCP project | `<GCP_PROJECT_ID>` |
| Region | `<GCP_REGION>` |
| GKE context | `<GKE_STAGING_CONTEXT>` |
| Namespace | `<K8S_NAMESPACE>` |
| Evidence root | `artifacts/<YYYYMMDD>-k8s-backup-restore-proof/` |
| Keycloak SQL source | `<KEYCLOAK_SQL_SOURCE_INSTANCE>` |
| Keycloak SQL restore target | `<KEYCLOAK_SQL_RESTORE_INSTANCE>` |
| Forensics SQL source | `<FORENSICS_SQL_SOURCE_INSTANCE>` |
| Forensics SQL restore target | `<FORENSICS_SQL_RESTORE_INSTANCE>` |
| Managed Mongo source | `<MONGO_SOURCE_CLUSTER_OR_PROJECT>` |
| Managed Mongo restore target | `<MONGO_RESTORE_CLUSTER_OR_DB>` |
| Redis instance | `<REDIS_INSTANCE>` |
| Object buckets | `<ALERTS_BUCKET>`, `<WATCHLIST_BUCKET>`, `<RECORDINGS_BUCKET>`, `<REPORTS_BUCKET>`, `<FORENSICS_BUCKET>` |
| Velero bucket | `<VELERO_BUCKET>` |
| Drill secret | `<SECRET_NAME>` |

## Evidence Package

Create one evidence package per execution:

```text
artifacts/<YYYYMMDD>-k8s-backup-restore-proof/
  README.md
  operator-approval.md
  environment-inventory.txt
  cloudsql-keycloak/
  cloudsql-forensics/
  managed-mongo/
  gcs-objects/
  redis-recreation/
  secret-manager-rollback/
  velero-object-restore/
  final-pass-fail.md
```

Evidence rules:

- Capture command text, exit code, timestamp, actor, source backup ID, restore
  target, and validation output.
- Redact secret values, tokens, cookies, private keys, connection strings, and
  signed URL query strings.
- Store checksums for dumps, manifests, inventories, and sampled objects when
  feasible.
- Store screenshots only when they expose no customer data or secret material.

## Global Preflight

Placeholder commands:

```powershell
gcloud config set project "<GCP_PROJECT_ID>"
kubectl config use-context "<GKE_STAGING_CONTEXT>"
kubectl --context "<GKE_STAGING_CONTEXT>" get ns
velero version
gcloud services list --enabled --filter="name:(sqladmin.googleapis.com OR secretmanager.googleapis.com OR storage.googleapis.com)"
```

Expected evidence artifacts:

- `environment-inventory.txt` with tool versions, active project placeholder,
  active Kubernetes context, namespaces, and enabled service names.
- `operator-approval.md` confirming the approved drill environment and that no
  production traffic is attached.

Pass criteria:

- Active context is an approved staging or drill context.
- Required Google APIs and Velero client are visible.
- Evidence directory exists before destructive staging operations begin.
- No output contains real secret values.

Fail criteria:

- Context points at an unapproved production environment.
- Operator approval is missing.
- Any secret value appears in evidence.

## Drill 1: Cloud SQL Keycloak Restore

Goal: restore Keycloak PostgreSQL to a clone and prove identity readback without
promoting the clone.

Placeholder commands:

```powershell
gcloud sql backups list `
  --project "<GCP_PROJECT_ID>" `
  --instance "<KEYCLOAK_SQL_SOURCE_INSTANCE>"

gcloud sql instances clone "<KEYCLOAK_SQL_SOURCE_INSTANCE>" "<KEYCLOAK_SQL_RESTORE_INSTANCE>" `
  --project "<GCP_PROJECT_ID>" `
  --point-in-time "<RFC3339_RESTORE_TIME>"

gcloud sql instances describe "<KEYCLOAK_SQL_RESTORE_INSTANCE>" `
  --project "<GCP_PROJECT_ID>" `
  --format json
```

If backup-run restore is selected instead of PITR, record the backup run ID:

```powershell
gcloud sql backups restore "<BACKUP_RUN_ID>" `
  --project "<GCP_PROJECT_ID>" `
  --backup-instance "<KEYCLOAK_SQL_SOURCE_INSTANCE>" `
  --restore-instance "<KEYCLOAK_SQL_RESTORE_INSTANCE>"
```

Point only a staging Keycloak deployment at the restored clone through private
overlay or Secret Manager version wiring. Do not commit that overlay or secret.

```powershell
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout restart deploy/keycloak
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout status deploy/keycloak
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" logs deploy/keycloak --tail 200
```

Validation command shapes:

```powershell
curl -fsS "<KEYCLOAK_STAGING_BASE_URL>/realms/<REALM>/.well-known/openid-configuration"
curl -fsS "<KEYCLOAK_STAGING_BASE_URL>/realms/<REALM>/protocol/openid-connect/certs"
<OIDC_TOKEN_SMOKE_COMMAND_WITH_REDACTED_OUTPUT>
<KEYCLOAK_REALM_CLIENT_READBACK_COMMAND_WITH_REDACTED_OUTPUT>
```

Expected evidence artifacts:

- `cloudsql-keycloak/source-backups.txt`
- `cloudsql-keycloak/restore-instance-describe.json`
- `cloudsql-keycloak/keycloak-rollout.log`
- `cloudsql-keycloak/oidc-discovery.json`
- `cloudsql-keycloak/jwks-redacted.json`
- `cloudsql-keycloak/token-smoke-redacted.log`
- `cloudsql-keycloak/realm-client-readback-redacted.json`

Pass criteria:

- Restore target reaches `RUNNABLE`.
- Staging Keycloak starts against the clone.
- OIDC discovery and JWKS endpoints return valid documents.
- A staging token mint succeeds.
- Realm/client readback matches the expected restore point.
- No clone is promoted to production during the drill.

Fail criteria:

- Restore target is unhealthy or older than the selected RPO.
- Keycloak cannot connect to the clone.
- Token mint, JWKS, or realm/client readback fails.
- Evidence contains credentials, cookies, tokens, or private key material.

## Drill 2: Cloud SQL Forensics Restore

Goal: restore the forensics PostgreSQL database to a clone and prove readback
for searches, tasks, callbacks, results, evidence, dispatch/outbox, and audit
records.

Placeholder commands:

```powershell
gcloud sql backups list `
  --project "<GCP_PROJECT_ID>" `
  --instance "<FORENSICS_SQL_SOURCE_INSTANCE>"

gcloud sql instances clone "<FORENSICS_SQL_SOURCE_INSTANCE>" "<FORENSICS_SQL_RESTORE_INSTANCE>" `
  --project "<GCP_PROJECT_ID>" `
  --point-in-time "<RFC3339_RESTORE_TIME>"

gcloud sql instances describe "<FORENSICS_SQL_RESTORE_INSTANCE>" `
  --project "<GCP_PROJECT_ID>" `
  --format json
```

Point only the staging forensics service at the restored clone:

```powershell
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout restart deploy/forensics-service
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout status deploy/forensics-service
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" logs deploy/forensics-service --tail 200
```

Validation command shapes:

```powershell
<FORENSICS_DB_READONLY_QUERY_COMMAND> --table searches --sample "<SEARCH_ID>"
<FORENSICS_DB_READONLY_QUERY_COMMAND> --table tasks --sample "<TASK_ID>"
<FORENSICS_DB_READONLY_QUERY_COMMAND> --table callbacks --sample "<CALLBACK_ID>"
<FORENSICS_DB_READONLY_QUERY_COMMAND> --table results --sample "<RESULT_ID>"
<FORENSICS_DB_READONLY_QUERY_COMMAND> --table evidence --sample "<EVIDENCE_ID>"
<FORENSICS_DB_READONLY_QUERY_COMMAND> --table dispatch_outbox --sample "<DISPATCH_ID>"
<FORENSICS_DB_READONLY_QUERY_COMMAND> --table audit --sample "<AUDIT_ID>"
<FORENSICS_API_READBACK_SMOKE_COMMAND_WITH_REDACTED_OUTPUT>
```

Expected evidence artifacts:

- `cloudsql-forensics/source-backups.txt`
- `cloudsql-forensics/restore-instance-describe.json`
- `cloudsql-forensics/forensics-rollout.log`
- `cloudsql-forensics/readback-counts.json`
- `cloudsql-forensics/sample-record-readback-redacted.json`
- `cloudsql-forensics/api-readback-redacted.log`

Pass criteria:

- Restore target reaches `RUNNABLE`.
- Staging forensics service starts against the clone.
- Searches, tasks, callbacks, results, evidence, dispatch/outbox, and audit
  records are readable.
- API readback for approved samples matches the restore point.
- No writes are made to the source database.

Fail criteria:

- Required tables or migrations are missing.
- Readback records are absent, inconsistent, or newer than the restore point.
- Forensics service cannot boot with the restored clone.
- Evidence exposes sensitive case data beyond approved samples.

## Drill 3: Managed MongoDB Restore

Goal: restore managed MongoDB metadata to a staging target and prove domain
records and indexes are intact.

Placeholder commands:

```powershell
<MONGO_PROVIDER_CLI> backups list `
  --source "<MONGO_SOURCE_CLUSTER_OR_PROJECT>" `
  --output json

<MONGO_PROVIDER_CLI> backups restore `
  --source "<MONGO_SOURCE_CLUSTER_OR_PROJECT>" `
  --backup-id "<MONGO_BACKUP_ID>" `
  --target "<MONGO_RESTORE_CLUSTER_OR_DB>"
```

Alternative logical dump restore:

```powershell
mongorestore `
  --uri "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" `
  --archive "<MONGO_DUMP_ARCHIVE>" `
  --gzip `
  --nsInclude "<MONGO_DATABASE>.*"
```

Validation command shapes:

```powershell
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.getCollectionNames()"
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.<TOPOLOGY_COLLECTION>.findOne({tenantId:'<TENANT_ID>'})"
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.<ALERTS_COLLECTION>.findOne({tenantId:'<TENANT_ID>'})"
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.<ANALYTICS_COLLECTION>.findOne({tenantId:'<TENANT_ID>'})"
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.<WATCHLIST_COLLECTION>.findOne({tenantId:'<TENANT_ID>'})"
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.<RECORDINGS_COLLECTION>.findOne({tenantId:'<TENANT_ID>'})"
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.<REPORTS_COLLECTION>.findOne({tenantId:'<TENANT_ID>'})"
mongosh "<MONGO_RESTORE_URI_FROM_OPERATOR_SECRET>" --eval "db.<COLLECTION>.getIndexes()"
```

Expected evidence artifacts:

- `managed-mongo/source-backups.json`
- `managed-mongo/restore-target-describe.json`
- `managed-mongo/collection-counts.json`
- `managed-mongo/index-readback.json`
- `managed-mongo/domain-sample-readback-redacted.json`

Pass criteria:

- Restore target is isolated from production writers.
- Topology/control-plane, alerts, analytics, watchlist, recordings, and reports
  metadata are readable for approved sample tenants.
- Required indexes exist after restore.
- Watchlist metadata is present in MongoDB and face objects remain in GCS.

Fail criteria:

- Any required domain collection is missing.
- Tenant-scoped reads fail.
- Application-required indexes are missing.
- Watchlist records exist only in Redis.

## Drill 4: GCS Object Restore

Goal: restore object versions or replicas for alert, watchlist, recording,
report, and forensics evidence objects, then verify access through the
application signed URL path.

Placeholder commands:

```powershell
gcloud storage buckets describe "gs://<ALERTS_BUCKET>" --project "<GCP_PROJECT_ID>" --format json
gcloud storage objects describe "gs://<ALERTS_BUCKET>/<ALERT_OBJECT_PATH>" --format json
gcloud storage cp "gs://<ALERTS_BUCKET>/<ALERT_OBJECT_PATH>#<OBJECT_GENERATION>" "gs://<ALERTS_BUCKET>/<RESTORE_PREFIX>/<ALERT_OBJECT_NAME>"
```

Repeat the object restore shape for:

- `<WATCHLIST_BUCKET>/<FACE_OBJECT_PATH>`
- `<RECORDINGS_BUCKET>/<RECORDING_OBJECT_PATH>`
- `<REPORTS_BUCKET>/<REPORT_OBJECT_PATH>`
- `<FORENSICS_BUCKET>/<FORENSICS_EVIDENCE_OBJECT_PATH>`

Validation command shapes:

```powershell
gcloud storage objects describe "gs://<BUCKET>/<RESTORE_PREFIX>/<OBJECT_NAME>" --format json
<APPLICATION_SIGNED_URL_COMMAND_WITH_REDACTED_OUTPUT> --object "<RESTORED_OBJECT_POINTER>"
curl -fsSI "<SIGNED_URL_WITH_QUERY_STRING_REDACTED>"
```

Expected evidence artifacts:

- `gcs-objects/bucket-versioning-and-retention.json`
- `gcs-objects/source-object-describe.json`
- `gcs-objects/restored-object-describe.json`
- `gcs-objects/object-checksums.txt`
- `gcs-objects/signed-url-head-redacted.log`

Pass criteria:

- Source object generation or replica is identifiable.
- Restored object exists under the approved restore prefix.
- Checksums match where exposed by the provider.
- Signed URL generation works for alert, face, recording, report, and forensics
  evidence samples.
- Restored object IAM does not become public.

Fail criteria:

- Object versioning, replica, or inventory cannot identify the source object.
- Restored object is missing or checksum differs unexpectedly.
- Signed URL generation fails for any object-owning domain.
- Object becomes public or bypasses the application entitlement path.

## Drill 5: Redis Recreation Without Data Loss

Goal: flush, fail over, or recreate Redis in staging without losing critical
business data. PostgreSQL, MongoDB, and GCS must remain authoritative.

Seed staging workflows before the drill:

- Keycloak login/session flow.
- Forensics search/task/result/callback/audit sample.
- Topology camera/site sample.
- Alert sample with GCS snapshot or clip.
- Analytics or LNPR sample accepted into MongoDB.
- Watchlist person, face, subscriber, sync config, and match sample after
  MongoDB/GCS authority is enabled.
- Recording metadata and GCS object sample.
- Report settings and generated report object sample.

Capture durable identifiers before Redis recreation:

```powershell
<DOMAIN_READBACK_COMMAND> --output "artifacts/<YYYYMMDD>-k8s-backup-restore-proof/redis-recreation/durable-before.json"
redis-cli -u "<REDIS_URL_FROM_OPERATOR_SECRET>" --scan > "artifacts/<YYYYMMDD>-k8s-backup-restore-proof/redis-recreation/redis-keys-before.txt"
redis-cli -u "<REDIS_URL_FROM_OPERATOR_SECRET>" INFO > "artifacts/<YYYYMMDD>-k8s-backup-restore-proof/redis-recreation/redis-info-before.txt"
```

Run one approved staging recreation method:

```powershell
redis-cli -u "<REDIS_URL_FROM_OPERATOR_SECRET>" FLUSHALL ASYNC
```

or provision a replacement managed Redis instance and restart affected
workloads with the replacement endpoint from Secret Manager:

```powershell
gcloud redis instances describe "<REDIS_INSTANCE>" `
  --region "<GCP_REGION>" `
  --project "<GCP_PROJECT_ID>" `
  --format json

kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout restart deploy/web deploy/api-gateway-core deploy/topology-service deploy/alerts-service deploy/analytics-service deploy/watchlist-service deploy/recordings-service deploy/reports-service deploy/forensics-service
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout status deploy/web
```

Validation command shapes:

```powershell
<DOMAIN_READBACK_COMMAND> --output "artifacts/<YYYYMMDD>-k8s-backup-restore-proof/redis-recreation/durable-after.json"
<AUTH_REAUTH_SMOKE_COMMAND_WITH_REDACTED_OUTPUT>
<WEBSOCKET_TICKET_SMOKE_COMMAND_WITH_REDACTED_OUTPUT>
<ANALYTICS_STREAM_PRODUCER_SMOKE_COMMAND>
<WATCHLIST_SNAPSHOT_RECOVERY_COMMAND_WITH_REDACTED_OUTPUT>
redis-cli -u "<REDIS_URL_FROM_OPERATOR_SECRET>" INFO > "artifacts/<YYYYMMDD>-k8s-backup-restore-proof/redis-recreation/redis-info-after.txt"
```

Expected evidence artifacts:

- `redis-recreation/durable-before.json`
- `redis-recreation/redis-keys-before.txt`
- `redis-recreation/redis-info-before.txt`
- `redis-recreation/recreation-command.log`
- `redis-recreation/rollout-status.log`
- `redis-recreation/durable-after.json`
- `redis-recreation/redis-info-after.txt`
- `redis-recreation/rebuild-and-smoke-redacted.log`

Pass criteria:

- Durable IDs captured before recreation are readable after recreation.
- Auth sessions may force reauth, but users, realms, clients, and credentials
  remain in Cloud SQL.
- Websocket tickets, locks, rate limits, streams, and caches recover as
  transient state.
- Derived registries, alert fanout, analytics streams, and watchlist projections
  rebuild from durable stores or resume from producers.
- Watchlist person, face, subscriber, sync, and match data survives through
  MongoDB and GCS.

Fail criteria:

- Any critical record exists only in Redis.
- Watchlist durable state is lost after Redis flush.
- Forensics search/task/result/audit state changes because Redis was recreated.
- Services require manual Redis data restore to recover critical workflows.

## Drill 6: Secret Manager Version Rollback

Goal: roll back an application secret version without committing or logging
secret values.

Use a staging drill secret or a low-risk application secret approved for
rotation testing.

Placeholder commands:

```powershell
gcloud secrets versions list "<SECRET_NAME>" `
  --project "<GCP_PROJECT_ID>"

gcloud secrets versions add "<SECRET_NAME>" `
  --project "<GCP_PROJECT_ID>" `
  --data-file "<PRIVATE_OPERATOR_SECRET_VALUE_FILE>"

gcloud secrets versions disable "<BAD_VERSION>" `
  --project "<GCP_PROJECT_ID>" `
  --secret "<SECRET_NAME>"

gcloud secrets versions enable "<PREVIOUS_GOOD_VERSION>" `
  --project "<GCP_PROJECT_ID>" `
  --secret "<SECRET_NAME>"
```

Restart only affected workloads:

```powershell
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout restart deploy/<AFFECTED_WORKLOAD>
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout status deploy/<AFFECTED_WORKLOAD>
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" get deploy/<AFFECTED_WORKLOAD> -o json
```

Validation command shapes:

```powershell
<WORKLOAD_SECRET_VERSION_READBACK_COMMAND_WITH_VALUE_REDACTED>
<WORKLOAD_HEALTH_OR_AUTH_SMOKE_COMMAND_WITH_REDACTED_OUTPUT>
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" get secret -l velero.io/exclude-from-backup=true
```

Expected evidence artifacts:

- `secret-manager-rollback/versions-before.json`
- `secret-manager-rollback/rollback-command.log`
- `secret-manager-rollback/workload-rollout.log`
- `secret-manager-rollback/workload-version-readback-redacted.json`
- `secret-manager-rollback/health-smoke-redacted.log`
- `secret-manager-rollback/k8s-secret-labels.json`

Pass criteria:

- Previous good version is enabled and selected by the workload.
- Bad version is disabled or quarantined according to the rotation plan.
- Only affected workloads restart.
- Health or auth smoke passes after rollback.
- Generated Kubernetes `Secrets` are labeled for Velero exclusion.
- No secret value appears in Git, logs, annotations, or evidence.

Fail criteria:

- Workload keeps reading the bad version.
- Rollback requires broad namespace or cluster restart without justification.
- Secret values appear in command history, logs, ConfigMaps, manifests, or
  evidence.
- Velero would capture synced Kubernetes secret values.

## Drill 7: Velero Object Restore

Goal: restore Kubernetes objects and selected non-database PVCs without
restoring application secret values or using Velero as a database backup.

Use a synthetic namespace or staging namespace with non-secret objects approved
for deletion and restore.

Placeholder commands:

```powershell
velero backup create "<VELERO_BACKUP_NAME>" `
  --include-namespaces "<K8S_NAMESPACE>" `
  --exclude-resources secrets `
  --wait

velero backup describe "<VELERO_BACKUP_NAME>" --details
velero backup logs "<VELERO_BACKUP_NAME>"
```

Delete only the approved synthetic object set:

```powershell
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" delete configmap "<SYNTHETIC_CONFIGMAP_NAME>"
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" delete deployment "<SYNTHETIC_DEPLOYMENT_NAME>"
```

Restore from Velero:

```powershell
velero restore create "<VELERO_RESTORE_NAME>" `
  --from-backup "<VELERO_BACKUP_NAME>" `
  --include-namespaces "<K8S_NAMESPACE>" `
  --wait

velero restore describe "<VELERO_RESTORE_NAME>" --details
velero restore logs "<VELERO_RESTORE_NAME>"
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" get cm,deploy,svc,sa,role,rolebinding,pdb,hpa
```

Validation command shapes:

```powershell
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" get configmap "<SYNTHETIC_CONFIGMAP_NAME>" -o yaml
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" rollout status deploy/"<SYNTHETIC_DEPLOYMENT_NAME>"
kubectl --context "<GKE_STAGING_CONTEXT>" -n "<K8S_NAMESPACE>" get secret
```

Expected evidence artifacts:

- `velero-object-restore/backup-describe.txt`
- `velero-object-restore/backup.log`
- `velero-object-restore/pre-delete-object-inventory.yaml`
- `velero-object-restore/delete-command.log`
- `velero-object-restore/restore-describe.txt`
- `velero-object-restore/restore.log`
- `velero-object-restore/post-restore-object-inventory.yaml`
- `velero-object-restore/secret-exclusion-check.txt`

Pass criteria:

- Velero backup completes without errors.
- Approved Kubernetes objects restore and become ready.
- Secret values are excluded from the Velero archive.
- Cloud SQL, managed MongoDB, GCS object payloads, and Redis business data are
  not restored from Velero.
- Restored service accounts and RBAC match expected staging manifest state.

Fail criteria:

- Velero cannot restore selected Kubernetes objects.
- Restored objects differ from expected manifests without explanation.
- Synced Kubernetes secret values are included in the backup.
- Any database or object payload restore depends on Velero as the only source.

## Final Pass/Fail Matrix

| Area | Pass requires | Fail if |
| --- | --- | --- |
| Keycloak Cloud SQL | Clone restore, Keycloak boot, OIDC discovery, JWKS, token mint, realm/client readback | Clone unhealthy, app cannot boot, identity checks fail |
| Forensics Cloud SQL | Clone restore, service boot, searches/tasks/callbacks/results/evidence/outbox/audit readback | Tables missing, records unreadable, service cannot boot |
| Managed MongoDB | Restore target, domain sample reads, indexes present | Required collections or indexes missing, tenant reads fail |
| GCS objects | Version or replica restored, checksum consistent, signed URL path works, IAM remains private | Object cannot restore, signed URL path fails, object becomes public |
| Redis recreation | Durable records survive, caches/streams rebuild, reauth is acceptable, no critical data loss | Any critical record exists only in Redis |
| Secret Manager rollback | Previous good version selected, affected workload restarts narrowly, no value exposure | Bad version remains active, values leak, broad restart required |
| Velero object restore | Cluster objects restore, secrets excluded, DB/object stores remain native-restore only | Objects fail to restore, secrets included, Velero treated as DB backup |

The full proof passes only when all seven drills pass in the same approved
environment and `final-pass-fail.md` links every evidence artifact.

## What Remains Unverified in the 2-Day Candidate

Unless this plan is executed, the 2-day candidate verifies documentation
coverage only. It does not verify:

- Real Cloud SQL Keycloak restore to a clone.
- Real Cloud SQL forensics restore to a clone.
- Real managed MongoDB PITR or snapshot restore.
- Real GCS object version or replica restore.
- Real signed URL readback for alert, face, recording, report, and forensics
  evidence objects after restore.
- Real Redis flush, failover, or recreation against seeded staging workflows.
- Watchlist survival after Redis loss if MongoDB/GCS authority is not already
  implemented.
- Secret Manager rollback against an application workload.
- Velero backup and restore with the selected bucket, IAM, CRDs, and excluded
  synced Kubernetes secrets.
- Measured RPO and RTO.
- Production promotion, database repointing, tenant traffic cutover, DNS
  cutover, or rollback under live customer load.
- Cross-region or full-region disaster recovery.
- Cost, quota, and retention posture for repeated restore drills.

This means the 2-day handover candidate can include the proof plan, but it must
not claim operational backup/restore proof until the evidence package exists
and every pass criterion above is met.
