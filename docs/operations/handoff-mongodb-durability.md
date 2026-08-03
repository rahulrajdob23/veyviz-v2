# Handoff: MongoDB durability — tfvars and Helm values

Paste-ready. Written by the durability lane; `deploy/config/**` and
`tools/deploy/render-greenfield-target-profile.mjs` are owned by another agent, so
nothing here was applied to those files.

## What exists now

| Piece                                                            | Where                                                                                                                 |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Named data disk `<cluster_name>-mongodb-data`, `prevent_destroy` | `google_compute_disk.mongodb_data` (module `gke-foundation`)                                                          |
| Daily snapshot schedule, attached to that disk in the same apply | `google_compute_resource_policy.mongodb_snapshot` + `google_compute_disk_resource_policy_attachment.mongodb_snapshot` |
| Backup for GKE plan (Option B)                                   | `google_gke_backup_backup_plan.mongodb`                                                                               |
| Backups-stopped alarm                                            | `google_logging_metric.mongodb_backup_succeeded` + `google_monitoring_alert_policy.mongodb_backup_stalled`            |
| StatefulSet adopts the named disk                                | `mongodb.adoptDisk` in `deploy/helm/veyviz-hub/values.yaml` (default OFF)                                             |

`mongodb_backup_mode` picks exactly one mechanism:

- `snapshot` (default) — creates the resource policy, creates nothing under
  `gkebackup.googleapis.com`.
- `gke-backup` — creates the backup plan, enables `gkebackup.googleapis.com`, and
  **does not** create the snapshot resource policy at all, so the two can never both
  run.

## veyviz-staging — tfvars keys

Add to `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`
(and therefore to whatever the generator writes them from):

```json
{
  "mongodb_backup_mode": "snapshot",
  "mongodb_snapshot_schedule_enabled": true,
  "mongodb_snapshot_schedule_start_time": "00:00",
  "mongodb_snapshot_retention_days": 14,
  "mongodb_snapshot_disk_names": [],
  "mongodb_snapshot_disk_zone": "asia-south1-a",
  "mongodb_data_disk_enabled": true,
  "mongodb_data_disk_size_gb": 50,
  "mongodb_data_disk_type": "pd-balanced",
  "mongodb_backup_alert_enabled": true,
  "mongodb_backup_alert_grace_hours": 6,
  "monitoring_notification_channel_ids": []
}
```

Notes:

