# Track C — infra cost execution plan (2026-07-29)

Spec: `docs/superpowers/specs/2026-07-29-cost-fit-program-design.md` §Track C.
Guardrails (binding, cite before touching any workload):
`docs/web-simplification/guardrails/workload-inventory.md`,
`docs/web-simplification/guardrails/notification-delivery-matrix.md`,
`docs/web-simplification/guardrails/external-client-contract-map.md`.

## Goal

Land the infra cost line of the $100–150/month program: proven MongoDB backups
(C0), GMP narrowed to SYSTEM_COMPONENTS (C1), logging under the free tier (C2),
1-hour flow-log confirmation of the hd_ai hairpin (C3), one blue/green rebuild to
a zonal 1× e2-standard-2 public-node cluster (C4), in-cluster Redis replacing
Memorystore (C5). PITR stays on (C7 — decided, no task). CUD is a Product Owner
decision after 30 days of billing export (C8 — no engineering task).

## SUPERSEDING DECISION — 2026-07-30: greenfield on a NEW GCP account, clean start

The Product Owner has decided the product is deployed to a **new GCP account**, and that
**everything starts fresh** — no data migration, no Keycloak user migration, no carried-over
identities. This rewrites this track:

- **C4b (the blue/green rebuild window) is DROPPED.** There is no live cluster to reshape, so
  there is no 3–6 hour downtime, no MongoDB PVC hand-migration, and no tailnet hard cut. The
  target shape (zonal `asia-south1-a`, 1× `e2-standard-2` autoscaling 1→3 for rollout surge,
  **public nodes** so there is no Cloud NAT at all, 50 GiB boot disk) is simply how the new
  account is built on day one. C4a's source work (module, tfvars, validator, runbook) survives
  and becomes the build definition rather than a migration prerequisite.
- **C5 (in-cluster Redis) stops being a cutover** and becomes the initial choice — no Memorystore
  instance is ever created.
- **C0 (backup repair) leaves the critical path but NOT the plan.** It was blocking because a
  migration would have used the dump. With nothing to migrate it is no longer a gate — but the
  same broken nightly job will be deployed into the new account and produce the same 5 KB
  archives, so C0a/C0b still ship, now as part of standing the account up correctly the first
  time.
- **New: C6 — hostname rename.** The new edge is `hub.veyviz.com` (application) and
  `hubingest.veyviz.com` (ingest), replacing `app.veyviz.com` / `ingest.veyviz.com`. See C6
  below; this is new work that did not exist in the original plan.
- **New: fresh-identity consequences.** Because nothing carries over, standing up the account
  includes re-provisioning every tenant, every Keycloak user, and **re-enrolling every device and
  service client** — the connectors and the Pukalakkatt AI runtime authenticate by mutual TLS
  against a certificate authority that will not exist in the new account. That is per-site work,
  not a Terraform line, and it must appear in the runbook.
- **Project id, billing account and Terraform backend are not yet supplied** (Product Owner will
  provide them once implementation and testing are complete). Every task here therefore stays
  `ready:false` for apply, but all of them can be written, validated and rendered against
  placeholder inputs now.

## C6 — hostname rename to hub.veyviz.com / hubingest.veyviz.com (source work, ready)

**Measured spread (2026-07-30):** 243 tracked files reference `app.veyviz.com` or
`ingest.veyviz.com`. Most are docs and stored artifacts. The functional set is roughly 25 files
and is what must change together:

- Terraform: `deploy/terraform/modules/global-edge/{main.tf,variables.tf}`,
  `deploy/terraform/envs/prod/variables.tf`.
- Helm: `values.yaml`, `veyviz-product-premium-shared-cost.yaml`, `values-qa-preonboarding.yaml`,
  `templates/runtime-bundle.yaml`, `templates/runtime-bundle-cost-cell.yaml`.
- Kustomize configmaps: `platform-core/api-gateway-core`, `platform-core/device-identity`,
  `alerts/api-gateway-alerts`.
- Tenant config: `deploy/config/tenants/*.yaml|.tfvars.json`, `deploy/gcp/production-edge-contract.yaml`.
- Services: `services/device-identity/src/device-identity-policy.service.ts` and
  `domain/service-client-lifecycle-owner.service.ts` (device/service-client identity policy —
  read these before editing; a hostname here is an authorization input, not a label).
