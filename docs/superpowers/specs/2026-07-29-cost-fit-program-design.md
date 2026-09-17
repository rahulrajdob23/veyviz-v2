> **SUPERSEDED — 2026-08-08.** Current authority is
> `docs/architecture/ADR-2026-08-fixed-four-ip-direct-media.md`.
> No longer true: the claim that hitting the monthly ceiling requires public nodes — the decided end
> state keeps a manual Cloud NAT on its own reserved regional address, so removing NAT is not one of
> the levers, and the savings are taken on the media path instead.
> Kept as history. Do not implement from this document.

# Cost & fit program — design

Date: 2026-07-29. Product Owner constraints (recorded):

- **Budget: $100–150/month total GCP spend** for `veyviz-product`.
- **Win condition:** the multi-tenant product runs efficiently on an **e2-standard-2**
  (2 vCPU / 8 GiB) node shape with operational headroom, staying production-grade and
  enterprise-ready.
- Cloud SQL stays. GKE stays. TURN stays. Security controls are not cost levers.
- Docker multi-stage / distroless / hardening across services is **mandated** and must
  reduce real runtime resource use, not just image size.
- Every defect discovered during this program's investigation is fixed in-program
  (Track E), not parked.

Release verdict is `NOT_READY`: **every production deploy in this program requires
explicit Product Owner authorization at its release train.** Plans mark these gates.

## Budget arithmetic (honest)

$100 is not reachable: LB minimums ($40) + Cloud SQL ($26) + TURN + one node ≈ $107
before egress/disks/misc. Target landing:

| Line                                   | $/mo                           |
| -------------------------------------- | ------------------------------ |
| Zonal control plane (free-tier credit) | 0                              |
| 1× e2-standard-2 node                  | ~41                            |
| Boot disk 50 GiB + pruned PVCs         | ~18                            |
| Node external IP                       | 4                              |
| Global LB bundle + TURN Mumbai bundle  | 40                             |
| Cloud SQL (5 DBs)                      | 26                             |
| Viewer-only egress, Standard tier      | ~12                            |
| Logging/GMP/GCS/misc                   | ~8                             |
| **Total**                              | **~149** (~$135 with 1-yr CUD) |

Nothing is optional: this requires ai_hd direct feed (T3.1), public nodes (T3.2), zonal
rebuild, single node, in-cluster Redis, GMP narrowed, logging under free tier,
right-sized requests. Authoritative cost analysis:
`artifacts/web-simplification/cost-reduction-plan.md`.

**Accepted trades (explicit):**

1. **Single node = no hardware redundancy.** Node failure/upgrade ⇒ whole product down
   ~3–6 min while the autoscaler replaces the node. Rollouts use a transient autoscaled
   surge node.
2. **Memory, not CPU, decides the fit.** 8 GiB ⇒ ~6.3 GiB allocatable ⇒ ~5 GiB workload
   budget after DaemonSets. Named escape hatch: **e2-highmem-2** (2 vCPU/16 GiB,
   ~+$14/mo, still ≤ $150). Plans target standard-2 and fall back without re-litigating.

## Tracks

| Track | Scope                                                                            | Spec                                             |
| ----- | -------------------------------------------------------------------------------- | ------------------------------------------------ |
| A     | SD on-demand (connector branch + Hub demand policy)                              | `2026-07-29-sd-on-demand-design.md`              |
| B     | ai_hd direct feed over tailnet, product-controlled                               | `2026-07-29-ai-hd-direct-feed-design.md`         |
| C     | Infra cost execution (below)                                                     | this doc §Track C                                |
| D     | Runtime efficiency + container hardening (below)                                 | this doc §Track D                                |
| E     | Discovered-defect remediation (split-brain webhooks, silent WhatsApp failure, …) | `2026-07-29-defect-remediation-design.md`        |
| F     | Mobile-v2 held server work (12 items from HELD-SERVER-WORK.md)                   | `2026-07-29-mobile-v2-server-unblocks-design.md` |