- `mongodb_snapshot_disk_zone` is **required** here, not optional, because the
  disk is zonal. Set it to the zone the staging cluster is in (staging is zonal per
  the owner's decision, so it equals `cluster_location`). If staging is ever made
  regional this must still name one zone, and the MongoDB pod is then pinned to it.
- `mongodb_snapshot_disk_names` stays empty. The named disk is attached
  automatically; that list is only for retrofitting a disk Terraform does not own.
- `mongodb_data_disk_size_gb` must be `>=` `mongodb.storageSize` in the Helm values
  (both 50 today).
- `monitoring_notification_channel_ids` empty means the alarm opens an incident in
  the Cloud Monitoring console and **notifies nobody**. Supply
  `projects/veyviz-staging/notificationChannels/<id>` once a channel exists.

## veyviz-staging — Helm values

Add to `deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml` under the
existing `mongodb:` block. Fill `diskName` / `zone` from the Terraform output
`mongodb_durability.mongodb_adopt_disk_values` **after the first apply**:

```yaml
mongodb:
  adoptDisk:
    enabled: true
    diskName: veyviz-staging-gke-asia-south1-a-mongodb-data # = <cluster_name>-mongodb-data
    zone: asia-south1-a
    projectId: veyviz-staging
```

Order matters: Terraform apply first (disk exists), then Helm. Helm renders a
`PersistentVolume` named `<namespace>-mongodb-data` pre-bound by `claimRef` to
`data-mongodb-0` in the release namespace, `storageClassName: standard-rwo`,
`persistentVolumeReclaimPolicy: Retain`, `nodeAffinity` on
`topology.gke.io/zone`. Nothing else in the cluster can take that disk.

`mongodb.adoptDisk.enabled=true` with any of `diskName`/`zone`/`projectId` empty
makes `helm template` fail loudly rather than render a broken PV.

## veyviz-product — what production gets

Production keeps its existing live disk. **Do not enable the adopt path there.**

```json
{
  "mongodb_backup_mode": "snapshot",
  "mongodb_snapshot_schedule_enabled": true,
  "mongodb_snapshot_schedule_start_time": "00:00",
  "mongodb_snapshot_retention_days": 14,
  "mongodb_snapshot_disk_names": ["pvc-XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"],
  "mongodb_snapshot_disk_zone": "asia-south1-a",
  "mongodb_data_disk_enabled": false,
  "mongodb_backup_alert_enabled": true,
  "mongodb_backup_alert_grace_hours": 6,
  "monitoring_notification_channel_ids": []
}
```

Helm: leave `mongodb.adoptDisk.enabled` at its default `false`. Say nothing about
it in the production values file.

`mongodb_snapshot_disk_names` is the one value that must be looked up live — the
CSI driver named that disk at bind time:

```
kubectl -n veyviz-product get pvc data-mongodb-0 -o jsonpath='{.spec.volumeName}'
```

`mongodb_snapshot_disk_zone` likewise: production's cluster is regional, so the
zone must be read off the actual disk, not assumed:

```
gcloud compute disks list --project veyviz-product --filter="name~pvc-" --format="table(name,zone)"
```

**Why production is not switched to the named disk:** turning
`mongodb_data_disk_enabled` and `mongodb.adoptDisk.enabled` on for an environment
that already has data does not move the data. The StatefulSet would bind to a
different, empty disk and the product would come up with no alerts, cameras,
sites, users, recordings or legal records while the real disk sat detached. That
retrofit is a snapshot-and-restore migration with a planned outage. The two flags
are deliberately separate and both default off so an upgrade cannot do it by
accident, and the values comment says so in the file.

## Switching production to Option B later

Change only `mongodb_backup_mode` to `"gke-backup"` in the production tfvars;
staging is untouched because the value is per-environment. That apply:

- destroys `google_compute_resource_policy.mongodb_snapshot` and its attachment —
  **no new disk snapshots from that point**;
- keeps every snapshot already taken (deleting a schedule never deletes snapshots,
  and `on_source_disk_delete = KEEP_AUTO_SNAPSHOTS` covers disk deletion);
- enables `gkebackup.googleapis.com` and creates the plan, whose first backup does
  not exist until its cron next fires — so there is a coverage gap between the two,
  not a data deletion;
- leaves the alarm in place; its log filter switches to the GKE Backup shape
  automatically.

Optional keys when in `gke-backup` mode:

```json
{
  "mongodb_gke_backup_cron": "0 1 * * *",
  "mongodb_gke_backup_retain_days": 14,
  "mongodb_gke_backup_delete_lock_days": 0,
  "mongodb_gke_backup_namespaces": ["veyviz-product"]
}
```

Empty `mongodb_gke_backup_namespaces` backs up all namespaces.

## The alarm, and what it cannot see

`google_monitoring_alert_policy.mongodb_backup_stalled` counts backup-creation
audit-log entries into a log-based metric and fires on a 24h rolling count below
one, with `evaluation_missing_data = EVALUATION_MISSING_DATA_ACTIVE`. That last
field is the whole point: a job that never runs emits no failure, so an alert
keyed on failure would have stayed silent through exactly the incident that
prompted this work.

It cannot see:

- **A backup that succeeds but is worthless.** This alarm proves a snapshot
  happened, not that it is restorable. Only a restore drill proves that. A disk
  snapshot cannot be "empty" the way the 5 KB mongodump was — it is the whole
  block device — but it can still be crash-inconsistent in ways only a restore
  finds.
- **A backup that has never once succeeded.** Cloud Monitoring cannot report a
  time series missing if the series never existed. The alarm arms after the first
  successful backup. Confirm the first one by hand.
- **Anything, if `monitoring_notification_channel_ids` is empty.** It opens an
  incident nobody is looking at.

The Cloud Logging filters are derived, not verified against a live project. If
`gcloud logging read '<filter>' --limit 5` returns nothing the day after a
snapshot, override `mongodb_backup_log_filter` rather than assuming the schedule
failed.

## Still not done

- The nightly `mongodb-logical-backup` CronJob and its ~5 KB archives are
  untouched. This work adds a block-level recovery point beside it; it does not
  fix the logical dump.
- No retention lock on `gs://<project>-mongodb-backups`.
- No restore drill. Nothing here has ever been restored.