- Clients: `apps/mobile/src/native/push/nativePushLifecycle.ts`, mobile `EXPO_PUBLIC_API_BASE_URL`
  defaults, and the web e2e specs named as post-deploy gates in `AGENTS.md`
  (`auth-entry.spec.ts`, `prod-matrix.spec.ts`) plus `tools/quality/runtime-slo-security-check.mjs`.

**Also update, or the gates lie:** `AGENTS.md` / `context/RUNBOOK.md` record
`E2E_WEB_BASE_URL=https://app.veyviz.com` and `RUNTIME_BASE_URL` as the canonical live-verification
inputs.

**Sequencing note.** Do this as one mechanical commit across the functional set plus one docs
commit — not file-by-file — so no environment is ever half-renamed. Keycloak issuer URLs and TLS
certificate subject names follow the application hostname; verify both in the rendered chart
before the account is provisioned.

## Constraints

- **Release verdict is `NOT_READY`. Every task below is ready:false.** Every
  apply/roll/deploy step carries an explicit `AUTHORIZATION GATE` and cannot
  proceed without the Product Owner authorizing that specific train.
- Production mutation only via Cloud Build → Terraform → Helm (AGENTS.md). No
  `kubectl` mutation, no gcloud toggles unless a gate explicitly grants a one-off
  exception (C3 does — see task).
- Source/docs edits, `helm template`, `terraform validate`, and node/jest tests
  are safe tonight; they are still ready:false because Track C's deliverables are
  meaningless without their gated deploys, and the binding track scope says so.
- Spec corrections adopted from adversarial review (do NOT follow the spec text
  where it conflicts with this plan): (a) the spec's "remove
  `lifecycle.ignore_changes` on `private_cluster_config` first" instruction is
  wrong for a blue/green rebuild and is deleted — `enable_private_nodes = true`
  is hardcoded at `deploy/terraform/modules/gke-foundation/main.tf:357` and must
  become a variable; ignore_changes only suppresses in-place updates to an
  existing resource and is irrelevant to a new cluster. (b) the in-chart backup
  proofJob must NOT be used as the C0 proof. (c) C1 must keep managed_prometheus
  enabled. (d) step 6 (Standard tier) is dropped. Details in each task.

## Task order and trains

| Plan task                                                                | Spec step | Train                                        | Downtime                        |
| ------------------------------------------------------------------------ | --------- | -------------------------------------------- | ------------------------------- |
| C0a nightly-dump scope fix (chart)                                       | C0        | 1                                            | none (job template only)        |
| C0b real-archive restore proof + backup-size alert                       | C0        | before Train 4, hard gate                    | none                            |
| C1 GMP monitoring_config                                                 | step 1    | 1                                            | none                            |
| C2 logging image roll                                                    | step 2    | 1                                            | none                            |
| C3 flow-log window                                                       | step 3    | standalone, before Track A/B bank on hairpin | none                            |
| C4a rebuild source prerequisites (module + validator + tfvars + runbook) | step 4    | prep for 4                                   | none                            |
| C4b rebuild window execution                                             | step 4    | 4                                            | 3–6 h product + ingest          |
| C5 in-cluster Redis                                                      | step 5    | 5                                            | ~15 min (stated honestly below) |
| — step 6 Standard tier                                                   | dropped   | —                                            | —                               |

Hard sequencing: **C0a must be deployed and have produced at least one real
nightly archive, and C0b's proof must pass on that archive, before C4b starts.**
**Track D6 right-sizing (re-render + parity + fit recompute) must land in a train
before Train 4** — today's rendered requests (2.030 vCPU / 7.312 GiB, workload-
inventory request column) exceed e2-standard-2 allocatable (~1.93 vCPU /
~6.1 GiB before DaemonSets) on BOTH axes; without D6 the rebuilt node cannot
schedule the product at all.

---

## C0a — fix the nightly dump scope (chart source)

**Root cause (verified):** with `mongodb.auth.phase: enforced`
(`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:313`), the
nightly CronJob runs `mongodump --uri "$MONGO_URI"` with BACKUP_URI passed raw
(`deploy/helm/veyviz-hub/templates/mongodb-logical-backup.yaml:66-67`). The
backup user's URI is generated with `authDatabase: admin`
(`veyviz-product-premium-shared-cost.yaml:379-391`), and the actual Secret
Manager payload the CSI mount delivers carries an explicit `/admin` path —
`deploy/terraform/modules/tenant-cell/main.tf:235`:
`mongodb://veyviz_backup:…@${local.mongo_host}:27017/admin?replicaSet=rs0&authSource=admin`.
mongodump treats a database path in the URI as `--db`, so the nightly job dumps
only `admin` — hence the 5 KB archives. The chart's own restore-proof job already strips the
URI pathname before dumping (`mongodb-logical-backup.yaml:187-189`).

