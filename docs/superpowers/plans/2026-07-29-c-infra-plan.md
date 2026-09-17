> **SUPERSEDED — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer true: public nodes with no Cloud NAT is not the end-state cluster shape and is not the
> cost lever this plan is built on — the decided end state is four fixed public IPv4 addresses, the
> fourth of which is a regional address reserved for a manual Cloud NAT that stays.
> Kept as history. Do not implement from this plan.

# Track C — infra cost execution plan (2026-07-29)

Spec: `docs/superpowers/specs/2026-07-29-cost-fit-program-design.md` §Track C.
Guardrails (binding, cite before touching any workload):
`docs/web-simplification/guardrails/workload-inventory.md`,
`docs/web-simplification/guardrails/notification-delivery-matrix.md`,
`docs/web-simplification/guardrails/external-client-contract-map.md`.

## Goal

Land the infra cost line of the $100–150/month program. Since the 2026-07-30
greenfield decision recorded below, most of this track is a **build definition
for a new GCP account**, not a change to a running one: proven MongoDB backups
(C0), GMP narrowed to SYSTEM_COMPONENTS (C1), logging under the free tier (C2),
1-hour flow-log confirmation of the hd_ai hairpin (C3), a zonal 1× e2-standard-2
public-node cluster built that way on day one (C4a), in-cluster Redis chosen from
the start so no Memorystore instance is ever created (C5), the edge hostname
rename (C6), and day-one identity re-provisioning (C9). PITR stays on (C7 —
decided, no task). CUD is a Product Owner decision after 30 days of billing
export (C8 — no engineering task).

## SUPERSEDING DECISION — 2026-07-30: greenfield on a NEW GCP account, clean start

The Product Owner has decided the product is deployed to a **new GCP account**, and that
**everything starts fresh** — no data migration, no Keycloak user migration, no carried-over
identities. This rewrites this track:

- **C4b (the blue/green rebuild window) is DROPPED.** There is no live cluster to reshape, so
  there is no 3–6 hour downtime, no MongoDB PVC hand-migration, and no tailnet hard cut. The
  target shape (zonal `asia-south1-a`, 1× `e2-standard-2` autoscaling 1→3 for rollout surge,
  **public nodes** so there is no Cloud NAT at all, 50 GiB boot disk) is simply how the new
  account is built on day one. C4a's source work (module, tfvars, validator, runbook) survives
  and becomes the build definition rather than a migration prerequisite. C4a, C5 and C0b were
  re-specified on 2026-07-30 against this decision; the C4b section below is now a tombstone.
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
- **New: C9 — fresh-identity consequences.** Because nothing carries over, standing up the
  account includes re-provisioning every tenant, every Keycloak user, and **re-enrolling every
  device and service client** — the connectors and the Pukalakkatt AI runtime authenticate by
  mutual TLS against a certificate authority that will not exist in the new account. That is
  per-site work, not a Terraform line. Written up as C9 below.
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
  not a prerequisite for a cluster that is created fresh, and is deleted —
  `enable_private_nodes = true` is hardcoded at
  `deploy/terraform/modules/gke-foundation/main.tf:357` and must become a
  variable; `ignore_changes` suppresses only in-place updates to an existing
  resource. The trap is still recorded (C4a) because it becomes live again the
  first time anyone tries to flip private/public on the new cluster in place.
  (b) the in-chart backup
  proofJob must NOT be used as the C0 proof. (c) C1 must keep managed_prometheus
  enabled. (d) step 6 (Standard tier) is dropped. Details in each task.

## Task order

The train numbering below is inherited from the pre-2026-07-30 plan, when every
task was a change to the running `veyviz-product` account. After the greenfield
decision there are two destinations, and each row states which one it means:
**CURRENT** = the account running today, which keeps serving customers until the
last site is cut over; **NEW** = the account being stood up. Most rows are source
work that lands once and is simply present when the new account is first built.