Guardrail documents binding on every implementation task:
`docs/web-simplification/guardrails/workload-inventory.md`,
`notification-delivery-matrix.md`, `external-client-contract-map.md`. **No task may
change, gate, or remove a workload without citing its inventory row.** Any "disable X"
task must state what X does, who consumes it, live proof of zero consumers, and the
re-enable path.

## Track C — infra execution order

C0 (hard prerequisite): **fix MongoDB backups.** The nightly dump is ~5 KB and almost
certainly captures no customer data. Repair the dump scope, prove one restore into a
scratch instance by counting documents, and add a backup-size alert. No cluster rebuild
happens while the only copy of the data has an unproven backup.

Then, in order:

1. GMP: collect `SYSTEM_COMPONENTS` only (−$35, Terraform `monitoring_config`, reversible
   in minutes; nothing reads the billed samples — 0 dashboards/alerts live).
2. Logging image roll: deploy the already-committed gateway interceptor change
   (`4a497e13`) — takes logging under the free tier (−$4). Same train may carry other
   authorized image rolls.
3. 1-hour VPC flow logs to confirm the `hd_ai` hairpin before connector work banks on it.
4. **One rebuild window** (blue/green): new **zonal** cluster in `asia-south1-a`, node
   pool **1× e2-standard-2** (autoscaler 1→3 for surge/rollouts; replaces `rollout-e2`),
   **public nodes** (remove `lifecycle.ignore_changes` on `private_cluster_config` at
   `gke-foundation/main.tf:425` first, else silent no-op), 50 GiB boot disk. New cluster
   is the staging environment: full smoke (`runtime-slo-security-check`, `auth-entry`,
   `prod-matrix`), device pass, MongoDB PVC migration with the _proven_ backup, DNS
   cutover, old cluster deleted. Budget a full day; 3–6 h product downtime authorized in
   advance.
5. In-cluster Redis replacing Memorystore (−$46): copy the existing
   `redis-publisher-gateway` StatefulSet pattern (TLS, PVC, NetworkPolicy,
   SecretProviderClass). Redis is transient by product invariant; cutover loss = reset
   rate-limit counters and re-fenced streams. ~15-min window.
6. NAT/egress → Standard network tier (only meaningful until public nodes land; skip if
   the rebuild is imminent).
7. PITR **stays on** (revised 2026-07-28: $1.50/mo does not buy losing up to 24 h of
   Keycloak users, device certs, and audit rows).
8. After 30 days of billing-export data: 1-yr CUD decision — **Product Owner only**.

## Track D — runtime efficiency + container hardening

App efficiency (what makes 2 vCPU / 8 GiB fit; findings in
`docs/web-simplification/cost-reduction-plan.md`):

1. Five missing Mongo indexes (recording_export_jobs, alerts_workflow_outbox,
   lpr_outbox_events, notification_delivery_jobs, analytics scans). Pure addition.
2. Adaptive backoff + start-jitter for all twelve pollers (keep interval while claims
   return work; back off when idle; IAM 250 ms dispatcher keeps its revocation latency
   when active).
3. reports-service probes: exec-Node probes → `tcpSocket` (parity with the other 31
   workloads; fix in `tools/deploy/render-helm-runtime-bundle.mjs:1019-1098`).
4. HPA fix for web/iam: drop absolute 256Mi AverageValue memory metric (scale on CPU;
   memory guard only far above steady-state RSS).
5. `--wiredTigerCacheSizeGB` cap for MongoDB + raise its 100m request toward measured
   ~506m (drops again after backoff/indexes land).
6. Right-size every request/limit to measured usage; then re-render, parity-audit, and
   recompute the node fit.

Container hardening (mandated):

7. **SWC single-file bundling pilot** on two NestJS services — measure RSS before/after;
   fleet rollout only with measured wins (estimate 20–40%/process; unproven until
   measured).