**Edit:** in `deploy/helm/veyviz-hub/templates/mongodb-logical-backup.yaml`,
inside the nightly CronJob's `mongodump` init container `{{- if $authManaged }}`
branch (lines 65-67), reuse the proof job's exact strip:

```sh
MONGO_SERVER_URI="$(mongosh --nodb --quiet --eval 'const { readFileSync } = require("fs"); const uri = new URL(readFileSync("/run/secrets/veyviz/BACKUP_URI", "utf8").trim()); uri.pathname = "/"; print(uri.toString())')"
mongodump --uri "$MONGO_SERVER_URI" --archive=/backup/mongodb.archive.gz --gzip
```

(Keep `MONGO_URI` only if something else reads it; in the nightly job nothing
else does, so it can be dropped.) Add a regression assertion to
`tools/deploy/helm-runtime-chart.test.mjs` (the file already references this
template at `:878`): rendered nightly CronJob under enforced auth must contain
`uri.pathname = "/"` in the mongodump init container args, so the raw-URI bug
cannot come back.

**Verify (local, safe):**

```
helm template veyviz-product deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml | grep -A4 'MONGO_SERVER_URI'
node --test tools/deploy/helm-runtime-chart.test.mjs
npx pnpm@9.12.3 run deploy:config:test
```