| Plan task                                 | Spec step | Destination and timing                                            | Downtime                                 |
| ----------------------------------------- | --------- | ----------------------------------------------------------------- | ---------------------------------------- |
| C0a nightly-dump scope fix (chart)        | C0        | source now; deploy to CURRENT so C0b has a real archive to prove  | none (job template only)                 |
| C0b restore proof + backup-size alert     | C0        | proof against CURRENT (only account with real data); alert in NEW | none                                     |
| C1 GMP monitoring_config                  | step 1    | landed in source at `581da9a2`; applies on NEW's first apply      | none                                     |
| C2 logging image roll                     | step 2    | already in source at `4a497e13`; NEW builds from it               | none                                     |
| C3 flow-log window                        | step 3    | CURRENT only — it is the only account with live hd_ai traffic     | none                                     |
| C4a day-one cluster build definition      | step 4    | source now; **is** the shape NEW is created in                    | none (nothing exists yet)                |
| ~~C4b rebuild window execution~~          | step 4    | **DROPPED 2026-07-30** — tombstone below                          | —                                        |
| C5 in-cluster Redis as the initial choice | step 5    | source now; NEW never gets a Memorystore instance                 | none at build; standing risk below       |
| C6 hostname rename                        | new       | source now, one mechanical commit + one docs commit               | none until DNS moves                     |
| C9 day-one identity re-provisioning       | new       | operator runbook, per site, at cutover                            | per-site ingest outage until re-enrolled |
| — step 6 Standard tier                    | dropped   | —                                                                 | —                                        |

Hard sequencing, restated for the greenfield world:

- **C0b's proof belongs to CURRENT, and should not wait for NEW.** Deploy C0a to
  the current account, let one nightly run, prove the restore on that archive.
  It no longer gates anything — but it is the only evidence that C0a actually
  works, and a proof run against a day-one NEW account would restore near-empty
  databases and prove nothing about volume.
- **The fit gate is now a precondition for NEW's first `helm install`**, not for
  a rebuild window. Today's rendered requests (2.030 vCPU / 7.312 GiB,
  workload-inventory request column) exceed e2-standard-2 allocatable (~1.93
  vCPU / ~6.1 GiB before DaemonSets) on BOTH axes. Track D6 right-sizing must
  land before that install or the single node cannot schedule the product at
  all. A fresh account changes nothing about this arithmetic.
- **C6 and C9 land together, per site.** A connector needs the new certificate
  and the new `hubingest.veyviz.com` endpoint in the same visit; either one
  alone leaves the site down and costs a second touch.
- **C5's chart lane must wait for the Wave-1 chart files to be released.** A new
  `redis-core` StatefulSet forces a runtime-bundle regeneration, and
  `templates/runtime-bundle.yaml`, `templates/runtime-bundle-cost-cell.yaml` and
  `tools/deploy/render-helm-runtime-bundle.mjs` are owned by Wave 1 while it
  runs. The Terraform lane of C5 has no such conflict.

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

**Re-specified 2026-07-30.** C0b no longer gates a rebuild, because there is
nothing to migrate — but it does not leave the plan. The same broken nightly job
would be deployed into the new account and produce the same useless 5 KB
archives, so C0a/C0b are now part of standing the account up correctly the first
time. Two consequences change how this task is run:

- **Run the proof against the CURRENT account.** That is the only account with
  real data in it. Deploy C0a there, let one nightly run, prove the restore on
  that archive. A proof run on the new account's day-one archive would restore
  fourteen near-empty databases, pass, and tell you nothing.
- **The pass criteria below are constants from the current account and must not
  be carried into the new one.** "≥ 519 Sparemate + 14 KGF alerts" is a fact
  about today's data, not a property of a working backup. In the new account the
  criterion is: all fourteen databases present, and per-collection document
  counts matching counts taken from the live mongod at proof time.

