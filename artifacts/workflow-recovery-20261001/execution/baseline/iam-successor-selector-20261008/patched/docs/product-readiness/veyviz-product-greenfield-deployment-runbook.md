> **SUPERSEDED IN PART — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer true: the day-one cluster shape under "Right-sized starting capacity" — public nodes
> with `enable_private_nodes = false` and `create_cloud_nat = false` — because the decided end
> state reserves a fourth fixed public IPv4 address for a manual Cloud NAT that stays. The
> expected-but-unverified public-node ingress note below is superseded with it. Do not build a
> project from this document's networking settings until they are rewritten; the rest of the
> staged deployment sequence still applies.

# Veyviz Product Greenfield Deployment Runbook

Status: operator-controlled staged deployment for the dedicated `veyviz-product`
project. This runbook does not itself authorize a rollout. Obtain the release
approval and operator-owned credentials before using `-Execute`.

## Default approved target

- Project: `veyviz-product`
- Region: `asia-south1`
- Cluster: `veyviz-product-gke-asia-south1`
- Namespace and Helm release: `veyviz-product`
- Terraform backend: `deploy/terraform/envs/prod/backend-veyviz-product.hcl`
- Terraform inputs: `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`
- Product values: `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`
- Artifact Registry: `asia-south1-docker.pkg.dev/veyviz-product/veyviz`
- Default application: `https://hub.veyviz.com`
- Default ingest: `https://hubingest.veyviz.com`

The default profile remains fixed to the approved production target. A new GCP
project must use a generated, hash-bound target profile; command-line project
overrides are not accepted. The orchestrator uses Terraform for project,
state, IAM, DNS, edge, and cluster resources, Cloud Build for first-party and
approved external images, and Helm for cluster runtime mutation. No `kubectl`
mutation, local image push, or local Docker build is part of this lane.
No `kubectl` mutation is permitted. No local Docker command is run.

## Portable target generation

The source repository is
`https://github.com/accumenbridge/veyviz-mobile-app-v1.git`. Create a non-secret
input outside Git and render the complete target profile outside Git:

```json
{
  "projectId": "customer-vision-prod",
  "projectName": "Customer Vision Production",
  "billingAccountId": "ABCDEF-123456-7890AB",
  "organizationId": "123456789012",
  "region": "us-central1",
  "zone": "us-central1-a",
  "baseDomain": "vision.example.org",
  "managedZone": "vision-prod",
  "operatorIamMember": "group:platform@example.org",
  "tailnetDomain": "tailcustomer.ts.net"
}
```

Use exactly one of `organizationId` or `folderId`. `zone` is optional and
defaults to `<region>-a`; it must name a zone inside `region`, and it is the
single zone the cluster and its node pool are built in. The renderer rejects
secret fields and repository-local output, derives bounded GCP/Kubernetes names,
and generates `project-bootstrap.tfvars.json`, backend configuration, production
Terraform inputs, Helm values, and a SHA-256-bound `target-profile.json`.

The rendered Terraform inputs always carry the day-one cluster shape described
under "Right-sized starting capacity", not the shape of the approved
`veyviz-product` source profile they are derived from. `--validate-profile`
re-checks that shape after the hash check, so a hand-assembled profile cannot
reintroduce a regional two-pool private-node cluster even if its artifact hashes
are recomputed.

```powershell
node tools/deploy/render-greenfield-target-profile.mjs ^
  --config C:\secure\customer-greenfield.json ^
  --output C:\secure\customer-greenfield-rendered

node tools/deploy/render-greenfield-target-profile.mjs ^
  --validate-profile C:\secure\customer-greenfield-rendered\target-profile.json
```

Pass `-TargetProfilePath` to every preview/execute invocation. If the project
does not exist, first run the `BootstrapProject` Plan and ApplyApprovedPlan
phase. It creates the billing-linked project and enables only the APIs needed
to create the remote state bucket. Continue with `BootstrapState`, then the
normal phases.

The initiating identity is the only unavoidable seed authority: it needs
Application Default Credentials or Workload Identity, project-creator on the
selected organization/folder, billing-user on the billing account, and Service
Usage/Cloud Resource Manager access in its quota project. Those permissions
cannot be created from inside a project that does not yet exist. Product
runtime resources require no console patching.

Terraform creates the Cloud DNS zone and product records for generated
profiles. If the base domain is registered or parent-hosted outside the target
project, its owner must delegate the generated zone's name servers once. That
is an external domain-authority prerequisite, not a product-runtime mutation.

## Committed environments (`-EnvironmentName`)

`-TargetProfilePath` is for a brand-new GCP account handed a rendered pack
outside Git. Environments that live in this repository are selected the other
way, with `-EnvironmentName`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\deploy\invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase All -EnvironmentName veyviz-staging -DryRun -PrivateConfigPath $privateConfig
```

The name is the file stem of `deploy/config/environments/<name>.json`, the same
~10-line input that `tools/deploy/render-greenfield-target-profile.mjs
--environments` renders into the three tracked deployment inputs. Passing both
`-EnvironmentName` and `-TargetProfilePath` is refused: they name the target two
different ways.

Every name is derived from that input exactly as the renderer derives it, so no
second copy can drift:

| Value                     | Derivation                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| project/namespace/release | `gcpProjectId`                                                                                 |
| cluster                   | `<project>-gke-<region>`                                                                       |
| registry                  | `<region>-docker.pkg.dev/<project>/<artifactRegistryRepository>` (default repo `veyviz`)       |
| state bucket              | `veyviz-tfstate-<project>`                                                                     |
| backend                   | `deploy/terraform/envs/prod/backend-<project>.hcl`                                             |
| Terraform inputs          | `deploy/config/tenants/<project>.<profile>.tfvars.json`                                        |
| Helm values               | `deploy/helm/veyviz-hub/<project>-<profile>.yaml`                                              |
| secret prefix             | `<project>-<isolationTier>` (default tier `premium-cell`)                                      |
| app/ingest host           | `hubDomain` / `ingestDomain`                                                                   |
| DNS zone                  | longest shared label suffix of those two hostnames                                             |
| release identity          | `<project>-release-build`, `<project>-cloudbuild-release-source`, `<project>-release-evidence` |

Preflight for an environment run does **not** call
`validate-veyviz-product-greenfield-config.mjs` — that validator hard-codes
`veyviz-product` and would check the wrong project. It runs
`render-greenfield-target-profile.mjs --environments --check --env <name>`
instead, so a hand-edited backend, tfvars, or Helm values file fails Preflight
rather than being deployed.

## Pinning credentials (`-GoogleCredentialsPath`)

Terraform authenticates with **Application Default Credentials**, not the
`gcloud` active configuration. `gcloud config get-value project` agreeing with
the target therefore proves nothing, and an operator following this runbook
literally can apply a staging plan with production credentials.

Pass `-GoogleCredentialsPath` with a service-account key file for the target.
The script resolves it, refuses to continue unless its `project_id` equals the
resolved target project, and sets `GOOGLE_APPLICATION_CREDENTIALS` for the life
of the run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\deploy\invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Foundation -EnvironmentName veyviz-staging `
  -GoogleCredentialsPath C:\secure\veyviz-staging-deployer.json `
  -PrivateConfigPath $privateConfig -Execute
```

Omitting it with `-Execute` is allowed — workload identity federation
legitimately has no key file — but the run prints a warning naming the resolved
target project. Confirm the ambient credentials belong to that project before
approving or applying any plan. Keep the key file outside Git.

## MongoDB backups (`-ConfirmBackupMode`)

MongoDB is a single-replica StatefulSet on one persistent disk. Losing that disk
or its zone loses every service database — alerts, cameras, sites, topology,
recordings, users, legal records. The nightly `mongodb-logical-backup` CronJob is
the logical half; this is the block-level half.