8. Multi-stage Dockerfiles ordered for layer cache; distroless (or hardened-alpine)
   runtime stage; non-root, read-only rootfs, tmpfs scratch, dropped capabilities;
   explicit memory limits.
9. CI gates: image-size and bundle-size budgets that fail PRs on regression.
10. Honest label: direct bill effect ~$0 — this buys the node fit, rollout speed, and
    attack surface.

## SUPERSEDING DECISION — 2026-07-30: no deploy until the whole implementation is complete

Product Owner, 2026-07-30: _"we are not going to deploy to GCP unless the whole implementation
is complete and we would be starting fresh on a different GCP project altogether."_

**The incremental release-train model below is superseded.** It was built for shipping change
into a live `veyviz-product` cluster carrying customers, so each train needed its own
authorization, its own rollback and its own blast-radius argument. None of that applies to a
project that does not exist yet and has no customers on it.

What replaces it:

- **One initial stand-up, not six trains.** Everything in tracks A, B, D, E and F lands as
  source first. The new project is then built once, from that complete source, following the
  fresh-project runbook. There is no partial state to roll back to, because there is no prior
  state.
- **Train 4 (the rebuild window) is already gone** — see the c-infra plan's superseding
  section. Its 3–6 hours of downtime existed only to reshape a live cluster.
- **Trains 1, 2 and 5 collapse into the initial build.** The gateway logging roll, the GMP
  narrowing, the connector release and the in-cluster Redis choice are all just how the new
  project is configured on day one, not changes deployed onto something running.
- **Train 3 (tenant-by-tenant feature enablement) survives in spirit, after cutover.** SD
  on-demand and the ai_hd direct feed still ship default-off and get enabled per tenant, but
  that is post-stand-up operational sequencing, not a deployment train.
- **Train 6 (provider go-live) survives** as a distinct step, because it depends on operator
  credentials (AiSensy, Brevo, FCM/APNs) rather than on code.
- **The real gate is now completeness, not authorization per train.** Nothing deploys until the
  implementation is finished and verified as source. The corresponding risk shifts from
  "did this change break production" to "is anything missing when the new project goes live" —
  which is what the fresh-project runbook and its no-go checklist exist to catch.

Rollback also changes shape: for the initial stand-up there is nothing to roll back to, so the
meaningful safety property is the ability to keep the existing environment running untouched
until the new one is proven. Do not decommission anything on the old project as part of
standing up the new one.

## Superseded — release trains (retained for history; do not plan from this section)

| Train | Carries                                                                                     | Downtime |
| ----- | ------------------------------------------------------------------------------------------- | -------- |
| 1     | Track E source fixes + Track D indexes/probes/backoff + logging roll + GMP Terraform        | none     |
| 2     | Connector release (A0 parity + B direct-feed code, flags off) + Hub policy/registry changes | none     |
| 3     | A1 demand-SD tenant-by-tenant; B pilot on Pukalakkatt (1 camera)                            | none     |
| 4     | Rebuild window (zonal + e2-standard-2 + public nodes) after C0 proof                        | 3–6 h    |
| 5     | In-cluster Redis; Standard tier if still relevant                                           | ~15 min  |
| 6     | Provider go-live (WhatsApp/email/push real credentials + callbacks, Track E8)               | none     |

Verification per train: package tests → `deploy:config:test` + parity gates →
`release:docker:verify` (local VM) → blue/green or live smoke (`runtime-slo-security-check`,
`auth-entry.spec.ts`, `prod-matrix.spec.ts`) → tenant order KGF → Sparemate →
Pukalakkatt.

## Execution model

Design-sensitive lanes (B connector auth listener, C rebuild choreography, E1 contract
change) go to Opus-class agents; mechanical lanes (D indexes/probes/dockerfiles, A
plumbing, E small fixes) to Sonnet/Codex. Every plan task is self-contained: exact files,
exact verify commands, cites its guardrail rows. Work is pipelined per unit — each spec
flows to plan to implementation without waiting for sibling tracks.