**Explicitly forbidden:** flipping `mongodb.backup.proofJob.enabled`
(`veyviz-product-premium-shared-cost.yaml:441-443`) and calling the result a
proof. That job (template `:169-319`) (a) takes its OWN fresh dump — it never
reads the nightly GCS archive; (b) restores into the PRODUCTION mongod as a
disposable same-server database, not a scratch instance; (c) compares
COLLECTION counts, not document counts (`:270-279`). It would emit a
`restore-proof.json` that says nothing about the object in the bucket — and now
that C0b gates nothing, a false pass here is worse than before, because it is the
only signal anyone will look at. Do not use it for C0.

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
4. Pass criteria **for the CURRENT account**: every one of the 14 databases
   present; document counts plausible against known product state (e.g.
   `veyviz_prod_alerts` alert count ≥ the 519 Sparemate + 14 KGF alerts already
   observed; `veyviz_prod_topology` has both tenants' cameras). Those two
   numbers are observations of today's data — in the new account, replace them
   with counts read from the live mongod at proof time. Record the counts in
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

**Greenfield note on the floor value.** The bucket name is per-project and the
byte-delta floor is a function of how much data the account holds. A 10 MiB
floor applied to a day-one new account fires immediately and forever, which
trains the operator to ignore it — the exact failure mode that let the 5 KB
archives run for twelve days. Either derive the floor after the first sites are
live, or ship the alert with only the "no new object in 26 h" condition on day
one and add the size condition once there is data. Say which in the commit.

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

## C4a — day-one cluster build definition for the new account

**Re-specified 2026-07-30.** This is no longer a set of prerequisites for
reshaping a live cluster. It is the shape the new account's cluster is created
in, the first time. Nothing below is a migration step; every edit is something
the module must be able to express before the first `terraform apply` runs
against the new project.

**Target shape (Product Owner, 2026-07-30):** zonal cluster in `asia-south1-a`;
one node pool of `e2-standard-2` autoscaling 1→3 — the 1→3 range **is** the
rollout surge, so there is no separate `rollout-e2` pool; **public nodes**, so
no Cloud NAT exists at all; 50 GiB boot disk.

**Verified facts driving the edits** (re-read 2026-07-30 at `8dae9251`; several
line numbers moved when C1 landed at `581da9a2`, so do not trust the older
citations elsewhere in this plan):

- The module cannot build a zonal cluster: `google_container_cluster.this` has
  `location = var.region` (`gke-foundation/main.tf:335`) and the node pool has
  `location = var.region` (`:455` — was `:442` before C1). No zone variable
  exists; `variables.tf:193` declares `region` only.
- `enable_private_nodes = true` is hardcoded (`main.tf:357`), inside a static
  `private_cluster_config` block that also sets `master_ipv4_cidr_block`
  (`:359`). The control-plane endpoint is already public
  (`enable_private_endpoint = false`, `:358`).
- **The `ignore_changes` trap is real, and it does not apply to this build.**
  `private_cluster_config` is listed in `lifecycle.ignore_changes`
  (`main.tf:431-441`, the entry itself at `:438`). `ignore_changes` suppresses
  only _updates to an existing resource_; a cluster created fresh reads the
  config block as written. So the spec's "the private-nodes change is a silent
  no-op until that line is removed" is a statement about the old account's
  in-place path. Keep the line and keep this note — it goes live again the first
  time someone tries to flip private/public on the new cluster in place.
- **Cloud NAT is not gated on private nodes, and "public nodes" alone will not
  remove it.** `google_compute_router.nat` and `google_compute_router_nat.nat`
  (`main.tf:243-261`) both carry `count = var.create_network ? 1 : 0`. A new
  account creates its own VPC, so `create_network = true`, so the router and NAT
  gateway are created regardless of whether the nodes are public. Getting to
  "no Cloud NAT at all" needs its own gate — see edit 3. This is the single
  most likely way for the new account to quietly reproduce the $251/month NAT
  line.
- The VPC is custom-mode (`auto_create_subnetworks = false`, `main.tf:199`), so
  it ships with no default allow-ingress firewall rules; public node IPs are
  still ingress-denied unless something opens them. GKE creates its own
  `gke-*` rules for node-to-node, health checks and control-plane webhooks —
  **I have not enumerated those against a live cluster**, so treat "public nodes
  are ingress-safe by default" as expected-but-unverified and check the
  effective firewall set on the new account before the first site is cut over.
- The deploy config gate hard-fails the new topology before Terraform runs:
  `tools/deploy/validate-veyviz-product-greenfield-config.mjs:106-111` pins the
  cluster name `veyviz-product-gke-asia-south1`, `:112-117` pins
  `artifact_registry_location = asia-south1`, `:125-198` pins the exact
  `{app-e2: e2-standard-4 across asia-south1-a+b, rollout-e2: e2-standard-2 in
asia-south1-b}` pool set, and `:11` pins `PROJECT_ID = 'veyviz-product'`. Its
  test is `tools/deploy/validate-veyviz-product-greenfield-config.test.mjs`.
- The pool schema forbids mixing autoscaler styles:
  `gke-foundation/variables.tf:152-168` requires either
  `total_min/total_max_node_count` or per-location `min/max_node_count`, never
  both. A single-zone pool wants the per-location pair (`min 1`, `max 3`) —
  which means the validator's two "must use total node autoscaling" assertions
  (`:158-162`, `:194-198`) invert rather than just move.

**Edits:**

1. `deploy/terraform/modules/gke-foundation/variables.tf`: add
   `variable "cluster_location" { type = string, default = null }` (null ⇒ fall
   back to `var.region`, so the current account's regional cluster is untouched
   by merging this), `variable "enable_private_nodes" { type = bool, default =
true }`, and `variable "create_cloud_nat" { type = bool, default = true }`.
   All three default to today's behaviour so the module change alone is a
   zero-diff plan anywhere it is already applied.
2. `deploy/terraform/modules/gke-foundation/main.tf`:
   - `:335` → `location = coalesce(var.cluster_location, var.region)`
   - `:455` → the same `coalesce` for the node pool location.
   - `:356-360` → make `private_cluster_config` a `dynamic` block emitted only
     when `var.enable_private_nodes` is true, rather than flipping the boolean
     in place. **Reason, and it is not certain:** `master_ipv4_cidr_block` is
     documented as private-cluster-only, and I have not run a plan against a
     real project to see whether GKE tolerates it alongside
     `enable_private_nodes = false`. Omitting the whole block for public nodes
     avoids depending on that. Confirm on the new account's first plan and
     record the answer here.
   - Machine type and `disk_size_gb` are already per-pool variables
     (`variables.tf:130-150`), so 1× e2-standard-2 with a 50 GiB boot disk is
     pure tfvars — no module change for those.
3. Same file, `:243-261`: change both NAT resources to
   `count = var.create_network && var.create_cloud_nat ? 1 : 0`. With public
   nodes nothing in the VPC is known to need NAT — Cloud SQL reaches the cluster
   over private-service-access peering, not NAT, and C5 removes Memorystore
   entirely — but **no consumer survey was done**, so confirm on the first plan
   that removing NAT breaks nothing, rather than assuming it.
4. `deploy/terraform/envs/prod/{main.tf,variables.tf}`: thread
   `cluster_location`, `enable_private_nodes` and `create_cloud_nat` through
   `module.foundation` (`main.tf:13-51`). **There is no `foundation_green`.**
   The earlier plan's second-module-instance design existed only to run two
   clusters in one VPC during a cutover; with a fresh account there is one
   `module.foundation`, built once, in its target shape.
5. New target values in the new account's tfvars (a new file — the target
   project id, billing account and backend are not yet supplied, so write it
   against a placeholder and mark it clearly): zonal `cluster_location =
"asia-south1-a"`, `enable_private_nodes = false`, `create_cloud_nat = false`,
   and `node_pools` reduced to a single `app-e2` entry with
   `machine_type: "e2-standard-2"`, `disk_size_gb: 50`, `node_locations:
["asia-south1-a"]`, `min_node_count: 1`, `max_node_count: 3`. Both current
   pools go; the surge role of `rollout-e2` is absorbed by the 1→3 autoscaler.