`mongodb_backup_mode` in the target's tfvars picks **exactly one** mechanism:

| Mode                 | What Terraform creates                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `snapshot` (default) | A daily Compute Engine snapshot schedule attached to the MongoDB disk. Nothing under Backup for GKE.     |
| `gke-backup`         | A Backup for GKE plan, and enables `gkebackup.googleapis.com`. **No** disk snapshot schedule is created. |

The `Foundation` phase prints the configured mode in plain words before it plans
anything. It reads the value from the target's own tfvars, so the notice cannot
disagree with what is applied.

An `-Execute` run of `Foundation` will not proceed until the operator confirms
that mode:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\deploy\invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Foundation -EnvironmentName veyviz-staging `
  -ConfirmBackupMode snapshot `
  -PrivateConfigPath $privateConfig -Execute
```

- `-ConfirmBackupMode` must equal the configured mode. A disagreement stops the
  run and names both values; nothing is applied.
- Without the flag, the script prompts at the console.
- With no interactive console — CI, a scheduled run, anything with redirected
  input — it **refuses**. Silence is not consent and there is no default answer.
- `-DryRun` prints the notice and never waits for input.

### Switching a live environment between the two modes

Change `mongodb_backup_mode` in that environment's input, re-render the profile,
then apply. Switching is not free:

- Moving to `gke-backup` **destroys the snapshot schedule**, so no new disk
  snapshots are taken from that moment. Snapshots already taken are kept.
- Moving to `snapshot` leaves existing GKE backups in place but takes no new disk
  snapshot until the schedule's next daily window.
- Either way there is a **coverage gap of up to a day**, not data deletion.
- The backups-stopped alert notifies nobody until
  `monitoring_notification_channel_ids` names a real Cloud Monitoring channel. It
  also cannot fire before the first successful backup exists, so confirm that
  first one by hand.

### Who receives the backups-stopped alarm

Set it per environment, in the environment input, not in the generated tfvars:

| Where                                             | Key                                   | Today                                           |
| ------------------------------------------------- | ------------------------------------- | ----------------------------------------------- |
| `deploy/config/environments/<env>.json`           | `infrastructureAlertEmail`            | `veyviz-staging`: `product.services@veyviz.com` |
| generated `<env>.premium-shared-cost.tfvars.json` | `monitoring_notification_email`       | rendered from the key above - never hand-edit   |
| any target, for an existing channel               | `monitoring_notification_channel_ids` | empty everywhere                                |

Terraform creates the Cloud Monitoring email channel from
`monitoring_notification_email`. A `check` block
(`deploy/terraform/modules/gke-foundation/main.tf`, `mongodb_backup_alert_reaches_someone`)
**warns on every plan and apply** when neither is set - deliberately a warning and
not an error, so an environment already in that state can still run Terraform to
fix it. Read the plan output; do not scroll past it.

**`veyviz-product` sets neither today**, so its backups-stopped alarm opens an
incident in the Cloud Monitoring console and wakes nobody. That is an owner
decision (which address), not a code change: add `infrastructureAlertEmail` to a
production environment input and re-render. This is the mechanism that would have
caught a 5 KB nightly archive instead of it going unnoticed for twelve days.

### The named data disk is a migration, not a flag

`mongodb_data_disk_enabled` (Terraform) and `mongodb.adoptDisk.enabled` (Helm)
must be set together, and the rendered environment profile sets both. They bind
the StatefulSet to a Terraform-owned disk named `<cluster_name>-mongodb-data`, so
the snapshot schedule can attach at create time instead of waiting for a
CSI-minted `pvc-<uuid>` name that does not exist until after the first apply.

**Both are off for `veyviz-product` and must stay off.** Turning them on for an
environment that already holds data does **not** move the data: the StatefulSet
binds to a different, **empty** disk and the product comes up with no alerts,
cameras, sites, users, recordings or legal records, while the real disk sits
detached. Retrofitting an existing environment is a snapshot-and-restore
migration with a planned outage. They are safe only on a first install into an
empty namespace.

Order within a first install: `terraform apply` first, so the disk exists, then
Helm. Helm renders a pre-bound `PersistentVolume` over that disk with
`persistentVolumeReclaimPolicy: Retain`, and fails loudly rather than rendering a
broken volume if the disk name, zone or project is missing.

## Prerequisites

1. Confirm the branch/commit and rollout approval.
2. Authenticate `gcloud` and Terraform as the approved operator for
   `veyviz-product`. Billing, Service Usage, Cloud Resource Manager, IAM, and
   Cloud Storage must be usable before state bootstrap; the orchestrator does
   not bypass project bootstrap policy with direct service mutation.
3. Install `terraform`, `gcloud`, `node`, and `helm` locally. A local Docker
   daemon is neither required nor permitted for this production workflow.
4. Confirm the vendored Tailscale dependency exists under
   `deploy/helm/tailscale-operator/charts/` and matches `Chart.lock`.
5. Prepare the private JSON below outside the repository. Restrict its local
   filesystem permissions to the operator account. Do not commit it, attach it
   to tickets, or place it in the run artifact directory.

The Terraform state bootstrap uses an explicit local backend outside every Git
worktree. By default it is retained under the operator's Local Application Data
`Veyviz/bootstrap-authority/<project>/terraform.tfstate`; a protected location
can be supplied with `-BootstrapAuthorityStatePath`. Never place this authority
state in Git, delete it during worktree cleanup, or delete the protected remote
state bucket as rollback.

## Private input

Use this shape with real values only in the private file. The shown values are
rejected placeholders, not credentials.

**The `veyviz-product-premium-cell-` prefix below is the default approved
target's prefix, not a constant.** The script builds every accepted Secret
Manager name from the resolved target's `secret_prefix`
(`<project>-<isolationTier>`, e.g. `veyviz-staging-premium-cell` for
`-EnvironmentName veyviz-staging`, or the `secretPrefix` field of a rendered
`target-profile.json`). Copying the names below verbatim onto another target
fails with `Private config contains unsupported runtime secret names`. Read the
prefix off the target's `.tfvars.json` (`secret_prefix`) and substitute it in
every key in this section, required and optional alike.

```json
{
  "tailscale": {
    "clientId": "<required>",
    "clientSecret": "<required>"
  },
  "runtimeSecretValueOverrides": {
    "veyviz-product-premium-cell-alerts-aisensy-api-campaign-key": "<required>",
    "veyviz-product-premium-cell-alerts-smtp-password": "<required>",
    "veyviz-product-premium-cell-keycloak-smtp-password": "<required>",
    "veyviz-product-premium-cell-reports-smtp-pass": "<required>",
    "veyviz-product-premium-cell-reports-smtp-user": "<required>"
  },
  "runtimeSecretValueOverrideVersions": {
    "veyviz-product-premium-cell-alerts-aisensy-api-campaign-key": 1,
    "veyviz-product-premium-cell-alerts-smtp-password": 1,
    "veyviz-product-premium-cell-keycloak-smtp-password": 1,
    "veyviz-product-premium-cell-reports-smtp-pass": 1,
    "veyviz-product-premium-cell-reports-smtp-user": 1,
    "veyviz-product-premium-cell-tailscale-oauth-client-id": 1,
    "veyviz-product-premium-cell-tailscale-oauth-client-secret": 1
  }
}
```

The deployment runner also accepts the existing flat private file at
`C:\Users\rahul\.codex\secrets\veyviz-product-runtime-secret-overrides.json`.
Its provider keys use the exact Secret Manager names above, and its Tailscale
keys are `_tailscaleOAuthClientId` and `_tailscaleOAuthClientSecret`. Keep the
file outside Git in either format; do not duplicate real values into the
runbook or shell history.

The seven active values above must be non-empty strings. The script validates
names and presence without printing values. It maps the two private Tailscale
fields to their dedicated Secret Manager names and passes all operator values
only through process-scoped sensitive Terraform variables, which are removed
in a `finally` block. Helm receives only Secret Manager references, a Workload
Identity service-account annotation, and a CSI volume definition. No OAuth
payload enters Helm values or Helm release metadata. Do not print the file,
enable PowerShell command tracing, or capture the process environment.

These keys are optional and must be supplied only when their feature/provider
is explicitly enabled:

- `veyviz-product-premium-cell-alerts-twilio-auth-token`: only when Twilio is
  selected instead of AiSensy.
- `veyviz-product-premium-cell-forensics-processor-bearer-token`: a shared
  bearer credential created with the external Forensics processor operator and
  configured on both systems. It is not a GCP-generated or subscription key.
- `veyviz-product-premium-cell-reports-summary-llm-api-key`: only when the
  report-summary LLM feature is enabled.

The current greenfield profile uses AiSensy and leaves Twilio, the live
Forensics processor, and report-summary LLM disabled. Their Secret Manager
versions are therefore not required or rendered, and no fake sentinel is used.

Terraform publishes supplied operator-owned provider and Tailscale values with
the Google provider's write-only `secret_data_wo` field. Provider payloads
therefore do not enter the Terraform plan or state.
`runtimeSecretValueOverrideVersions` is optional on the first deployment and
defaults each supplied secret to version counter `1`. To rotate one
operator-owned value later, replace only that value in the private file and
increment only its matching counter. Reusing the same counter is intentionally
a no-op; decrementing a counter is rejected.

The Tailscale OAuth client must be authorized in tailnet
`tail4507f4.ts.net` for these tags:

- `tag:veyviz-k8s-operator`
- `tag:veyviz-k8s-prod-proxy`
- `tag:veyviz-redis-publisher-prod`
- `tag:veyviz-machine-ingress-prod`

The Helm chart requests only those declared tags. If the tailnet policy does
not allow the OAuth client to create them, the runtime phase must fail instead
of weakening the tags or publishing machine ingress to the public Internet.

## Right-sized starting capacity

A new project is built with **one** node pool:

- `app-e2`, one `e2-standard-2` node in a single zone (`zone`, default
  `<region>-a`), autoscaling from one to three nodes, 50 GB balanced boot disk;
- **public nodes and no Cloud NAT.** `enable_private_nodes = false` and
  `create_cloud_nat = false` in the rendered Terraform inputs.

Both settings are emitted by `render-greenfield-target-profile.mjs` and
re-checked by `--validate-profile`.

### Why one pool, and why the old two-pool shape is not copied

The approved `veyviz-product` source profile these inputs are derived from runs
a _regional_ `app-e2` pool of `e2-standard-4` on total autoscaling one-to-six,
plus a fixed single-zone `e2-standard-2` `rollout-e2` pool. That second pool was
not decoration: the one-node deployment proof showed the steady-state workload
fitted a single node but an atomic Helm rollout could not reliably schedule
replacement pods, so a permanently warm node was added to absorb the surge.

The 1-to-3 autoscaler is the answer to that same problem, bought by the minute
instead of by the month. The surge node exists during a rollout and is removed
afterwards, so the rollout role survives while the standing cost does not. That
is the only reason `rollout-e2` is absent; do not read its removal as a claim
that rollout headroom stopped mattering.

Note the autoscaler style changes with the pool count. A regional pool spanning
two zones must use `total_min/total_max_node_count`, because per-zone
`min_node_count = 1` would hold one node _per zone_. A single-zone pool uses
per-location `min_node_count` / `max_node_count` instead. The module rejects
configurations that set both.

Cloud NAT is not gated on private nodes. `google_compute_router.nat` and
`google_compute_router_nat.nat` are created whenever the module creates the VPC,
which a new project always does. Setting `enable_private_nodes = false` alone
therefore leaves the NAT gateway standing and billed. `create_cloud_nat = false`
is what removes it, and it is the single most likely way for a new project to
quietly reproduce the measured NAT line. Confirm on the first plan that no
consumer needs NAT egress rather than assuming it: Cloud SQL reaches the cluster
over private-service-access peering, not NAT.

The VPC is custom-mode, so it ships with no default allow-ingress rules and
public node IPs stay ingress-denied unless something opens them. GKE adds its
own `gke-*` rules for node-to-node traffic, health checks and control-plane
webhooks. **Those have not been enumerated against a live public-node cluster.**
Treat "public nodes are ingress-safe by default" as expected-but-unverified and
check the effective firewall set before the first site is cut over.

### Fit gate — exit criterion for the first `helm install`

Sum the request column of the rendered chart and require it to fit the single
node before the first install:

```powershell
helm template <release> deploy/helm/veyviz-hub -f <target helm-values.yaml>
node tools/deploy/check-greenfield-node-capacity.mjs --summary
```

**`check-greenfield-node-capacity.mjs` is still budgeted for `e2-standard-4`**
(3920 millicores / 13273 MiB allocatable, product budget 2130 millicores /
10625 MiB). It will report `fits: true` for a node this shape does not have.
Until its budget is re-based, read the gate as: CPU requests at or below
**~1700 millicores** and memory at or below **~5 GiB** — `e2-standard-2`
allocatable (~1930 millicores / ~6.1 GiB) minus the DaemonSet set (kube-proxy,
netd, CSI, logging, GMP collector, Tailscale operator). No rollout headroom is
subtracted, because the 1-to-3 autoscaler supplies it.

The chart does not pass this today. Measured on the current tree, 34 workloads:

```
budget:  cpuM 2130   memoryMi 10625
product: cpuM 2130   memoryMi  7808
fits:    true        exit 0
```

That `fits: true` is an **exact 2130-of-2130 tie against the `e2-standard-4`
budget**: zero millicores of headroom. Against the `e2-standard-2` this profile
actually provisions it misses on both axes. Right-sizing plus the web and IAM
replica decisions must land first; then re-render and re-check. If memory still
misses after that, `e2-highmem-2` is the accepted escape hatch — the profile
validator allows it. A fresh project does not change this arithmetic. It only
moves the moment it bites from "the rollout fails" to "the first install fails".

Re-run the gate after every resource or replica change. Because the CPU total is
an exact tie, **any** request increase anywhere fails the gate — raising
`signaling` from 10m to 75m was tried and rejected for exactly this reason.

### Reports service: one replica by cost, and why there is no render worker

`reports-service` renders `replicas: 1` and declares no HPA. **The reason is cost,
not safety.** It used to be safety, and every file that said so has been
corrected — the pod annotation is now
`reports.veyviz.com/replica-policy: one-replica-by-cost`, and
`deploy/k8s/base/reports/README.md` carries the mechanism.

A second replica is safe now: the scheduling tick is claimed by an atomic upsert
against the unique index `report_scheduled_tick_tenant_key_unique` on
`{ tenantId, tickKey }` in `report_scheduled_ticks`, so the loser of the race
fails on duplicate key instead of running a second report; email delivery was
already claimed in `notification_delivery_jobs` by `claimToken`/`claimExpiresAt`.
Both are tenant-scoped unique indexes.

Deploy-time consequences:

- `report_scheduled_ticks` is a **new collection**. Nothing to migrate, nothing to
  backfill. The service awaits `createIndexes()` on it before its first claim —
  the index _is_ the lock, so a fresh install must not tick before it exists.
- The reports Mongo user must be able to create indexes on its own database. It
  already can; `TenantIndexMaintenanceService` does so at boot today.
- Adding an HPA for reports is now a **spend decision for the owner**, not a code
  blocker. It is not declared in any environment values file, and declaring one
  would change production.

**The PDF render worker is not implemented and no chart resource exists for it.**
Do not look for one. Rendering runs in-process in the scheduler pod via headless
Chromium (`REPORT_RENDERER` unset resolves to `html_playwright`). Moving it out
cannot be done by deployment YAML: the delivery-job queue is _downstream_ of the
render — a `notification_delivery_jobs` row is only created after the PDF already
exists and is base64'd into the job payload — so a worker consuming that queue
would find finished PDFs to email, never work to render. Splitting it needs a
service-logic change plus a new governed internal command. The design, the sizing
(request 250m/512Mi, limit 1000m/1Gi, `minReplicas: 1` — scale-to-zero is not
reachable here) and the evidence are in `handoff-render-workers.md`.

Two things follow for capacity planning. First, **there is no room for it today**:
250m against a 2130-of-2130 tie is 315m over budget, so the split cannot ship
without resizing the node or the scheduler giving back CPU. Second, the highest
value change in that area needs no new workload at all — `renderReportPdf` has no
timeout on `chromium.launch()`, `page.setContent()` or `page.pdf()`, so a hung
Chromium wedges the scheduler indefinitely.

### Standing risks of the one-node shape

Zonal means a zone outage is a product outage; there is no second zone to
reschedule into and no regional control plane. HPA scale-up above what one
`e2-standard-2` holds forces the autoscaler to add a node, so scale-up latency
is node-provisioning latency, not pod-scheduling latency. Failure of the single
application node interrupts stateful and single-replica workloads until GKE
recreates capacity. Raise the pool minimum to two only when the business
requires immediate application-node failure continuity.

`reports-service` remains one replica because its scheduled-report coordinator
does not yet use a distributed lock. Its delivery outbox remains durable, but
allowing HPA to create multiple schedulers could duplicate report generation.

Workload HPA targets are 65 percent CPU and 70 percent memory with a ten-minute
scale-down stabilization window. VPA is recommendation-only for most workloads
so the initial release collects real demand before changing requests. Review
seven-day and thirty-day utilization before purchasing commitments or increasing
the baseline.

### Flipping private/public later

`private_cluster_config` is listed in the cluster resource's
`lifecycle.ignore_changes`. That suppresses **updates only** — a cluster created
fresh reads the block as written, so the day-one public-node choice applies
correctly. Changing an existing cluster between private and public is a silent
no-op until that entry is removed.

## Turning off a service this deployment does not need

Two services can be switched off entirely: **Forensics** and **Operations
Ledger**. Off means not deployed — no Deployment, Service, ConfigMap,
ServiceAccount, SecretProviderClass, NetworkPolicy, migration Job or monitoring
object is created. Both are on by default, so an existing deployment that
changes nothing keeps behaving exactly as it does today.

Add this to your Helm values file (for the approved production target that is
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`):