**AUTHORIZATION GATE (Train 1):** helm upgrade with the digest-pinned chart to
namespace `veyviz-product` (canonical Cloud Build → Helm path). Workload cited:
workload-inventory row 8 (mongodb; the CronJob is part of its row — "the whole
product's durable state"). The change touches only the backup CronJob pod
template; mongod itself does not restart.

**Rollback:** `helm rollback` to the prior revision; the CronJob template
reverts. No data path is touched either way.

**Post-deploy check (read-only):** after the next 20:17 UTC run,
`gcloud storage ls -l gs://veyviz-product-mongodb-backups/ops-backups/mongodb/`
— the new `mongodb.archive.gz` must be orders of magnitude larger than 5.2 KB
(12+ GiB of product state exists; expect at least tens of MiB compressed).

## C0b — restore proof on the REAL nightly archive + backup-size alert

**Explicitly forbidden:** flipping `mongodb.backup.proofJob.enabled`
(`veyviz-product-premium-shared-cost.yaml:441-443`) and calling the result a
proof. That job (template `:169-319`) (a) takes its OWN fresh dump — it never
reads the nightly GCS archive; (b) restores into the PRODUCTION mongod as a
disposable same-server database, not a scratch instance; (c) compares
COLLECTION counts, not document counts (`:270-279`). It would emit
`restore-proof.json` and unblock the rebuild on evidence that says nothing about
the object in the bucket. Do not use it for C0.

**Procedure (operator, after C0a's first good nightly run):**

1. Download the newest real archive (read-only):
   `gcloud storage cp gs://veyviz-product-mongodb-backups/ops-backups/mongodb/<RUN_ID>/mongodb.archive.gz .`
   and its `manifest.json`; verify `sha256sum` matches `archiveSha256`.
2. Scratch mongod, NOT production: locally
   `docker run -d --name c0-proof -p 27018:27017 mongo:7`, then
   `mongorestore --port 27018 --archive=mongodb.archive.gz --gzip`.
3. Count documents per database for all 14 databases in
   `mongodb.backup.restoreDatabases` (`veyviz-product-premium-shared-cost.yaml:425-439`):
   `mongosh --port 27018 --quiet --eval 'db.getMongo().getDBNames().forEach(d => { const s = db.getSiblingDB(d); s.getCollectionNames().forEach(c => print(d + "." + c + " = " + s.getCollection(c).countDocuments())) })'`
4. Pass criteria: every one of the 14 databases present; document counts
   plausible against known product state (e.g. `veyviz_prod_alerts` alert count
   ≥ the 519 Sparemate + 14 KGF alerts already observed; `veyviz_prod_topology`
   has both tenants' cameras). Record the counts in
   `artifacts/ops-proof/` and reference from the release-train evidence.
5. Destroy the scratch container.

**Backup-size alert — must NOT be a GMP workload metric** (C1 narrows GMP
collection; a GMP-based alert would die or, absent()-style, fire forever — the
chart already contains that hazard pattern in
`deploy/helm/veyviz-hub/templates/operations-ledger-observability.yaml:30`
Rules). Build it on GCS system metrics instead: a Cloud Monitoring alert policy
on `storage.googleapis.com/storage/object_count` +
`storage.googleapis.com/storage/total_bytes` for bucket
`veyviz-product-mongodb-backups` (condition: daily byte delta below a floor of
e.g. 10 MiB, or no new object in 26 h). Provision it in Terraform
(`google_monitoring_alert_policy`, new file under the prod env or tenant-cell
module) so it survives the C1 narrowing — GCS metrics are not GMP samples.

**AUTHORIZATION GATE:** the Terraform apply adding the alert policy. The restore
proof itself needs authorization only for the `gcloud storage cp` read of a
production backup object onto an operator machine (data-handling approval, not a
mutation).

**Rollback:** delete the alert policy via Terraform (revert commit + apply).
The proof leaves no production trace.

## C1 — GMP: collect SYSTEM_COMPONENTS only (Terraform ADD)

**Facts (verified):** no `monitoring_config` block exists anywhere in
`deploy/terraform/modules/gke-foundation/main.tf` — the currently billed
components were enabled out-of-band, so this is an ADD and the first plan will
show an in-place cluster update (`monitoring_config` is NOT in the
`lifecycle.ignore_changes` list at `main.tf:418-428`, so it will apply).
**The spec's "nothing reads the billed samples — 0 dashboards/alerts live"
is true only for Cloud Monitoring dashboards/policies** (verified counts in
`artifacts/web-simplification/cost-reduction-plan.md`): the chart itself ships a
GMP `PodMonitoring` (`operations-ledger-observability.yaml:7`) and a
`monitoring.googleapis.com Rules` object with three alert rules (`:30`), both
live in production values (`veyviz-product-premium-shared-cost.yaml:44-63`).

**Edit** in `deploy/terraform/modules/gke-foundation/main.tf`, inside
`google_container_cluster.this` (after `addons_config`, ~line 397):

```hcl
monitoring_config {
  enable_components = ["SYSTEM_COMPONENTS"]

  managed_prometheus {
    enabled = true
  }
}
```

**Do NOT set `managed_prometheus { enabled = false }`.** That would remove the
GMP CRDs and strand the chart's PodMonitoring/Rules objects, failing every
subsequent `helm upgrade`. The ops-ledger scrape keeps billing a small number of
samples; accepted. Narrowing `enable_components` stops the ten billed
Cloud Monitoring component streams (−$35), which is the whole win.

**Verify (local, safe):**

```
terraform fmt -check -recursive deploy/terraform
terraform -chdir=deploy/terraform/envs/prod init -backend=false && terraform -chdir=deploy/terraform/envs/prod validate
```

**AUTHORIZATION GATE (Train 1):** `terraform plan` against
`deploy/terraform/envs/prod/backend-veyviz-product.hcl` with
`deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`; expect
exactly one in-place change on `module.foundation[0].google_container_cluster.this[0]`
(plus C0b's alert policy if carried in the same train). Apply only that plan.

**Rollback:** revert the commit, plan (expect the components list restored),
apply. Reversible in minutes; no workload restart.

## C2 — logging image roll (already-committed interceptor fix)

**Facts (verified):** commit `4a497e13` on this branch removed the unconditional
per-request INFO log in
`services/api-gateway/src/common/request-tracing.interceptor.ts` (now logs only
`statusCode >= 400` and slow requests; `httpRequestDuration` still observed on
every request). Production runs a pre-fix image. This step is genuinely
build+roll only — zero source work remains.

**AUTHORIZATION GATE (Train 1):**

1. Cloud Build the api-gateway image from the release commit; capture the
   `@sha256` digest; sign/SBOM/provenance per the canonical release path.
2. Helm upgrade with only the api-gateway digest changed. Workloads cited:
   workload-inventory rows 2 and 3 (api-gateway-core, api-gateway-alerts — same
   image; both restart). Row 3 is the external alert-ingest surface: schedule
   inside Train 1's window; ingest retries cover the rollout
   (external-client-contract-map §Inbound ingest — two-step signed PUT,
   client-side retry).

**Verify (post-roll):** `node tools/quality/runtime-slo-security-check.mjs`;
Logs Explorer shows request-log volume collapse on healthy traffic while 4xx/5xx
still log.

**Compensating-control honesty:** do not claim metric-based traffic visibility
after this roll. `httpRequestDuration` is observed in-process on every request,
but the ONLY PodMonitoring in the chart is operations-ledger
(`deploy/helm/veyviz-hub/templates/operations-ledger-observability.yaml:7`) —
no collector scrapes the gateway's Prometheus metrics into Cloud Monitoring.
Post-roll visibility on healthy traffic = LB request logs plus the retained
warn/slow lines. Deliberately do NOT add a gateway PodMonitoring as a
"fix": it would add billed GMP samples that C1 exists to remove.

**Rollback:** `helm rollback` to the previous revision (previous digest).

## C3 — 1-hour VPC flow-log window (hd_ai hairpin confirmation)

**Facts (verified):** `google_compute_subnetwork.gke`
(`deploy/terraform/modules/gke-foundation/main.tf:212-231`) has no `log_config`
today. Under the Cloud-Build/Terraform-only production-mutation rule, enable and
disable are TWO authorized applies. A `gcloud compute networks subnets update`
toggle would violate the standing guardrail unless the gate explicitly grants a
one-off exception — this plan requests that exception because a 1-hour
observation window through two full Terraform train cycles is disproportionate,
but the operator must have written PO authorization naming the gcloud commands
before running them. Choose ONE path at the gate:

- **Path A (guardrail-clean, two applies):** add to the subnetwork resource:

  ```hcl
  dynamic "log_config" {
    for_each = var.subnet_flow_logs_enabled ? [1] : []
    content {
      aggregation_interval = "INTERVAL_1_MIN"
      flow_sampling        = 0.5
      metadata             = "INCLUDE_ALL_METADATA"
    }
  }
  ```

  with `variable "subnet_flow_logs_enabled" { type = bool, default = false }` in
  `gke-foundation/variables.tf`, threaded through
  `deploy/terraform/envs/prod/main.tf:13-51` and `variables.tf`. Apply with
  `true`; observe ≥1 h; apply with `false`.

- **Path B (one-off gcloud exception, must be named in the gate):**
  `gcloud compute networks subnets update <subnet> --region=asia-south1 --enable-flow-logs --logging-aggregation-interval=interval-1-min --logging-flow-sampling=0.5`
  then `--no-enable-flow-logs` after the window. Terraform will not fight it:
  the subnetwork's log_config is unmanaged today.

**What to look for:** during a live hd_ai session, flows from the connector's
tailnet-originated traffic egressing through Cloud NAT and re-entering — the
hairpin Track A/B bank on. Save the Logs Explorer query + results to
`artifacts/web-simplification/`.

**AUTHORIZATION GATE:** the chosen path, explicitly. **Rollback:** the disable
half of the same path; flow logs also stop billing the moment they are off.

## C4a — rebuild prerequisites in source (module, tfvars, validator, runbook)

Everything here is source work that MUST be complete and reviewed before the
rebuild window opens. Verified facts driving the edits:

- The module cannot build a zonal cluster: cluster `location = var.region`
  (`gke-foundation/main.tf:335`) and node pool `location = var.region` (`:442`);
  no zone variable exists (`variables.tf:193` region only).
- `enable_private_nodes = true` is hardcoded (`main.tf:356-360`).
  **The spec's "remove `private_cluster_config` from ignore_changes first, else
  silent no-op" (`main.tf:425`) is deleted from this plan** — it is a leftover
  of the abandoned in-place strategy. `ignore_changes` only suppresses updates
  to an EXISTING resource; a new blue/green cluster reads the config block
  as written. The correct prerequisite is a module variable.
- The deploy config gate hard-fails any new topology before Terraform runs:
  `tools/deploy/validate-veyviz-product-greenfield-config.mjs:106-111` pins
  cluster name `veyviz-product-gke-asia-south1`, `:112-117` pins asia-south1,
  `:125-198` pins the exact `{app-e2: e2-standard-4 ×2 zones, rollout-e2}` pool
  set. Its test is `tools/deploy/validate-veyviz-product-greenfield-config.test.mjs`.
  Per CURRENT_TASK precedent, node-pool changes are a 4-place change set:
  tfvars + validator + validator test + runbook.

**Edits:**

1. `deploy/terraform/modules/gke-foundation/variables.tf`: add
   `variable "cluster_location" { type = string, default = null }` (null ⇒ fall
   back to `var.region`, so the existing regional cluster's state is untouched)
   and `variable "enable_private_nodes" { type = bool, default = true }`.
2. `deploy/terraform/modules/gke-foundation/main.tf`:
   - `:335` → `location = coalesce(var.cluster_location, var.region)`
   - `:357` → `enable_private_nodes = var.enable_private_nodes`
   - `:442` → same coalesce for the node pool location.
     Machine type and `disk_size_gb` are already per-pool variables
     (`variables.tf:130-…`), so 1× e2-standard-2 with a 50 GiB boot disk is pure
     tfvars — no module change needed for those.
3. `deploy/terraform/envs/prod/{main.tf,variables.tf}`: thread
   `cluster_location` and `enable_private_nodes` through `module.foundation`
   (`main.tf:13-51`). Blue/green decision (named): the new cluster is a
   **temporary second `module "foundation_green"` instance in the same state**,
   with `create_network = false` reusing the existing VPC/subnet/secondary
   ranges — same-VPC is a hard constraint (Cloud SQL private-IP peering, the
   still-alive Memorystore until C5, and Tailscale all live there). A second
   private-master CIDR clash is avoided because the green cluster is public.
   The old `module.foundation` is not edited, so the blue cluster cannot be
   mutated by accident.
4. New target values in
   `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`:
   green cluster name (e.g. `veyviz-product-gke-asia-south1-a`), zone
   `asia-south1-a`, node_pools `{app-e2: e2-standard-2, disk 50, autoscaling
1→3}` replacing both current pools (the surge role of `rollout-e2` is
   absorbed by the 1→3 autoscaler).
5. `tools/deploy/validate-veyviz-product-greenfield-config.mjs` `:106-198` +
   its `.test.mjs`: update the pinned cluster name, add the zone assertion, and
   replace the exact two-pool set with the single-pool target. The validator
   must pin the END state, and the change lands in the same commit as the tfvars
   so the gate never passes a half-migrated config.
6. `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md`:
   update the node-pool/capacity section (including the rollout-e2 rationale
   paragraph at `:182-197`, which the 1→3 autoscaler now answers).

**Hard prerequisite gate written into the runbook (exit criterion for opening
Train 4):** sum the request column of the rendered chart
(`helm template … -f veyviz-product-premium-shared-cost.yaml`, sum
`resources.requests`) and require CPU ≤ ~1.7 vCPU and memory ≤ ~5 GiB (e2-
standard-2 allocatable minus DaemonSets: kube-proxy, netd, CSI, logging, GMP
collector, Tailscale operator pods). Today's chart fails this on both axes
(2.030 vCPU / 7.312 GiB) — **Track D6 right-sizing plus the web ×2 / iam ×2
replica decisions must land in an earlier train**, then re-render and re-check.
Named escape hatch if memory still misses: e2-highmem-2 (spec-accepted, no
re-litigation).

**Verify (local, safe):**

```
terraform fmt -check -recursive deploy/terraform
terraform -chdir=deploy/terraform/envs/prod init -backend=false && terraform -chdir=deploy/terraform/envs/prod validate
node --test tools/deploy/validate-veyviz-product-greenfield-config.test.mjs
npx pnpm@9.12.3 run deploy:config:test
```

**Rollback:** pure source; revert the commits. Defaults (`cluster_location null`,
`enable_private_nodes true`) mean merging the module change alone produces a
zero-diff plan for the existing cluster — verify that in the gated plan.

## C4b — the rebuild window (blue/green with a tailnet HARD CUT)

**AUTHORIZATION GATE (Train 4): the entire task.** Preconditions checked at the
gate, in writing: C0a deployed + C0b proof passed on a real nightly archive;
D6 fit gate green (C4a exit criterion); Train 1 landed; PO authorization for
3–6 h downtime covering **the app AND camera ingest** (see below); rollback
owner named.

**The ingest plane does not blue/green.** Edge cameras publish to
`veyviz-product-machine-ingress.tail4507f4.ts.net:8554/8883` and vendor
publishers to `veyviz-product-redis-publisher`
(`veyviz-product-premium-shared-cost.yaml:995-1002, 985-993`) — MagicDNS names
bound to the OLD cluster's Tailscale operator. A second cluster cannot hold the
same tailnet hostnames while the old one does (Tailscale renames/rejects).
Workload-inventory row 30: machine-ingress-tcp-gateway is the ONLY ingress for
edge cameras; row 31: redis-publisher-gateway carries all vendor publishing. So
camera ingest, MQTTS telemetry, and vendor Redis publishing are a **hard cut**
with their own step and rollback — and "full smoke before cutover" explicitly
CANNOT include live camera ingest; it is verified only after the tailnet cut.

**Sequence:**

1. **Green up.** Commit C4a's `foundation_green` instantiation. Plan against
   `backend-veyviz-product.hcl`; the plan must show ONLY additions (green
   cluster + pool) and zero changes to blue. Apply.
2. **Green deploy.** Cloud Build digests unchanged (same commit as blue);
   `helm install` the digest-pinned chart into namespace `veyviz-product` on the
   green cluster — with `machineIngress.tailscale.enabled=false` and
   `redisPublisherGateway.tailscale.enabled=false` in a green-overlay values
   file so green does not fight for the tailnet names yet. Memorystore, Cloud
   SQL, and buckets are cluster-external and same-VPC: green reaches them
   as-is (C5 has NOT happened yet — deliberate ordering).
3. **MongoDB migration.** Scale green's writers down (it has no traffic yet);
   take a final on-demand backup run of blue (the C0a-fixed CronJob, triggered
   as a Job); restore that archive into green's fresh mongodb PVC with
   `mongorestore --archive --gzip`; document-count spot check against C0b's
   recorded counts. Blue's PVC is left intact untouched — it IS the rollback.
4. **Green smoke (no ingest).** `node tools/quality/runtime-slo-security-check.mjs`,
   `auth-entry.spec.ts`, `prod-matrix.spec.ts` pointed at green's LB/hosts
   override. Device pass per AGENTS.md.
5. **DNS cutover.** Repoint `app.veyviz.com` / `ingest.veyviz.com` backends
   (global-edge NEGs → green's zones via
   `edge_backend_neg_zones`/`edge_backend_neg_names` tfvars) — Terraform apply.
   Global LB stays; only backends move.
6. **Tailnet hard cut (ingest outage starts).** Helm upgrade blue with
   `machineIngress.tailscale.enabled=false` + gateway tailscale off (releases
   the hostnames), wait for the Tailscale operator to drop the device entries,
   then helm upgrade green with both enabled — same hostnames, same
   `tail4507f4.ts.net` tailnet, same tags. Edge cameras and vendor publishers
   reconnect by MagicDNS without device-side changes. Verify: camera ingest
   resumes (mediamtx publishes), vendor streams flow
   (redis-publisher-bridge forwarding; workload-inventory rows 30-32).
   **Rollback for this step alone:** disable on green, re-enable on blue — the
   old cluster re-registers the hostname and ingest returns to blue.
7. **Full smoke including ingest + live video** (TURN IP is Terraform-owned in
   tenant-cell, cluster-independent — `google_compute_address.turn`,
   `tenant-cell/main.tf:504-514` — so coturn on green binds the same IP;
   workload-inventory row 29, replicas:1: live video blips during pod move).
8. **Soak, then delete blue.** Minimum 24 h soak with green carrying
   everything. Then remove `module.foundation_green`'s blue counterpart by
   flipping which module instance the tfvars keep (end state: one foundation
   module, zonal values), plan showing ONLY blue's cluster/pool destroys, apply.
   `cluster_deletion_protection` must be lowered for blue in that final plan
   only.

**Downtime budget (stated honestly):** app.veyviz.com moves at step 5 with
seconds-to-minutes of LB backend drain; **camera ingest, MQTTS telemetry, and
vendor publishing are down from step 6 start until green's proxies register** —
budget 15–60 min inside the authorized 3–6 h window; SD tiles and camera state
(rows 27-28) are down with them; edge devices buffer per their own firmware, no
product-side replay exists for RTSP.

**Global rollback (any point before step 8):** blue is untouched — DNS back
(step 5 inverse), tailnet back (step 6 inverse), and green is deleted by
reverting its module instance. After step 8 there is no blue; rollback is
restore-from-backup, which is exactly why C0b gates this train.

## C5 — in-cluster Redis replacing Memorystore (Train 5)

**Two lanes, not one.** The chart lane copies the existing
`deploy/helm/veyviz-hub/templates/redis-publisher-gateway.yaml` StatefulSet
pattern (TLS, PVC, NetworkPolicy, SecretProviderClass) into an internal
`redis-core` StatefulSet (no Tailscale block). The consumer lane is
**Terraform**: all eight consumer URLs are Secret Manager values interpolating
`google_redis_instance.main[0]` with a deliberate DB-index partition —
`deploy/terraform/modules/tenant-cell/main.tf:256-265`: alerts /1, analytics /2,
api /0, integrations /3, live-video /4, topology /0, watchlist /1, web-auth on
the auth instance /0 (`:242-244,264`); scheme switched by
`redis_transit_encryption_mode` (`:30`), `auth_enabled = true` on both
instances (`:828,:846`). Rewrite `redis_secret_values` to in-cluster URLs using
the exact precedent one local below —
`redis_publisher_gateway_secret_values` at `:267-269`:
`rediss://default:<random_password>@redis-core.veyviz-product.svc.cluster.local:6379/<same-db-index>`
— preserving every DB index, then destroy `google_redis_instance.main`/`auth`
(gate the destroy behind the existing `redis_mode`/topology variables rather
than deleting resource blocks, so rollback is a variable flip).

**Honest cutover window (~15 min), per consumer, with guardrail citations:**

- **Web sessions drop and in-flight OAuth callbacks fail:** web-auth Redis is
  "critical in production" and queues callbacks while reconnecting
  (`apps/web/lib/auth/auth-redis.ts:13-18`). Users re-login. Workload-inventory
  rows 1, 7.
- **Mobile sign-in fails closed for the window:** AUTH-001 rate-limit buckets
  fail closed by design (context/DECISIONS.md AUTH-001); counters reset after.
- **Live video drops:** live-video /4 holds fencing tokens; sessions re-fence
  and restart. Rows 24-29.
- **Watchlist change stream is lost:** it is transient by contract
  (`MAXLEN ~20000`); external pull-sync clients recover via **410 Gone →
  re-snapshot** (external-client-contract-map §Sync domains, watchlist row) —
  cite this as the recovery path in the operator notice.
- **Realtime alert websocket blips:** `alerts:realtime` pub/sub
  (notification-delivery-matrix §Channels, Realtime row); durable delivery is
  unaffected — the notification outboxes are Mongo, not Redis.

All acceptable as transient per the product invariant (Redis is never the
source of truth), but every line above goes verbatim into the release-train
notice so no one discovers it live.

**Sequence:** deploy StatefulSet (idle) → Terraform apply rewriting the eight
secret values → roll every consumer deployment (they read secrets via CSI at
pod start) → verify (login web+mobile, live stream, watchlist edit projection
loop still reaches alerts per notification-delivery-matrix §projection) →
Terraform apply destroying Memorystore only after 24 h clean.

**AUTHORIZATION GATE (Train 5):** each of the three applies/rolls above.
**Rollback:** before the destroy, flip the secret values back to the
Memorystore URLs (instances still alive) and re-roll consumers — minutes. After
the destroy, rollback is re-provisioning Memorystore (new IP/auth, ~20 min);
schedule the destroy last for exactly this reason.

## Dropped and decided items

- **Step 6 (Standard network tier): DROPPED.** The spec already allows skipping
  when the rebuild is imminent, and the step is not the toggle it reads as:
  the global external LB requires Premium
  (`deploy/terraform/modules/global-edge/main.tf:1052,1066`), and
  `google_compute_address.turn` hardcodes PREMIUM with tier immutable on an
  address (`tenant-cell/main.tf:511`) — Terraform would destroy/recreate the IP
  that carries 100% of live video (workload-inventory row 29, replicas:1). The
  residual scope (NAT only) is not worth a forced TURN IP swap and a
  coordinated `MTX_WEBRTCICESERVERS2` + DNS outage. If the PO overrules,
  scope it explicitly to NAT + the TURN regional IP and schedule the swap as a
  live-video outage with its own gate.
- **C7 (PITR): stays on.** Decided 2026-07-28 in the spec; no task.
- **C8 (CUD): Product Owner decision only**, after 30 days of billing-export
  data post-rebuild; engineering delivers nothing but the billing export
  numbers.