6. `tools/deploy/validate-veyviz-product-greenfield-config.mjs` `:106-198` plus
   its `.test.mjs`: retarget the pinned cluster name, add the zone assertion,
   replace the exact two-pool set with the single-pool target, and invert the
   two autoscaler-style assertions to require per-location `min/max_node_count`
   for a single-zone pool. The validator must pin the END state and land in the
   same commit as the tfvars, so the gate never passes a half-written config.
   Note this is now a **5-place** change set, not the 4 the CURRENT_TASK
   precedent records: tfvars + validator + validator test + runbook + the
   `PROJECT_ID` constant at `:11`, which changes the moment the new project id
   arrives and which also drives `PROJECT_REGISTRY`, `PROJECT_NAMESPACE` and the
   `veyviz-product-premium-cell` secret prefix (`:15-17`).
7. `docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md`:
   update the node-pool/capacity section, including the `rollout-e2` rationale
   paragraph at `:182-197` — that pool existed because a one-node deployment
   proof showed the steady-state workload fitted but an atomic rollout could not
   reliably schedule replacement pods. The 1→3 autoscaler is the answer to that
   same problem, and the runbook should say so rather than deleting the history.

**Hard prerequisite gate written into the runbook (exit criterion for the new
account's first `helm install`):** sum the request column of the rendered chart
(`helm template … -f <target values>`, sum `resources.requests`) and require
CPU ≤ ~1.7 vCPU and memory ≤ ~5 GiB (e2-standard-2 allocatable minus DaemonSets:
kube-proxy, netd, CSI, logging, GMP collector, Tailscale operator pods). Today's
chart fails this on both axes (2.030 vCPU / 7.312 GiB) — **Track D6 right-sizing
plus the web ×2 / iam ×2 replica decisions must land first**, then re-render and
re-check. Named escape hatch if memory still misses: e2-highmem-2 (spec-accepted,
no re-litigation). A greenfield account does not change this arithmetic; it only
moves the moment it bites from "the rebuild fails" to "the first install fails".

**Verify (local, safe):**

```
terraform fmt -check -recursive deploy/terraform
terraform -chdir=deploy/terraform/envs/prod init -backend=false && terraform -chdir=deploy/terraform/envs/prod validate
node --test tools/deploy/validate-veyviz-product-greenfield-config.test.mjs
npx pnpm@9.12.3 run deploy:config:test
```

**Rollback:** pure source; revert the commits. The three new variables all
default to today's behaviour, so merging the module change alone must produce a
zero-diff plan against the current account — verify exactly that before anything
else, because it is the cheapest possible proof that the module edit is inert
where it is not wanted.

## C4b — DROPPED 2026-07-30 (tombstone)

The blue/green rebuild window is gone. It existed to reshape a live cluster
in place; the Product Owner's greenfield decision means the target shape is
simply how the new account is built (C4a), so there is no 3–6 hour window, no
MongoDB PVC hand-migration, no DNS backend swap between two clusters, and no
tailnet hard cut. **Do not implement the deleted procedure.** Three facts it
established are still load-bearing and are kept here:

- **The ingest plane is tailnet-bound, and a tailnet hostname belongs to exactly
  one cluster.** Edge cameras publish to
  `veyviz-product-machine-ingress.tail4507f4.ts.net:8554/8883` and vendor
  publishers to `veyviz-product-redis-publisher`
  (`veyviz-product-premium-shared-cost.yaml:995-1002, 985-993`) — MagicDNS names
  registered by whichever cluster's Tailscale operator claimed them. If the new
  account's cluster joins the **same** tailnet while the old cluster is still
  alive, the two will contend for those names. That is now a C9 question to
  settle before the first apply, not a cutover step.
- **`machine-ingress-tcp-gateway` is the only ingress for edge cameras**
  (workload-inventory row 30) and **`redis-publisher-gateway` carries all vendor
  publishing** (row 31). Neither can be smoke-tested from a cluster the devices
  are not pointed at, so on the new account, ingest is proven per site after
  that site is re-enrolled (C9) — never before.
- **The TURN IP is Terraform-owned and cluster-independent**
  (`google_compute_address.turn`, `tenant-cell/main.tf:504-514`), so coturn on
  the new cluster binds an address created by the new account's own apply. It is
  a _different_ IP from today's, in a different project — anything that
  allowlists the current TURN address customer-side is a C9 item.

## C5 — in-cluster Redis as the initial choice (no Memorystore is ever created)

**Re-specified 2026-07-30.** This is not a cutover. In the new account no
`google_redis_instance` is ever created, so there is no consumer window, no
secret-value swap on a running system, and no "flip back to Memorystore"
rollback. What survives is the two source lanes; what is replaced is the
sequencing, the risk section, and the rollback.

**Two lanes, not one.** The chart lane copies the existing
`deploy/helm/veyviz-hub/templates/redis-publisher-gateway.yaml` StatefulSet
pattern (TLS, PVC, NetworkPolicy, SecretProviderClass) into an internal
`redis-core` StatefulSet with no Tailscale block. The Terraform lane builds the
eight consumer URLs against it instead of against Memorystore.

**Verified facts (re-read 2026-07-30):**

- `local.redis_enabled = var.redis_mode == "tenant-dedicated"`
  (`deploy/terraform/modules/tenant-cell/main.tf:11`) gates
  `google_redis_instance.main` (`count` at `:838`) and, together with
  `local.split_redis` (`:16`), `google_redis_instance.auth` (`:820`).
  `redis_mode` is validated to exactly `tenant-dedicated | shared | external` in
  both `tenant-cell/variables.tf` and `envs/prod/variables.tf`.
- The current inputs are `redis_mode: "tenant-dedicated"`,
  `redis_instance_topology: "shared"`, `redis_transit_encryption_mode:
"DISABLED"`
  (`deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json:163-169`),
  so today's URLs are plain `redis://` — `local.redis_scheme` at `:30` only
  yields `rediss` under `SERVER_AUTHENTICATION`.
- The eight URLs and their deliberate DB-index partition live in
  `local.redis_secret_values` (`:256-265`): alerts /1, analytics /2, api /0,
  integrations /3, live-video /4, topology /0, watchlist /1, and web-auth /0 on
  the auth host (`:264`, resolved through `local.redis_auth_*` at `:242-244`).
  **Every index must be preserved** — two pairs deliberately share a database
  (api+topology on /0, alerts+watchlist on /1) and that is a keyspace decision,
  not an accident.
- The precedent to copy sits one local below:
  `redis_publisher_gateway_secret_values` (`:267-269`) builds
  `rediss://default:<random_password>@redis-publisher-gateway.<ns>.svc.cluster.local:6379/0`
  from `random_password.runtime_secret[…-redis-publisher-gateway-admin-password]`.
  The `redis-core` URLs take the identical shape with the matching DB index.

**Two traps that will break the new account's first deploy if missed:**

- **`redis_mode = "external"` on its own is wrong.** It clears
  `local.redis_enabled`, which empties `local.redis_secret_values` (`:256` is a
  ternary returning `{}`) — the eight secrets then get no version at all and
  every consumer fails to start. The mode flip has to arrive _with_ URL
  construction, not instead of it. Either add an `in-cluster` mode to both
  validations, or keep `external` and populate the eight values from a new
  local; name the choice in the commit.
- **The config gate independently demands Memorystore outputs.**
  `tools/deploy/validate-veyviz-product-greenfield-config.mjs:20-36` lists
  `alerts-redis-host`, `analytics-redis-host`, `api-redis-host`,
  `forensics-redis-ip`, `integration-dispatcher-redis-ip`,
  `live-video-redis-ip`, `topology-redis-host` and `watchlist-redis-host` in
  `RUNTIME_OUTPUT_KEYS`, and `:588-593` requires each to be a non-empty string
  that is not the `TERRAFORM_OUTPUT_REQUIRED` placeholder. With no Memorystore
  those outputs are null (`tenant-cell/outputs.tf:53-61` return null when
  `redis_enabled` is false) and the gate fails before Terraform ever runs.
  Removing those keys is part of C5 and lands in the same commit as the tfvars,
  with `validate-veyviz-product-greenfield-config.test.mjs` updated.

**Sequencing constraint:** the chart lane forces a runtime-bundle regeneration,
and `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml`,
`templates/runtime-bundle-cost-cell.yaml` and
`tools/deploy/render-helm-runtime-bundle.mjs` are owned by Wave 1 while it runs.
Do the Terraform lane first; it has no such conflict.

**What the clean start does not remove — the standing risk.** The old plan's
per-consumer impact list was written as a one-time 15-minute window. On the new
account that window never happens, but the same list becomes a **permanent
property of the deployment**: `redis-core` is one StatefulSet pod on a
single-node cluster, so every time that pod is rescheduled — node upgrade,
eviction, OOM, autoscaler churn — the following happens, and nobody authorizes
it in advance:

- **Web sessions drop and in-flight OAuth callbacks fail.** web-auth Redis is
  "critical in production" and queues callbacks while reconnecting
  (`apps/web/lib/auth/auth-redis.ts:13-18`). Users re-login. Workload-inventory
  rows 1, 7.
- **Mobile sign-in fails closed.** AUTH-001 rate-limit buckets fail closed by
  design (`context/DECISIONS.md` AUTH-001); counters reset afterwards.
- **Live video drops.** live-video /4 holds fencing tokens; sessions re-fence
  and restart. Rows 24-29.
- **The watchlist change stream is lost.** It is transient by contract
  (`MAXLEN ~20000`); external pull-sync clients recover via **410 Gone →
  re-snapshot** (external-client-contract-map §Sync domains, watchlist row).
- **Realtime alert websockets blip.** `alerts:realtime` pub/sub
  (notification-delivery-matrix §Channels, Realtime row). Durable delivery is
  unaffected — the notification outboxes are Mongo, not Redis.

All of it stays acceptable under the product invariant that Redis is never the
source of truth. But this is the honest trade the greenfield decision buys: a
managed instance that survives node churn is exchanged for one in-cluster pod
that does not. Record it as an accepted operating characteristic in the runbook,
not as a one-off notice — a Memorystore-free single-node cluster means "everyone
re-logs in" is a routine consequence of a node upgrade.

**Sequence (new account):** the `redis-core` StatefulSet is part of the first
`helm install`; the eight secret values are built by the first `terraform apply`;
no consumer is ever rolled from one Redis to another. Verify after the first
install: web login, mobile login, a live stream, and a watchlist edit reaching
alerts through the projection loop (notification-delivery-matrix §projection).

**Rollback:** there is nothing to roll back to — Memorystore never existed in
this account. If in-cluster Redis proves unworkable, the recovery is to
_provision_ Memorystore in the new project (`redis_mode = "tenant-dedicated"`
plus the instance inputs) and re-roll consumers; budget ~20 minutes plus the
consumer-impact list above. Keep the `google_redis_instance` resource blocks in
the module for exactly this reason — gate them behind `redis_mode`, do not
delete them.

## C9 — day-one identity re-provisioning (operator runbook, per site)

**New task, created 2026-07-30 by the greenfield decision.** Nothing in the new
account inherits an identity. The dangerous part is that **Terraform will not
tell you** — it generates fresh cryptographic material silently and the apply
succeeds. The failure surfaces later, at the customer site, as connectors that
cannot authenticate.

**Generated silently new, with no operator step and no failure signal:**

- **Service-client issuing CA** — `tls_self_signed_cert.service_client_ca` and
  `tls_private_key.service_client_ca`, published as
  `<prefix>-topology-service-client-ca-cert` / `-ca-private-key`
  (`deploy/terraform/modules/tenant-cell/main.tf:286-287`).
- **Device CA** — `tls_self_signed_cert.live_video_device_ca` and
  `tls_private_key.live_video_device_ca`, published as
  `<prefix>-live-video-device-ca-cert` / `-ca-private-key` (`:297-298`).
- **Every internal service token, Keycloak client secret and bootstrap
  password** — `local.random_runtime_secret_names` (`:172-213`) materialised
  through `random_password.runtime_secret` (`:317`).

The consequence, stated plainly: **every certificate ever issued to a connector
or a device is signed by a CA that does not exist in the new account.** On
cutover day each customer site goes dark until it is re-enrolled, and no
Terraform change fixes it.

**Per service client, the re-enrolment is the lifecycle already proven on
2026-07-12** (`docs/product-readiness/tpc-device-identity-mtls-final-proof.md`):
`POST /api/service-clients` → `POST /api/service-clients/bootstrap-token` →
`POST /api/service-clients/bootstrap-cert`, then the client connects by mTLS
(`services/api-gateway/src/api/service-clients/service-clients.controller.ts:65,82,103`;
rotation is `:133`). Issuing the certificate is an API call — **installing it on
the connector host is a site visit or a remote session**, and that is the part
that consumes calendar time.

**Do it in one visit with the hostname rename.** C6 moves ingest to
`hubingest.veyviz.com`. A connector needs the new certificate _and_ the new
endpoint; doing either alone leaves the site down and buys a second touch.

**Tenants and Keycloak users start from nothing.** Per tenant, follow
`docs/operations/hosted-tenant-provisioning-handbook.md` end to end. It is
source-driven by design — §3 records that there is no safe "Create tenant"
button and that the Keycloak console must not be used to create a production
tenant by hand — and Terraform generates the per-realm bootstrap admin/viewer
passwords (`local.keycloak_realm_bootstrap_secret_names`,
`tenant-cell/main.tf:150-155`). Real operator accounts are created after that,
and every operator must be told their password changed, because the account did.

**Sequencing, per site — the ordering is the whole point:**

1. Account built (C4a) and the chart installed; realms up.
2. Tenant provisioned per the handbook; admin and viewer first-login proof
   passes (handbook §21–24).
3. Operator accounts created; credentials handed over out of band.
4. For each connector and service client: create → bootstrap-token →
   bootstrap-cert against the **new** account.
5. Site visit: install the new certificate **and** the new
   `hubingest.veyviz.com` endpoint together. Confirm camera ingest, then live
   video.
6. Only then is that site cut over. Sites are independent — do them one at a
   time and keep the old account serving until the last one is done.

**Not established here — get answers before the first apply:**

- **Tailnet ownership.** Tailscale is outside GCP. The OAuth client id and
  secret are operator-owned secrets (`tenant-cell/main.tf:146-147`), and the
  MagicDNS names `veyviz-product-machine-ingress` and
  `veyviz-product-redis-publisher` belong to whichever cluster's Tailscale
  operator registered them (`veyviz-product-premium-shared-cost.yaml:985-1002`).
  If the new cluster joins the **same** tailnet while the old cluster is alive,
  the two contend for those hostnames. Whether the operator intends a new tailnet
  or a renamed set of hosts on the existing one is **not decided and not
  recorded anywhere I could find**.
- **Connector inventory.** How many service clients and devices exist per tenant
  is not in this repo. Read the list out of device-identity in the current
  account _before_ that account is torn down; after teardown the list is gone.
- **Customer-side allowlists.** The new account's TURN address and LB addresses
  are new IPs in a new project. If any customer network allowlists the current
  ones, that is a customer-side change with its own lead time, and it is not
  visible from here. Ask per site during step 5 planning, not on the day.

## Dropped and decided items

- **Step 6 (Standard network tier): still DROPPED, but the reasoning changed on
  2026-07-30.** The original objection was that switching tiers would force
  Terraform to destroy and recreate `google_compute_address.turn` — network tier
  is immutable on an address and PREMIUM is hardcoded at
  `tenant-cell/main.tf:511` — swapping the IP that carries 100% of live video
  (workload-inventory row 29, `replicas: 1`). On a fresh account there is no
  existing TURN address to destroy, so that objection is gone; likewise the
  residual NAT scope is gone, because C4a removes Cloud NAT entirely. What
  remains is decisive on its own: **the global external LB requires Premium**
  (`deploy/terraform/modules/global-edge/main.tf:1052,1066`), so the tier cannot
  be lowered where most of the egress actually is. The step stays dropped. If
  the PO revisits it for the new account, the only live question is whether the
  TURN regional address should be created STANDARD from the start — a decision
  that is free to make on day one and expensive to change afterwards.
- **C7 (PITR): stays on.** Decided 2026-07-28 in the spec; no task.
- **C8 (CUD): Product Owner decision only**, after 30 days of billing-export
  data from the new account; engineering delivers nothing but the billing export
  numbers. Note the clock now starts at the new account's first billing day, not
  at a rebuild.