```yaml
forensics:
  enabled: false

operationsLedger:
  enabled: false
```

Then deploy the chart the normal way. Check what will happen first:

```powershell
helm diff upgrade veyviz-product deploy/helm/veyviz-hub -n veyviz-product `
  -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
```

To switch a service back on, set the value back to `true` and upgrade again.
Nothing else has to change and no data is lost by the switch itself: Operations
Ledger keeps its MongoDB collections, and Forensics keeps its PostgreSQL
database on the shared Cloud SQL instance.

### Read this before you expect a lower bill

**Switching these off does not reduce the monthly cost of the cluster.** The
cluster is billed per node, and the two nodes are already the smallest the
profile allows. The three pods involved request 85 millicores and 256 MiB in
total, against a node floor of 6000 millicores and 24 GiB that is paid for
whether or not the pods run. Removing them empties no node, so no node is
removed, so nothing is saved. The real saving would come from removing a node,
and 85 millicores is nowhere near a node.

The infrastructure behind these two services is also close to free. Neither has
a dedicated database server: Forensics uses a database on the shared Cloud SQL
instance and Operations Ledger uses MongoDB inside the cluster. The
`veyviz-product-forensics` bucket is empty. What is left is eight Secret Manager
secrets and five service accounts, worth roughly fifty cents a month.

The honest reasons to switch a service off are operational, not financial:
fewer moving parts, fewer things to patch, a smaller attack surface, and a
shorter Helm rollout. If the goal is a smaller bill, look at node count and
storage instead.

### What stops working

Turn **Forensics** off and the API Gateway stops registering the forensics
routes altogether. These four return `404 Not Found`, which is the correct
answer for a feature that is not installed:

- `POST /api/forensics/searches`
- `GET /api/forensics/searches/:id`
- `POST /api/forensics/webhook`
- `POST /api/forensics/callbacks/search-results`

Nothing else calls Forensics, so nothing else changes. Note that on the current
production profile Forensics is already inert: `forensics-processor-enabled` is
`false` in the values file, and `services/forensics/src/domains/forensics/forensics.service.ts`
refuses every search with `503` before writing anything. Switching it off removes
pods that already do no work.

Turn **Operations Ledger** off and the routes under `/api/operations-ledger/*`
stay registered — they share a route bundle with Analytics and LNPR, which are
still running — but the service behind them is gone. They return `503 Service
Unavailable` with a `Retry-After` header, which tells the caller honestly that
the feature is temporarily unreachable rather than pretending the request was
malformed or that the gateway broke. Two background paths also stop feeding it,
both silently and neither one failing the request that triggered them:

- analytics line and polygon measurements are no longer forwarded to the ledger;
- LNPR visit-decision effects (`POST /api/lpr/visit-sessions/:id/decision`) fail
  with the same `503`, because that owner deliberately marks the effect pending
  and re-raises so the work can be replayed once the ledger returns.

Nothing writes to the ledger while it is off, so nothing is silently lost — but
nothing is backfilled either. Ledger reports for the period it was off will have
no data for that period.

### Terraform is not switched off by these flags, on purpose

`forensics.enabled` and `operationsLedger.enabled` are Helm values. They control
what runs in the cluster; they do not delete cloud resources. The cloud
resources for these two services are declared by name in
`deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json`:

- `bucket_names`: `veyviz-product-forensics`
- `workload_service_accounts`: `forensics-service`,
  `forensics-dependency-facade`, `secret-materializer-forensics`,
  `operations-ledger-service`, `operations-ledger-migration`
- `cloud_sql_client_service_accounts`: `forensics-service`
- `secret_names`: five `…-forensics-…` secrets and three
  `…-operations-ledger-…` / `…-mongodb-…-operations-ledger-…` secrets

They were left in place deliberately. Removing them is a destructive Terraform
change that saves about fifty cents a month, and
`tools/deploy/validate-veyviz-product-greenfield-config.mjs` requires several of
them to be present, so a naive edit fails the configuration gate before
Terraform ever runs. If you nonetheless want them gone, the manual sequence is:
delete the names from the tfvars lists, delete the matching requirements from
that validator and its test, run `pnpm run deploy:config:test`, review the
Terraform plan, and only then apply. Expect the plan to destroy secret versions,
which is exactly the class of change this runbook tells you not to apply
casually.

## Preview

The script defaults to dry run. `-DryRun` makes that intent explicit:

```powershell
$privateConfig = 'C:\secure\veyviz-product-greenfield.private.json'
$runId = '20260714T120000Z'

powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase All `
  -RunId $runId `
  -PrivateConfigPath $privateConfig `
  -DryRun
```

Review the resolved target, stage order, plan paths, Cloud Build substitutions,
and Helm value order. A preview never calls the cloud or cluster tools.

## Execute

`-Phase All` is preview-only. Execute exactly one phase per invocation so each
Terraform plan can be reviewed and approved before its matching apply, and so
DNS evidence remains explicit. Reuse the previewed `RunId` throughout.

### STOP: read the cluster and node-pool actions before every `ApplyApprovedPlan`

This is a hard stop on every Terraform phase, not advice, and it applies to
staging and to production alike. "Plan, review, and apply" below means _read
these two lines of the plan_, every time.

Each `Plan` run now runs `tools/deploy/validate-fixed-four-ip-invariants.mjs`
against the saved plan **before** it emits the approval digest, so a plan that
destroys the GKE cluster gets no digest and `ApplyApprovedPlan` cannot apply it.
The gate is not a substitute for reading the plan: it refuses a destroy, it does
not tell you that a node pool is about to be rebuilt under your running
workloads.

```bash
# Against the saved plan the Plan run just wrote. -chdir moves Terraform's working
# directory BEFORE the subcommand, so use an absolute path to the plan store.
terraform -chdir=deploy/terraform/envs/prod show -json <absolute-planstore>/<phase>.tfplan \
  | jq '.resource_changes[]
        | select(.type=="google_container_cluster" or .type=="google_container_node_pool")
        | {address, actions: .change.actions}'
```

- `google_container_cluster` shows anything containing `"delete"` — **do not
  apply, and do not reach for the override.** A cluster destroy takes out every
  node, every workload and every address bound to it. The out-of-band procedure
  that gets the same result without a rebuild is in
  [`contract-requests/l11-3.md`](../platform/multi-tenant-provisioning/delivery/contract-requests/l11-3.md)
  section 1.
- `google_container_node_pool` shows `["update"]` on a pool that already exists —
  expected the first time private nodes are turned on, and **it is a rolling
  recreation of every node in that pool even though it reads as an in-place
  change**. GKE removes a node's external IP by rebuilding the node. Tell the
  owner and pick a window before applying it on any environment carrying live
  video. Never apply it as a side effect of an unrelated phase.
- `google_container_cluster` shows `["no-op"]` or `["update"]`, and every node
  pool shows `["no-op"]` or `["create"]` on something that does not exist yet —
  proceed.

```powershell
# 0. FRESH PROJECT ONLY. Skip when the target project already exists.
#    Creates the billing-linked project and enables only the APIs needed to
#    create the remote state bucket. Requires -TargetProfilePath (or an
#    explicit -ProjectBootstrapTfvarsPath); it is the one phase that runs
#    before a project exists, so its state lives in the local bootstrap
#    authority path described under Prerequisites, not in GCS.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase BootstrapProject -TerraformAction Plan -RunId $runId `
  -TargetProfilePath $targetProfile -Execute
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase BootstrapProject -TerraformAction ApplyApprovedPlan `
  -ApprovedPlanDigest 'sha256:<reviewed-project-bootstrap-plan-digest>' `
  -RunId $runId -TargetProfilePath $targetProfile -Execute

# 1. Plan, review, and apply state bootstrap.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase BootstrapState -TerraformAction Plan -RunId $runId -Execute
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase BootstrapState -TerraformAction ApplyApprovedPlan `
  -ApprovedPlanDigest 'sha256:<reviewed-bootstrap-plan-digest>' `
  -RunId $runId -Execute

# 2. Plan, review, and apply the no-edge foundation.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Foundation -TerraformAction Plan -RunId $runId `
  -PrivateConfigPath $privateConfig -Execute
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Foundation -TerraformAction ApplyApprovedPlan `
  -ApprovedPlanDigest 'sha256:<reviewed-foundation-plan-digest>' `
  -RunId $runId -PrivateConfigPath $privateConfig -Execute

# 3. Build, mirror, sign, and attest release images.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Builds -RunId $runId -Execute

# 4. Deploy the digest-pinned runtime and retain redacted Helm status.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Runtime -RunId $runId `
  -PrivateConfigPath $privateConfig -Execute

# 5. Plan, review, and apply public edge creation.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Edge -TerraformAction Plan -RunId $runId `
  -PrivateConfigPath $privateConfig -Execute
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Edge -TerraformAction ApplyApprovedPlan `
  -ApprovedPlanDigest 'sha256:<reviewed-edge-plan-digest>' `
  -RunId $runId -PrivateConfigPath $privateConfig -Execute

# 6. Generate the read-only DNS handoff artifact.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Dns -RunId $runId -Execute

# 7. Only after the DNS owner applies and verifies the handoff records, poll TLS.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Certificates -RunId $runId -Execute

# 8. With operator-supplied admin/viewer environment variables, run authenticated proof.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Proof -RunId $runId -Execute
```

The plan command prints the exact SHA-256 digest that must replace the matching
placeholder above after review. Never use the digest of a different phase or
`RunId`.

The runner rejects `-Execute -Phase All` and every combined execute selection,
including `-Phase Runtime,Edge,Dns`. That sequence is invalid because `Edge`
must cross its own plan/apply approval gate before `Dns` reads edge outputs.
`Certificates` must wait until the external DNS owner has applied the handoff
and the records resolve to the Terraform addresses.

For an existing load-balancer-authorized certificate that recorded
`RESOLVED_TO_NOT_SERVING` before external DNS converged, do not replace it in
place and do not create a certificate with `gcloud`. Add a new value such as
`g2` to `edge_browser_admin_certificate_generations`, keep
`edge_retain_legacy_browser_admin_certificate=true`, and repeat the reviewed
`Edge` plan/apply sequence. Terraform attaches both generations, which forces a
fresh multi-perspective validation without removing a certificate that might
still be serving. Certificate retirement is always two separate reviewed
applies after the replacement is `ACTIVE`:

1. Detach the superseded certificate while keeping its resource managed. For a
   generated certificate, remove it only from
   `edge_browser_admin_attached_certificate_generations`. For the unsuffixed
   certificate, set `edge_attach_legacy_browser_admin_certificate=false` while
   retaining `edge_retain_legacy_browser_admin_certificate=true`.
2. After the detach apply succeeds, remove the generated certificate from
   `edge_browser_admin_certificate_generations`, or set
   `edge_retain_legacy_browser_admin_certificate=false` for the unsuffixed
   certificate, and apply the deletion plan.

This detach-before-delete sequence is required because Certificate Manager
rejects deletion while a certificate map entry still references the resource.
Terraform preconditions reject attaching a generation that is no longer
managed and reject leaving the map without a serving certificate.

The phases are intentionally ordered:

1. `BootstrapState`: plan and apply the versioned GCS Terraform state bucket.
2. `Foundation`: initialize the dedicated backend, validate, plan, and apply
   all non-edge infrastructure with `create_global_edge=false`.
3. `Builds`: submit `cloudbuild.images.yaml` and
   `cloudbuild.external-images.yaml` to regional Cloud Build. The external
   build mirrors only the approved digest sources. Every first-party and
   mirrored support image is then scanned from its CycloneDX SBOM and fails on
   critical findings, signed with the Terraform-owned KMS key, and receives
   verified SBOM and provenance attestations. The SBOM, provenance predicate,
   and vulnerability report are exported to a separate Terraform-owned,
   versioned release-evidence bucket with a one-year retention policy before
   Runtime may consume the digest. The seven-day source-staging bucket is not
   release evidence.
4. `Runtime`: request only Terraform's non-sensitive `helm_runtime_values`
   output; generate runtime and digest-pinned image overlays; obtain GKE
   credentials; install the vendored Tailscale operator chart from the private
   local JSON; lint/template the product chart; and install it with atomic,
   waited Helm upgrades. Terraform publishes authenticated service URIs from
   the outset. A clean install first uses `mongodb.auth.phase=bootstrap` with
   `mongodb.networkPolicy.mode=closed`, allowing only the Helm-owned Mongo
   initialization and user-reconciliation jobs to reach the unauthenticated
   database. It then applies `mongodb.auth.phase=enforced` with client ingress
   and the authority proof job. Existing enforced releases never return to
   bootstrap mode.
5. `Edge`: plan and apply Terraform again with `create_global_edge=true`, only
   after the Helm-owned standalone NEGs exist.
6. `Dns`: read Terraform outputs and retain the required `A` record handoff for
   resolved application and ingest domains. Terraform owns the zone and records
   for portable profiles; this phase records their evidence and does not patch them.
7. `Certificates`: after the DNS handoff is applied, poll both Terraform-owned
   managed certificates until they are `ACTIVE`, verify parent NS delegation,
   query every authoritative name server for the exact App/Ingest A records,
   validate both TLS hostnames, and require App health. Proof refuses an old or
   incomplete certificate/DNS artifact.
8. `Proof`: bind the exact target App URL and Kubernetes namespace, require the
   two-tenant and mutation/service-client scenarios, and reject every skipped
   mandatory entry.

Both Terraform applies receive the same private runtime override map. Omitting
it from the edge apply could otherwise plan removal of operator-owned secret
versions, so the script fails closed instead.

## Resume

Each phase can be selected independently. Always reuse the same `RunId` so
later phases consume the reviewed artifacts from the same execution:

```powershell
# Resume image builds after an approved foundation apply.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Builds `
  -RunId $runId `
  -Execute

# Resume Helm with the same RunId and private input. Run Edge, Dns, and
# Certificates separately using the sequence above.
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase Runtime `
  -RunId $runId `
  -PrivateConfigPath $privateConfig `
  -Execute
```

`Runtime` refuses to proceed when either Cloud Build evidence file is missing.
`Foundation`, `Runtime`, and `Edge` refuse missing, empty, placeholder, unknown,
or in-repository private inputs.

## Evidence review

Review `artifacts/deploy/veyviz-product-greenfield/<RunId>/`:

- `release-run.json`
- `bootstrap-state.plan.txt`
- `bootstrap-state.plan.json`
- `foundation-no-edge.plan.txt`
- `foundation-no-edge.plan.json`
- `cloudbuild-first-party.json`
- `cloudbuild-external.json`
- `external-image-evidence.json`
- `image-signing-manifest.json`
- `image-signing-builds/*.json`
- `image-signing-summary.json`
- `terraform-helm-runtime-values.json`
- `terraform-tailscale-runtime-values.json`
- `terraform-runtime.values.yaml`
- `image-digests.values.yaml`
- `tailscale-image-digests.values.yaml`
- `tailscale-runtime.values.yaml`
- `helm-release-status.json`
- `edge.plan.txt`
- `edge.plan.json`
- `dns-handoff.json`
- `certificate-status-proof.json`
- `dns-tls-proof.json`
- `product-proof.log`

The Terraform runtime artifact is intentionally scoped to
`helm_runtime_values`; do not replace it with unrestricted
`terraform output -json`, which can serialize sensitive outputs. Confirm every
product and support image is an Artifact Registry repository plus immutable
`sha256` digest, both Terraform plans match their named edge mode, both Cloud
Builds succeeded, and `helm-release-status.json` reports `status=deployed` and
`complete=true`.

The Helm status artifact is a whitelist-only projection of release, namespace,
revision, convergence status, command, and run provenance. Raw Helm status is
never retained because it can include notes, manifests, hooks, and values. The
release manifest hashes this redacted artifact. Certificate proof is rewritten
after every completed poll, and the release manifest is refreshed even when a
phase fails, preserving the last safe observation reproducibly.

Terraform binary plans can contain sensitive values, and the Helm render can
contain generated PKI private keys. The orchestrator keeps those files in the
OS temporary directory only and removes them in `finally` blocks. The retained
`*.plan.txt` files come from Terraform's redacted human-readable `show` output;
do not replace them with copied binary plans or a retained rendered manifest.

Record the resolved records and, for portable targets, Terraform-owned zone name
servers from `dns-handoff.json` in the change ticket. Parent-zone delegation remains
an external domain-owner responsibility when it is not already in place.

## First sign-in

A completed deploy leaves nobody able to log in until the operator fetches the
generated bootstrap password. Nothing earlier in this runbook hands it out, and
it is never printed by the orchestrator.

The Keycloak bootstrap job creates one administrator per realm. The usernames
are the `keycloakBootstrap.adminUsername` values in the Helm values file
(`kgf-studio-admin@veyviz.com` for the primary realm on the approved target,
plus one per `extraRealms` entry). The passwords are Terraform-generated and
stored in Secret Manager, one secret per realm:

- primary realm: `<secret_prefix>-keycloak-bootstrap-admin-password`
- an extra realm that has its own entry in `keycloak_realm_bootstrap_credentials`
  in the tenant tfvars: the `admin_password_secret_name` declared there
- an extra realm with no such entry: **the primary secret above**. There is no
  per-realm secret to look for, and looking for one wastes an operator's time.

Most extra realms fall into that last case. On the approved target the values
file declares three extra realms — `sparemate`, `bhive-workspace` and
`pukalakkatt-builders` — and the tfvars declares dedicated credentials for
`sparemate` only, so the other two share the primary bootstrap password.

`<secret_prefix>` is the `secret_prefix` input in the same tfvars — for the
approved target, `veyviz-product-premium-cell`. Read the primary one with:

```bash
gcloud secrets versions access latest \
  --project veyviz-product \
  --secret veyviz-product-premium-cell-keycloak-bootstrap-admin-password
```

Then sign in at `https://hub.veyviz.com/login`. The viewer account used by the
authenticated route-matrix proof follows the same pattern under
`<secret_prefix>-keycloak-bootstrap-viewer-password`; both are needed before
`prod-matrix.spec.ts` can run, and neither is stored in this repository.

A generated password read out of Secret Manager is a bootstrap credential, not an
operator account: it is shared by everyone who can read that secret.

**Changing it in Keycloak alone does not retire it, and you get no warning.** The
bootstrap job is a Helm `post-install,post-upgrade` hook
(`deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml`), so it runs
again on every chart upgrade, and each run unconditionally resets that account's
password back to the Secret Manager value. An operator who rotates in the admin
console and believes the shared credential is gone will find it working again
after the next deploy.

Disabling or deleting the account in Keycloak does not hold either: the same job
recreates it, and its update payload carries `enabled: true`. A rotation that
holds is one of these two:

- add a new version to the Secret Manager secret, then run a Helm upgrade so the
  bootstrap job resets the account to the new value; or
- once real named operator accounts exist, set `keycloakBootstrap.enabled=false`
  in the values file so the job stops running, and then disable the bootstrap
  accounts. Nothing recreates them after that. Do this only once another
  administrator can sign in, because it is also what creates the realms, clients
  and roles on a fresh install.

## Rotating the operator-assertion key ring

Applies to `<secret-prefix>-tenancy-operator-assertion-secrets` on any cell running
tenancy (`tenancy.enabled: true`). The API Gateway **signs** an operator assertion with
this ring and the tenancy service **verifies** it; if the gateway signs with a `kid`
tenancy does not hold, every operator approval fails closed.

Terraform seeds the ring with one entry, `primary=<generated>`
(`deploy/terraform/modules/tenant-cell/main.tf`), and the chart tells the gateway to sign
with the kid named by `tenancy.operatorAssertionActiveKid`, which defaults to `primary`.

**Neither side picks a new key up on its own. Every delivery step below is a pod
restart, and the two sides restart for different reasons.**

- **Tenancy** reads the ring from a CSI file and re-reads that file on every approval, so
  the _code_ needs no restart. The _mount_ does. `secrets-store-gke.csi.k8s.io` projects
  the Secret Manager version at `NodePublishVolume`, i.e. when the pod starts, and
  automatic refresh is opt-in: it needs `rotation_config` inside `secret_manager_config`
  on the cluster, and `deploy/terraform/modules/gke-foundation/main.tf:563-565` enables
  the add-on without one. So a running tenancy pod holds whatever `versions/latest` said
  when it started, indefinitely. Bump `tenancy.rolloutNonce` to re-project it.
- **The gateway** receives the ring as a `secretKeyRef` environment variable, **fixed at
  container start** — its `hydrateFileBackedEnv` list in
  `services/api-gateway/src/main.ts` does not carry this key. And it reads the
  _Kubernetes_ Secret, which only the post-upgrade materializer Job refreshes. That Job
  runs **after** the Deployment has rolled, so a gateway restarted in the same
  `helm upgrade` that publishes a ring reads the **previous** ring. Delivery to the
  gateway therefore always lags one `Runtime` run behind Secret Manager, and the
  procedure is built around that rather than against it.

No `checksum.veyviz.com/*` annotation helps either side: `annotateConfigMapDependencyChecksums`
(`tools/deploy/render-helm-runtime-bundle.mjs:454`) hashes ConfigMap content at
bundle-render time, and this material never appears there at all.

**Publish the new key beside the old one, switch the active kid, and only then retire the
old key. Never overwrite the ring with a single new key.** The ring format is `kid=secret`
pairs, comma-separated.

**How the three values reach Helm — do not edit a values file to rotate.** For an
`-EnvironmentName` target the cell's values file is generated, and Preflight re-renders it
in `--check` mode so a hand edit fails the deploy rather than shipping. Editing chart
source instead moves the source commit, which trips the RunId resume guard and costs a
rebuild on every step. The orchestrator therefore takes all three as parameters and passes
them to `helm upgrade` (and to the chart validator) as run-scoped `--set-string`
overrides:

| step | parameter                     | Helm value                           |
| ---- | ----------------------------- | ------------------------------------ |
| 2, 4 | `-TenancyRolloutNonce`        | `tenancy.rolloutNonce`               |
| 3    | `-OperatorAssertionActiveKid` | `tenancy.operatorAssertionActiveKid` |
| 5    | `-ApiGatewayRolloutNonce`     | `apiGateway.rolloutNonce`            |

No tracked file changes, so the source commit and the release-config digest are untouched
and every step below **resumes the cell's existing `$runId` with no rebuild and no
`-Allow*Resume` flag**.

All three values must match `^[A-Za-z0-9._-]+\z` — letters, digits, `.`, `_`, `-` — and are
refused **before any phase runs** otherwise. That grammar is deliberately tighter than both
consumers, so it can only refuse a value one of them would have taken, never admit one they
would not. Two separate reasons force it: `,` and `=` are how tenancy splits the ring, so a
kid carrying either could never name an entry; and **Helm silently rewrites its own
metacharacters inside a `--set-string` value** — measured against a read-only render, `{a}`
arrives as `[a]` and `a"b` arrives as `ab`. Tenancy accepts `[a]` as a ring kid, so that
pair would deploy green while the gateway signed a kid nobody holds and every approval
failed closed. A `<newkid>` copied literally out of this page is refused by the same rule,
which is earlier than the chart validator's `--reject-placeholders` catch — that one only
fires after the Tailscale operator upgrade has already touched the cluster. The anchor is
`\z` and not `$` on purpose: PowerShell's `$` matches before one final newline, so a `$`
here would accept a kid with a trailing newline and make the sentence above about allowed
characters false. The same rule is applied to the kid read back off the release, unmodified
— nothing is trimmed first.

A parameter supplied **empty** is refused with its own message (an empty nonce leaves the
pod template unmoved, so the restart the step depends on never happens — a no-op wearing a
green deploy; an empty kid hands the choice back to ring position). So is any phase other
than `Runtime`, which is the only phase that runs `helm upgrade`.

Each nonce value only has to differ from the one the cell's pods are currently annotated
with, so `rotate-YYYYMMDD-<step>` is enough. Read the value in use off the live pod
template before choosing the next one —
`kubectl -n veyviz-staging get deploy tenancy-service -o jsonpath='{.spec.template.metadata.annotations.rollout\.veyviz\.com/nonce}'`
— because repeating a value is not merely untidy: an unchanged annotation is an unchanged
pod template, so no restart happens and the step silently does not occur.

**The kid is sticky; the nonces are not.** An override lives for one run, and that is fine
for a nonce, whose whole job is to be different once. It would be an outage for the kid:
the first Runtime run after step 3 that omitted `-OperatorAssertionActiveKid` would render
the values-file default again and send the gateway back to signing the **retired** kid,
after step 4 had already deleted it from the ring. So Runtime reads the deployed kid back
off the release (`helm get values`) and carries it forward unless this run names a
different one — the steps below do not have to repeat the flag, and neither does an
unrelated deploy that happens to land mid-rotation. On a cell that has never rotated this
reads back the chart default and changes nothing.

**It reads the last DEPLOYED revision, not the newest one, and that distinction is the
difference between a recoverable failed step and an outage.** Helm records a failed
`helm upgrade` as a revision _before_ it attempts any rollback, and `helm get values`
without `--revision` returns the highest-numbered revision, not the last one that reached
the cluster. So if step 3 fails after its revision is written, the newest revision carries
`newkid` while the pods are still signing `primary`. Reading that back would carry `newkid`
forward into step 4, whose retirement publishes a Secret Manager version holding `newkid`
alone — **retiring the only key the running pods accept.** Selecting the last revision in
status `deployed` skips the failed one, and a successful `--atomic` rollback writes a new
`deployed` revision carrying the rolled-back values, which is exactly what is running.

**And when the history is not settled, it refuses instead of choosing.** Skipping a newer
revision is only safe when that revision is behind the chosen one. If any revision numbered
_above_ the last deployed one exists — `failed`, `pending-upgrade`, `pending-rollback`,
anything that is not `deployed` — the release is mid-failure or mid-convergence and nothing
this script can read knows whether the pods took the old kid, the new one, or a mixture.
Reading the older revision's kid would be a guess presented as a fact, and step 4 retires a
key on the strength of it. The run stops with `Helm history for this release is not settled`
and names the offending revisions. **Converge or roll the release back and re-run, or pass
`-OperatorAssertionActiveKid` explicitly to say which kid the pods are on.** A successful
`--atomic` rollback is not affected: it writes a new `deployed` revision, which becomes the
chosen one with nothing above it. A release where _no_ revision ever reached `deployed` is
not affected either — nothing was ever carried forward, so a failed first install can still
be re-run.

**If any step fails, re-run that step; do not go on to the next one.** Step 4 in
particular has no way to tell a partially-applied step 3 from a complete one other than
the approval you are told to perform first, which is why that check is written into the
step rather than left as advice.

**`-DryRun` shows the carried-forward override.** A rehearsal prints the two release reads
and a `--set-string tenancy.operatorAssertionActiveKid=<carried-forward-from-release>` on
each planned `helm upgrade`, with the marker standing in for the value the real run reads
off the cell. If a plan does not show that line, the run it is rehearsing will not set the
kid either.

Its ceiling is wider than "cells that have rotated", so state it as the counterexample
rather than as the rule the fence was designed around. `values.yaml` is passed as `-f`, so
its kid is user-supplied config on **every** release and this read returns a value on any
cell that has ever been deployed — and a carried-forward `--set-string` outranks every
`-f`. On a cell that has never rotated: deploy once with the committed default `primary`,
then change that default in a values file and commit; the next `Runtime` run reads back
`primary`, re-asserts it over the new `-f` value, and the committed change never reaches
the signer. **The committed kid is honoured on a first install and shadowed on every
upgrade after it, rotated or not.** `-OperatorAssertionActiveKid` is the only way to move
it, which is what a rotation is anyway — but do not expect a values-file edit to change the
signing kid on a live cell, and note that nothing tests the install/upgrade split.

1. **Publish the overlap.** Add a Secret Manager version carrying both keys, new key
   first: `newkid=<new>,primary=<old>`. Do not remove the old entry. The cells in this
   repo mount `versions/latest` (`runtimePlaceholders.version: latest`), so nothing needs
   to be re-pinned to select it.
   _Rings held now:_ gateway `{primary}`, tenancy `{primary}`. Gateway signs `primary`.
2. **Deliver it, and roll tenancy.** Run the `Runtime` phase with a fresh tenancy nonce:

   ```powershell
   ./tools/deploy/invoke-veyviz-staging-deploy.ps1 `
     -Phase Runtime -RunId $runId -PrivateConfigPath $privateConfig `
     -TenancyRolloutNonce 'rotate-20260811-deliver' -Execute
   ```

   Two things happen and both are needed:
   the nonce is a pod-template annotation, so tenancy restarts and its CSI mount
   re-projects `versions/latest` as the two-key ring; and the post-upgrade materializer
   Job replaces `tenancy-operator-assertion-runtime-secrets` so the two-key ring is
   waiting for the gateway's next restart. **Without the nonce bump nothing about tenancy
   changes in this upgrade and it keeps serving the old ring — step 3 then partitions the
   two sides and every approval fails closed.**
   _Rings held now:_ gateway `{primary}` (unrestarted), tenancy `{newkid, primary}`.
   Gateway still signs `primary`, which tenancy still holds. **No approval fails here —
   that is what the overlap is for**, including mid-restart, when old tenancy pods holding
   `{primary}` and new ones holding `{newkid, primary}` serve side by side.

3. **Switch the signer.** Run the `Runtime` phase again naming the new kid — substitute
   your real kid for `newkid`, it is not a literal:

   ```powershell
   ./tools/deploy/invoke-veyviz-staging-deploy.ps1 `
     -Phase Runtime -RunId $runId -PrivateConfigPath $privateConfig `
     -OperatorAssertionActiveKid 'newkid' -Execute
   ```

   That value renders as an inline env
   entry on the gateway pod template, so changing it rolls the Deployment on its own; no
   `apiGateway.rolloutNonce` bump is needed. The restarted gateway reads the Kubernetes
   Secret **step 2's** hook wrote — the two-key ring — which is exactly why the overlap is
   delivered a run earlier instead of in this one.
   _Rings held now:_ gateway `{newkid, primary}`, tenancy `{newkid, primary}`. Gateway
   signs `newkid`, which tenancy already holds. **No approval fails here either**,
   including mid-roll: old gateway pods still sign `primary` and tenancy still holds it.

4. **Confirm, then retire.** Approve a tenant and watch it succeed — that is the only step
   that proves the ring in front of the running cell actually contains this kid; nothing
   in the chart or its gates can see Secret Manager. Then publish a Secret Manager version
   carrying `newkid=<new>` alone and run the `Runtime` phase once more with a **new**
   tenancy nonce:

   ```powershell
   ./tools/deploy/invoke-veyviz-staging-deploy.ps1 `
     -Phase Runtime -RunId $runId -PrivateConfigPath $privateConfig `
     -TenancyRolloutNonce 'rotate-20260811-retire' -Execute
   ```

   **The nonce bump is the retirement**: without it tenancy keeps the old
   key mounted and keeps accepting it, so the retirement is a no-op wearing a green
   deploy. The gateway keeps signing `newkid` here without the flag being repeated,
   because the kid is carried forward off the release.
   _Rings held now:_ gateway `{newkid, primary}` (its environment still carries the
   retired secret), tenancy `{newkid}`. Gateway signs `newkid`. **No approval fails**,
   including mid-restart, when old tenancy pods hold `{newkid, primary}`.

5. **Clear the retired key out of the gateway.** Run the `Runtime` phase one last time
   with a gateway nonce:

   ```powershell
   ./tools/deploy/invoke-veyviz-staging-deploy.ps1 `
     -Phase Runtime -RunId $runId -PrivateConfigPath $privateConfig `
     -ApiGatewayRolloutNonce 'rotate-20260811-clear' -Execute
   ```

   It must be a **separate** run: the Deployment rolls
   before step 4's post-upgrade hook has replaced the Kubernetes Secret, so a gateway
   restarted inside step 4 would just re-read the two-key ring.
   _Rings held now:_ gateway `{newkid}`, tenancy `{newkid}`. Done.

**Never retire before step 3.** Removing the old key while the gateway is still signing
with it is precisely the outage this ordering exists to avoid. And do not stop after step
3: a retired key still in either side's ring is still a valid signer.

**Terraform state hazard — read this before the first real rotation.** The seed lives in
`random_password.tenancy_operator_assertion_signing_key` and is published by a
`google_secret_manager_secret_version` resource. Routine applies do not disturb a rotation:
both resources are tracked and stable, so Terraform sees no change. But **state
reconstruction, state loss, or any forced replacement of either resource re-publishes
`primary=<original>` as a newer version** — and because every mount reads
`versions/latest`, that silently reinstates the retired key on the next restart and
un-does the rotation with a clean apply. Before rotating, make sure the state-recovery
procedure for this cell imports the rotated secret version rather than re-creating it.

**If `tenancy.operatorAssertionActiveKid` is ever left empty**, the gateway falls back to
the **first** entry of the ring
(`services/api-gateway/src/common/internal-service-jwt.ts:169`). That is the only reason
step 1 specifies new key first — the fallback then lands on the same key the explicit
setting would have chosen, so an empty value degrades to a working rotation instead of a
broken one.

### What the verifier will refuse, before you write the ring

Tenancy's parser (`services/tenancy/src/operator-assertion.ts`) is strict in a way the
gateway's is not, and it refuses the **whole ring** rather than dropping the bad entry —
so a malformed overlap takes down approvals that the old key alone would have served:

- **Every entry needs a `kid`.** A bare secret with no `kid=` is refused, and since the
  refusal is of the whole ring, the good old key stops verifying too. The gateway's parser
  is laxer — it accepts a bare entry and mints a token with no `kid` header — so pasting
  just the new secret produces a signer that looks healthy and a verifier that refuses
  everything.
- **No duplicate `kid`.** Two secrets answering to one name are refused outright.
- **No empty entry**, so no trailing comma.
- **The secret may not contain a comma** — that is the entry separator on both sides. `=`
  is safe: the split is on the first one, so base64 padding survives.

Terraform-generated keys are alphanumeric (`random_password`, `special = false`), so a
hand-picked replacement is the only way to hit the comma rule.

## Failure and rollback

- State bootstrap failure: correct project/API/permission prerequisites and
  rerun `BootstrapState`. Never delete the bucket or local bootstrap state.
- Foundation failure: use the failed Terraform plan/error as evidence. Do not
  continue to builds or runtime.
- Build failure: fix source/configuration and rerun `Builds` with a new
  `RunId`; do not deploy partial digest evidence.
- Runtime failure: Helm uses `--atomic`. If an earlier revision must be restored,
  review it and run `helm rollback veyviz-product <revision> --namespace
veyviz-product --wait --timeout 30m`. Re-run business/runtime proof after
  rollback.
- Edge failure: leave DNS unchanged. After review, rerun `Edge`; to remove a
  newly created edge while retaining foundation resources, run the reviewed
  `Foundation` phase with the same private config so Terraform plans
  `create_global_edge=false` before apply.
- DNS mismatch: do not change DNS. Reconcile Terraform outputs and edge state,
  then repeat the read-only `Dns` phase.
- Certificate timeout: keep DNS unchanged, review the retained polling attempts,
  correct only the external DNS handoff if it is wrong, and rerun
  `Certificates` with the same `RunId`. If DNS is globally correct but the
  certificate still reports an earlier `RESOLVED_TO_NOT_SERVING` attempt, use
  the Terraform-managed certificate-generation rotation described above; never
  delete, recreate, or attach certificates manually.

No successful Terraform or Helm command alone is product acceptance. After DNS
and certificate convergence, run the approved runtime, authenticated API/UI,
tenant-negative, provider, backup/restore, and rollback proof gates before a
GO decision.
