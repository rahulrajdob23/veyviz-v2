# Handoff — MongoDB scheduled disk snapshots

Terraform side is **done and validated**. What is left is owned by other tasks and is
specified here paste-ready. Nothing below has been applied.

Landed by this task (do not re-do):

- `deploy/terraform/modules/gke-foundation/variables.tf` — five new variables.
- `deploy/terraform/modules/gke-foundation/main.tf` — `google_compute_resource_policy.mongodb_snapshot`
  - `google_compute_disk_resource_policy_attachment.mongodb_snapshot`.
- `deploy/terraform/modules/gke-foundation/outputs.tf` — `mongodb_snapshot_policy_name`,
  `mongodb_snapshot_attached_disks`.
- `deploy/terraform/envs/prod/variables.tf` + `main.tf` — the five variables wired through.

Defaults are all off / empty, so an environment that says nothing renders exactly as before.

---

## 1. Generator change — `tools/deploy/render-greenfield-target-profile.mjs`

Single insertion inside `renderEnvironmentProfile`, in the existing
`Object.assign(tfvars, { ... })` block. Put it directly **after** the
`redis_location_id: config.zone,` line (currently line 840) so the zone-derived
keys stay together.

```js
    // MongoDB is a single-replica StatefulSet on one persistent disk, so losing
    // that disk or its zone loses every service database. The nightly mongodump
    // is logical backup only; this is the block-level half. 00:00 UTC keeps it
    // clear of the 20:17 UTC logical backup, and is one of the six start times
    // Compute Engine accepts for a daily cycle.
    mongodb_snapshot_schedule_enabled: true,
    mongodb_snapshot_schedule_start_time: '00:00',
    mongodb_snapshot_retention_days: 14,
    // The disk is created by the GKE CSI driver when the PVC binds, so its name
    // (pvc-<uuid>) does not exist until after the first apply. Fill this in on
    // the second pass — see section 3.
    mongodb_snapshot_disk_names: [],
    mongodb_snapshot_disk_zone: config.zone,
```

No change to `REQUIRED_FIELDS` / `OPTIONAL_FIELDS` / `deploy/config/environments/veyviz-staging.json`
— every value is either a constant or derived from `config.zone`, which already exists.

Then re-render and re-check:

```bash
npx pnpm@9.12.3 run deploy:profile:render
npx pnpm@9.12.3 run deploy:profile:check
```

## 2. Resulting tfvars keys — `deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json`

**Generated. Do not hand-edit** — `deploy:profile:check` fails on drift. These are the
exact key/values `deploy:profile:render` will append (new keys land at the tail of the
object, then prettier reformats):

```json
  "mongodb_snapshot_schedule_enabled": true,
  "mongodb_snapshot_schedule_start_time": "00:00",
  "mongodb_snapshot_retention_days": 14,
  "mongodb_snapshot_disk_names": [],
  "mongodb_snapshot_disk_zone": "asia-south1-a"
```

Production (`veyviz-product.premium-shared-cost.tfvars.json`) is the generator's BASE and is
**not** touched: it is a regional cluster whose Mongo disk zone is not known from config, and
turning this on for production is a separate owner decision.

## 3. The part Terraform cannot do on its own — attaching the policy to the disk

This is the honest limit of the deliverable.

The PVC's persistent disk is created at runtime by `pd.csi.storage.gke.io`, not by Terraform.
Verified against the driver's own parameter list
(`pkg/parameters/constants.go`, kubernetes-sigs/gcp-compute-persistent-disk-csi-driver@master):
the only StorageClass parameters are `type`, `replication-type`, `disk-encryption-kms-key`,
`labels`, `resource-tags`, `provisioned-iops-on-create`, `provisioned-throughput-on-create`,
`storage-pools`, `enable-confidential-storage`, `use-allowed-disk-topology`, `data-cache-size`,
`data-cache-mode`, `enable-multi-zone-provisioning`. **There is no resource-policy parameter, so
no StorageClass change can attach a snapshot schedule.** Section 4 below stands down that part
of the request.

So after the staging apply, and after the MongoDB PVC has bound:

```bash
# 1. find the CSI disk backing the PVC.
#    volumeClaimTemplate "data" + StatefulSet "mongodb" (values.yaml mongodb.name)
#    + one replica => the PVC is always data-mongodb-0.
kubectl -n veyviz-staging get pvc data-mongodb-0 -o jsonpath='{.spec.volumeName}'
kubectl get pv <volumeName> -o jsonpath='{.spec.csi.volumeHandle}'
# -> projects/veyviz-staging/zones/asia-south1-a/disks/pvc-<uuid>
```

Then **either** (preferred, keeps Terraform the authority):

```jsonc
// deploy/config/environments/... -> generator -> tfvars
"mongodb_snapshot_disk_names": ["pvc-<uuid>"]
```

…which requires the generator line in section 1 to become a real value rather than `[]`.
Simplest shape: add an optional `mongodbSnapshotDiskNames` field to `OPTIONAL_FIELDS` and
`veyviz-staging.json`, emitted as
`mongodb_snapshot_disk_names: config.mongodbSnapshotDiskNames ?? []`.

**Or** (one-off, out of band, and Terraform will not know about it):

```bash
gcloud compute disks add-resource-policies pvc-<uuid> \
  --zone asia-south1-a \
  --resource-policies veyviz-staging-gke-asia-south1-mongodb-daily-snapshot \
  --project veyviz-staging
```

The policy name is `${cluster_name}-mongodb-daily-snapshot`; `terraform output foundation`
exposes it as `mongodb_snapshot_policy_name`.

Verify the schedule is actually attached and firing — an unattached policy is silent:

```bash
gcloud compute disks describe pvc-<uuid> --zone asia-south1-a --format='value(resourcePolicies)'
gcloud compute snapshots list --filter='sourceDisk~pvc-<uuid>' --limit 5
```

`terraform output foundation` also carries `mongodb_snapshot_attached_disks`; while it is `[]`
the schedule exists and protects nothing.

## 4. Helm / StorageClass — no change required, one optional hardening

`deploy/helm/veyviz-hub/values.yaml:488` sets `mongodb.storageClassName: standard-rwo`
(consumed at `templates/mongodb.yaml:215`). As established in section 3, no StorageClass
parameter can attach a snapshot schedule, so **this file does not need to change for this
task.** (`templates/mongodb.yaml` is uncommitted-modified by another task in flight; that
change is not related to snapshots and this section is against committed HEAD.)

Optional, separate decision, owned by whoever owns the Helm chart: GKE's built-in
`standard-rwo` has `reclaimPolicy: Delete`, so deleting the MongoDB PVC deletes the disk. The
snapshot policy is declared with `on_source_disk_delete = "KEEP_AUTO_SNAPSHOTS"` so the
snapshots survive that, but the disk does not. A custom StorageClass with
`reclaimPolicy: Retain` would keep it — and would only apply to newly created PVCs, never to
the one already bound.

## 5. Not covered by this task

- The nightly `mongodump` CronJob at `17 20 * * *` still dumps only the admin database
  (~5 KB archives). Block snapshots do not fix that; it is a separate defect.
- No restore has been proven from either mechanism. A snapshot that has never been restored
  is a claim, not a backup.
