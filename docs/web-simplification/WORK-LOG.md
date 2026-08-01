# Simplification work log — tasks and intentions

Living tracker for the "make the web app and backend simpler, leaner, cheaper on GCP" effort.
Branch `codex/web-simplification-v1` in `worktrees/web-simplify`.

**Standing constraint:** the release verdict is `NOT_READY`. Nothing here deploys, mutates cloud
resources, or pushes an image without explicit authorisation. All GCP work below is read-only.

---

> ## CORRECTION (2026-07-26, supersedes every dollar figure below)
>
> **The bill is ≈$811/month, not $429, and it is rising.** The A1 billing agent labelled a
> **~13-day** usage window as 30 days, so every usage-driven line below is understated by ~2.3×.
> Proven by summing the daily Cloud NAT series (222.73 GB sent / 893.5 GB received, matching its
> own 219.82 / 885.92 figures).
>
> **The gap to the $200 ceiling is $611, not $229.**
>
> **Root cause, and it is structural:** 16 cameras, 32 always-on transcode jobs, and a **video
> round trip**. The edge uploads to Mumbai and pulls the same frames back, paying NAT-in, NAT-out
> and internet egress on a single trip.
>
> **Per-camera figures retracted 2026-08-01.** This paragraph originally put that round trip at
> ≈$26.70 per camera per month and ≈$1,335/mo at 50 cameras. That number was the Cloud NAT meter
> divided by the camera count — an allocation that assumes the very thing it was quoted to prove.
> What is measured is **$427.57/month** of network charges (Cloud NAT $251.34 + internet egress
> $176.23); which workload opens those connections is unknown, and the media relay is a serious
> rival to the AI feed. One hour of flow logging settles it. The scaling concern stands on its own
> — the round trip is per camera whatever it costs — but no dollar figure should be quoted until
> that runs. See `docs/web-simplification/cost-validation-2026-07-31.md`.
>
> Three specific corrections to figures stated below and to the Product Owner:
>
> - The 4 LB forwarding rules are **two bundle minimums**; consolidating saves **$0.00**, not ~$30.
> - Managed Prometheus is **$35.36**, not $13.59 — same truncated-window error. The $14-vs-$35
>   disagreement recorded further down is resolved in favour of $35.36.
> - Cloud SQL hosts **five databases**, not Keycloak alone. Moving it in-cluster is
>   **recommended against**.
>
> Full plan: `artifacts/web-simplification/cost-reduction-plan.md`.

## The intention behind all of it

Two goals that are often confused, kept separate here deliberately:

1. **Simpler** — less code to read, fewer places a bug can hide. Pays off in engineering time.
2. **Cheaper** — a smaller GCP invoice. Pays off in dollars.

The Wave 1 survey found these barely overlap in this product. Deleting code made the repo
smaller but moved the bill by roughly nothing, because the cluster already runs at ~34% of its
own node-pool floor: 33 workloads request 2.030 vCPU / 7.312 GiB against a 6 vCPU / 24 GiB
minimum. You pay for the floor whether or not the pods are lean.

So the current phase deliberately stops guessing about cost from source, and measures the real
invoice instead. Everything under Track A exists because the survey's §7 listed ten cost
questions it explicitly **could not answer without live GCP access** — which we now have.

---

## Track A — What does GCP actually charge us? (read-only, live)

Intent: replace the survey's estimates with invoice-grade numbers, so the next deletion is
aimed at something that actually costs money.

| #   | Task                           | Question it settles                                                                                                                           | Status                                  |
| --- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| A1  | Billing & spend breakdown      | Where do the dollars actually go, by service and SKU? Billable inventory: nodes, disks, IPs, load balancers.                                  | **done — ~$429/mo, see below**          |
| A2  | GKE utilisation                | Real node count, real usage vs requests, is `rollout-e2` warm and empty, is the cluster regional (3 control planes) when zonal would do?      | **done — survey refuted, see below**    |
| A3  | Storage & registry             | Bucket sizes, how many GB are shadow (noncurrent) versions, soft-delete retention, untagged image digests. Prices the missing lifecycle rule. | **done — $0.12/mo of waste; see below** |
| A4  | Logging & the four collections | Log GiB/month vs the 50 GiB free tier, the **measured** request rate, and whether four suspected-idle workloads have any data at all.         | **done — see below**                    |

A4's second half settles Wave 2 question 4, which the survey said in terms must **not** be
answered from the repository: whether `integration_subscriptions`, the redis-publisher
registration store, the operations-ledger settings collection, and the forensics search queue
are empty. Four workloads hang on the answer.

### A3 result — every wasted byte in the project costs $0.12/month

Full report: `artifacts/web-simplification/live-gcp/storage.md`. Read-only throughout.

- **Total storage 38.2 GiB** — 32.8 GiB Cloud Storage (29.3 live, 1.4 noncurrent, 2.1
  soft-deleted) plus 5.4 GiB Artifact Registry. **Total bill ≈ $1.26/mo.**
- **Total waste 3.9 GiB ≈ $0.12/mo.**

**The survey's central cost claim is refuted outright.** `veyviz-product-recordings` has **zero**
noncurrent bytes — no recording has ever been overwritten or deleted — so the unapplied Terraform
noncurrent-expiry rule from `289548db` saves **$0.00**. It remains a sensible forward guard, but
it is not a cost action, and "the largest uncapped cost line in the product" was simply wrong.
Shadow copies do exist, elsewhere and tiny: `alerts` 1.22 GiB ($0.028/mo) and `tfstate` 0.23 GiB
($0.005/mo — 208 state objects, 70× its live size).

**New finding the survey missed:** GCS **soft-delete is on at Google's 7-day default on all 11
buckets**, unset in Terraform. Only `cloudbuild-release-source` actually pays for it (2.05 GiB,
the single largest waste line) because it is the only bucket where anything is ever deleted.

**Artifact Registry:** one repo, 5.79 GB billed, **no cleanup policy**, 1,182 digests of which
**685 are untagged**. Nominal untagged size is 1.29 GiB, but summed `imageSizeBytes` runs 3.2×
billed size because of layer dedup, so ≤0.41 GiB is genuinely recoverable.

The image-size budget file was never real: `cloud-processor` is **430.7 MB** compressed in the
registry against a 760 MB budget, and the two are not comparable — the budget measures
uncompressed local images. No "Playwright" image exists in the registry at all.

#### What actually matters here, and it is not versioning

`alerts` and `recordings` have **no delete rule**. The NEARLINE-at-30-days rule is a ~30% rate
discount, not a cap — nothing is ever removed. Both buckets added **8–9 GiB in the last 24 hours**
(likely a backfill burst; do not extrapolate that rate as-is). All 11 GiB of `alerts` is 2,689
objects averaging 4.5 MB, produced by **one detector on one tenant**:
`kgf-studio/alerts/alert-crowd_threshold_exceeded…`.

**Capping evidence retention and quieting that one detector dwarf every line in the savings
table.** That is the storage story — growth, not shadow copies.

Also, not a cost question but worth fixing: `veyviz-product_cloudbuild` sits in the **US
multi-region** for an asia-south1 product, 4.63 GiB, no lifecycle rule.

**Recommendation: do not open a change for $0.12.** Fold the four real fixes (AR cleanup policy,
soft-delete 0 on build-source, noncurrent expiry on `alerts` and `tfstate`) into the next
Terraform change that touches those resources anyway.

### A4 result — logging is $3.65/mo, traffic is 3.84 rps, and three workloads are failing silently

Full report: `artifacts/web-simplification/live-gcp/logging-and-collections.md`.

- **Logging: ~$3.65/mo.** 2.02 GB/day = 57.3 GiB/month against a 50 GiB free tier, so only 7.3
  GiB is billable. Retention is default and unbilled; no export sinks, no exclusions.
- **Commit `4a497e13` is worth $3.65/mo, not $65–90.** It is **not deployed** — revision 115 still
  logs 200s. Replaying its rule against live data suppresses 97.5% of `http_request_complete`,
  13.6 GiB/month, which drops the project under the free tier to $0. Still worth shipping; it is
  already written and ingest is trending up.
- **Measured request rate: 3.84 rps** (3.07 excluding health probes), 3,452 requests over 900s,
  counted from the interceptor's own lines. That is 2.6× below the survey's _lowest_ scenario.
  ~93% of it is machine-to-machine polling.
- **Noisiest:** api-gateway-core 42.7% (780 MB/day), mongodb 21.3% (connection churn),
  redis-publisher-bridge 12.4%, mediamtx 6.2%, iam-service 6.1%.

**A cost line the survey never mentioned: Managed Prometheus.** A4 measures 19.1M billed
samples/day and prices it at **~$35/mo**, roughly ten times the logging bill. All the metric
groups (`CADVISOR`, `KUBELET`, `POD`, `DEPLOYMENT`, …) are enabled and billable; only
`SYSTEM_COMPONENTS` is free. `DCGM` is on with zero GPUs in the cluster.

> **Unresolved disagreement, flagged not hidden:** A1 priced Managed Prometheus at **$13.59/mo**
> from 226M samples; A4 priced it at **~$35/mo** from 19.1M/day (≈573M/month). The sample counts
> differ by ~2.5×, so at least one measurement window or metric filter is wrong. Somewhere between
> $14 and $35/mo. Worth one more read before anyone acts on it; it does not change the ranking of
> the big-ticket items.

#### The four collections — Wave 2 question 4, finally answered from live data

| Collection                   | Verdict                                           | Action                                                                                            |
| ---------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `integration_subscriptions`  | **EMPTY** — the collection does not exist         | Safe to switch the dispatcher off. It polled ~290k times in 3.4 days, `lastDeliveredEvent: null`. |
| Redis-publisher registration | **HAS DATA — 3 active rows**, refreshed every 64s | **Do not switch off.** One writer per tenant; it is the ingest credential path.                   |
| operations-ledger settings   | **HAS DATA — 5 rows**                             | Do not switch off.                                                                                |
| Forensics search queue       | **EMPTY** — 0 rows across 13 tables               | But see below. It is **Postgres on the Keycloak Cloud SQL instance**, not Mongo.                  |

#### Two corrections that change other people's conclusions

**The operations-ledger 403 diagnosis was wrong, and the blocker may already be gone.** An empty
`enabledSiteIds` means _allow all sites_, so it cannot produce a 403. The real cause is that the
settings row did not exist on 2026-07-18 when the 403 was recorded — it was created on
2026-07-19. Both target tenants are `enabled: true` today. **This carried blocker should simply
be re-tested.** Sparemate is `enabled: false` and will still 403, legitimately.

**Two of these workloads are not idle — they are failing silently.** `redis-publisher-bridge` is
rejecting **100%** of the messages it polls, ~2/sec, which is where 12.4% of the log bill comes
from. `forensics-service` is rejecting inbound callbacks, so its empty queue means
_misconfigured_, not _unused_ — deleting it would delete the evidence. Also found:
`watchlist-service` times out on a dependency every 3 seconds and its projection is not running.

**Incidental but important: 2.5% of all production requests return HTTP 500.**

### A1 result — the bill is ~$429/mo, and almost none of it is caused by code

Full report: `artifacts/web-simplification/live-gcp/billing.md`.

**There is no invoice.** No BigQuery billing export exists on billing account
`01414B-7C1A93-C9D96D`, and the Budgets and Recommender APIs are not enabled. So these figures
are Google's **live list prices** (Cloud Billing Catalog API) multiplied by **30 days of measured
usage** (Cloud Monitoring API). Priced usage, not a bill — but the usage half is real.

**≈ $429/month** (≈$482 before sustained-use discount):

| #   | Line                                                            | $/mo   |
| --- | --------------------------------------------------------------- | ------ |
| 1   | GKE node VMs — `e2-standard-4` + `e2-standard-2`, with SUD      | 123.39 |
| 2   | **Regional** control-plane fee (free-tier credit is zonal-only) | 73.00  |
| 3   | Cloud NAT — 1,029.8 GiB processed                               | 52.03  |
| 4   | Memorystore Redis Basic M1, 1 GiB, persistence off              | 45.99  |
| 5   | 4 load-balancer forwarding rules (moving 2.06 GB all month)     | 40.18  |
| 6   | Cloud SQL `db-g1-small` — Keycloak only                         | 26.02  |
| 7   | Internet egress, 204.7 GiB                                      | 24.56  |
| 8   | 204 GiB `pd-balanced`                                           | 24.48  |
| 9   | Managed Prometheus, 226M samples                                | 13.59  |

**Roughly $210/mo is fixed platform overhead**, charged whether or not a single request arrives.

#### Three more survey claims refuted by live data

- **The per-request INFO log cost $0, not $65–90/mo.** Whole-project log ingestion is 17.98 GiB
  against a 50 GiB free tier — 36% of free. The interceptor change in `4a497e13` is still a good
  change on noise grounds, but it saved no money and was never going to.
- **Node utilisation is not 34%** — `rollout-e2` 87%, `app-e2` 72%, 4,529m of 5,851m allocatable.
  Independently matches A2. The workload does not fit on one node.
- **The bucket lifecycle rule is worth under $1/mo.** Total storage is 22.5 GB; recordings hold
  1.66 GB live and **zero** noncurrent bytes. The survey called this "the largest uncapped cost
  line in the product". It is the smallest. Also found: zero orphaned disks, zero snapshots,
  zero idle IPs — the usual cleanup wins are already clean.

#### Real savings — about $182/mo (42%), and not one is a flag flip

| Change                                                      | $/mo   | Cost of doing it                                                                                            |
| ----------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------- |
| Regional → zonal control plane                              | 73.00  | Cluster rebuild. Data plane is _already_ single-zone: mongodb and Cloud SQL both pinned to `asia-south1-a`. |
| Memorystore → in-cluster Redis                              | 45.99  | Basic tier has no failover and persistence is already off, so nothing durable is lost.                      |
| Device/Tailscale ingest off Cloud NAT onto the existing NLB | ~28.00 | **The only line that scales with camera count.**                                                            |
| Retire the TURN load balancer                               | 21.90  | Only if confirmed unused.                                                                                   |

Note this list and A2's committed-use discount ($65.22/mo) are partly alternatives, not additive:
a CUD is priced against the machines you keep, so shrinking the platform first and committing
second is the right order.

### A2 result — the cluster is 77% full, not 34%, and deleting `rollout-e2` costs money

Full report: `artifacts/web-simplification/live-gcp/gke.md`. Measured, not estimated —
metrics-server is live.

- **2 nodes**, not the fleet the survey implied: one `e2-standard-4` (`app-e2`, zone a), one
  `e2-standard-2` (`rollout-e2`, zone b). Regional Standard cluster.
- **77.4% of CPU requested, 52.2% actually used.** The survey's 34% came from two errors: it
  divided by raw capacity rather than allocatable (5.850 vCPU, not 6), and it counted only app
  pods — omitting **2.279 vCPU of GKE system overhead, 46% of all CPU requested**. Every node
  carries a fixed 0.618 vCPU / 1.142 GiB of DaemonSets.
- **The "trimming pods saves nothing because we run at 34% of the floor" premise is void.**
  There is no comfortable floor; there is 306 mCPU of headroom.
- **`rollout-e2` is not empty.** 25 pods, 12 of them ours, 87% of its CPU requested. The survey's
  literal claim — that no pod selects it by name — is true and useless: six deployments have
  zone-spread `podAntiAffinity` and this is the cluster's only zone-b node. Deleting it pushes
  `app-e2` to 92% of allocatable, the autoscaler adds an `e2-standard-4` at **$129.51/mo to
  replace the $64.75 pool you deleted — a $64.76/mo loss.** Six PDBs already sit at
  `ALLOWED DISRUPTIONS: 0`. **The withdrawal of this deletion was correct; it is now closed.**

**Biggest real saving: a 1-year committed use discount — $65.22/mo (37%).** Verified against
asia-south1 SKUs: on-demand 6 vCPU / 24 GiB is $176.26/mo, 1-year CUD is $111.04/mo. No capacity
change, no topology change, no risk to the workload. 3-year saves $96.94/mo.

Ruled out with arithmetic, so nobody re-proposes them:

- **Autopilot costs $216.68/mo more** ($483.94 vs $267.26). 34 small pods each round up to the
  250 mCPU minimum = 8.5 billable vCPU.
- **Regional vs zonal management fee is identical** ($0.10/hr). But the $74.40/mo GKE free-tier
  credit applies only to zonal and Autopilot clusters, so a zonal rebuild would save ~$73/mo.
  Flagged, not recommended — though worth noting the regional cluster buys no real HA today,
  because every stateful component is a 1-replica StatefulSet on zonal disks in `asia-south1-a`.

Found while looking, unrelated to cost: the tailscale operator has **61 restarts**, `mqtt-bridge`
7, five services 1 each (all `Error`). `reports-service` has an HPA pinned `min=1,max=1` while
reporting `164m/150m` — permanently above its scale-up threshold with nowhere to go. `web` and
`iam-service` are stuck at 2 replicas by a 256Mi HPA memory target too tight to ever scale down.

## Track B — Finish Wave 1 (code deletion)

Intent: clear the items Wave 1 left pending. Each stays on its own commit so any one can be
reverted alone.

| #   | Task                       | Intent                                                                                                                                                    | Status                                                |
| --- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| B1  | `services/reports`         | Design docs compiled as TypeScript (~1,500 lines); a PDF branch that always throws; a fallback that POSTs to `quickchart.io`; the 60s cron fan-out.       | **done — −1,056 lines, plus a live defect found**     |
| B2  | `tools/architecture` gates | Survey claims 275 unreachable scripts / 54,827 lines. Verify the number before deleting — build the real reachability graph.                              | **analysed; deletion REVERTED pending your decision** |
| B3  | `apps/web` weight          | Nobody has measured the image or bundle. Unused deps, deps in the wrong section, `output: 'standalone'`. Image size is registry cost and cold-start time. | **done — −56.9 MB (−51%)**                            |

**Two claims are being independently re-derived, not trusted.** An earlier wave found four
survey rows were simply wrong (`/docs` is live and asserted by a named post-deploy gate; the 27
topology `*Payload` aliases are all used; `observability-boundary.ts` is consumed by
operations-ledger; and an empty `gatewaySenders` list proves nothing). Both B1 and B2 are
instructed to prove the claim before acting on it.

### B1 result — 1,056 lines deleted, and a production report defect uncovered

Full report: `artifacts/web-simplification/wave1-reports.md`. Not committed yet.

Tests **138/138 → 135/135** (the 3 lost are exactly the deleted ingestion spec). Build, eslint
`--max-warnings=0` and prettier clean; `contracts:check` unchanged at 280/277/58, so the service
boundary was not touched.

Deleted: `report-template.ingestion.ts` (−348) and its spec (−129); its re-export block (−9); and
`reports.service.ts:1970-2539` (−570) — a commented-out block plus an entire superseded PDFKit
renderer sitting **after** the live `return` in `renderBrandedPdf`.

**A defect worth more than the deletion.** The survey called the Playwright branch "dead code
that always throws — delete it". It does always throw, but it is the **configured production
default**: `deploy/helm/veyviz-hub/values.yaml:868` sets `report-renderer: playwright`, and the
Dockerfile installs no Chromium. So every production report enters that branch, throws, and
silently falls back to the legacy PDFKit output — discarding the enterprise HTML renderer's
result entirely. **Customers have been receiving the fallback report, quietly, for as long as
this has been configured.** That is a Dockerfile/values defect, not dead code; deleting the
branch as the survey advised would have made the degradation permanent and invisible. Left in
place deliberately.

Two more survey errors: `report-template.ingestion.ts` _was_ referenced (by
`report-template.builder.ts:29-36`) — it was deletable, but for a different reason than given, a
re-export chain terminating in nothing. And `quickchart` is not in `report-pdf.renderer.ts` at
all; the call is `reports.service.ts:2542`.

**Third-party egress, confirmed and left unchanged.** `new QuickChart()` POSTs unauthenticated to
`https://quickchart.io/chart`, sending a tenant site's per-hour visitor entry counts and per-hour
occupancy counts, with hour labels and localized series names. No tenant, site or report id goes
with it. Two live paths: the HTML path genuinely renders the charts; **the PDF path ships the
data and throws the result away**, because PDFKit ignores charts. Not removed — it feeds
delivered enterprise HTML reports, so killing it is a customer-visible output change on a
tenant-scoped path. The clean fix is self-hosting QuickChart (the library takes a custom `host`),
which ends the egress with zero output change. Note `services/api-gateway` also depends on
`quickchart-js`.

**Cron interval deliberately not widened.** The 60s tick is load-bearing: schedules are per-tenant
cron expressions matched at _minute_ granularity in each tenant's timezone and deduped by a
minute key, so a 5-minute tick would silently skip tenants. Real cost is ~3 indexed reads/minute
at today's tenant count. The survey was wrong to flag it.

### B2 result — the survey was right this time, but the deletion is REVERTED and awaits your decision

Full analysis: `artifacts/web-simplification/wave1-architecture-gates.md` (preserved).

**Working tree state: restored. All 362 files are back; nothing was committed.** The agent
deleted 157 files, but `context/CURRENT_TASK.md` lists this exact item under _"Not applied,
pending Product Owner decision"_. That decision has not been made, so the tree is back to the
authorised state. Re-applying takes seconds if you say go. Gates re-verified after the restore:
`contracts:check` 280/277/58, `architecture:guardrails` exit 0.

**The survey's 275 figure held up — the first of its rows that has.** Measured **273 files /
53,795 lines** unreachable from any executable root, against a claimed 275 / 54,827. A 0.7% error.

But **raw unreachable ≠ safely deletable**. Only 157 files / 31,720 lines qualify:

- **72 are `.test.mjs` files for gates that still run.** Their `.mjs` siblings execute on every
  `architecture:guardrails` run; only 3 architecture test files are named in `package.json`, so
  literally nothing invokes the other 72. That is a **missing test runner, not dead code** — and
  it is the survey's real modelling error.
- **44 more came back via live operator runbooks** that give explicit run commands
  (`docs/operations/database-ownership-runbook.md:12`,
  `docs/product-readiness/product-readiness-final-verification.md:53-61`). One of them,
  `check-phase-8s-final-production-onboarding-gate.mjs`, is a fan-in gate naming earlier phase
  gates, so promoting it pulled 44 files in transitively.

The glob-runner risk flagged up front does **not** exist — `.github/workflows/` references nothing
here, and the `readdirSync` calls in architecture scripts all walk `services/`, not the gate
directory.

**A separate problem this exposed: 11,655 lines of test coverage that nothing runs.** Those 72
orphaned test files are either worth wiring into an `architecture:test` script or worth deleting.
Leaving them unrun is the worst of the three options — they look like safety and provide none.

Also found, pre-existing and out of scope:
`check-phase-8z-product-architecture-rework-final-status.mjs:263-269` does `listFiles()` then an
unguarded `readFileSync`, so any file vanishing mid-scan crashes a live gate.

### B3 result — 57 MB off the web image from an 18-line config change

Full report: `artifacts/web-simplification/web-weight.md`.

`output: 'standalone'` was **already on**, so the win this task expected had already been taken.
The waste was elsewhere: the standalone file trace was **111.1 MB / 3,491 files**, and **45 MB of
it is the build toolchain** — `@swc/core` 24.5 MB, `@esbuild` 10.1, `typescript` 8.7, `webpack`
4.8, `babel-plugin-react-compiler` 3.7, `uglify-js` 1.2, `terser` 1.0. Cause:
`next/dist/server/next.js` statically references its dev pipeline, so the tracer follows both
branches, while production `server.js` runs `dev:false` and never loads any of it.

**Changed one file, 18 lines** — `outputFileTracingExcludes` in `apps/web/next.config.mjs`.

**111.1 MB → 54.2 MB, −56.9 MB (−51%)**, 3,491 → 2,353 files. `.next/static` (3.8 MB),
`.next/server` (8.6 MB), `public` (0.4 MB) and every First Load JS figure are **byte-identical** —
exactly the signature you want from a trace-only change. That is ~57 MB off every Artifact
Registry digest and every pod pull.

Gates: lint passes (2 pre-existing warnings), build exit 0, `tsc` exactly **38** errors — baseline
unchanged.

> **Outstanding proof, and the reason this is not "verified" yet.** The measurement comes from the
> `.nft.json` manifests, not from a built image: standalone assembly cannot complete on this
> Windows host (`EPERM: symlink` in `copyTracedFiles`), identically before and after, with
> `✓ Compiled successfully` both runs. **A Linux `docker build` plus one container start is
> required before this ships.** The failure mode is at least loud, not silent — a wrong exclude
> throws `MODULE_NOT_FOUND` at startup. Also, these were win32 binaries; on Alpine the swc/esbuild
> binaries are larger, so the real saving is probably bigger.

Biggest remaining win, not taken: **`sharp` + `@img/*`, 19.0 MB** (est. ~10–12 MB on musl).
Removable only via `images.unoptimized`, which changes what users see in three components. After
that, `recharts` is 376 KB in the first load of `/[locale]` (481 kB) and `/[locale]/analytics`
(454 kB) — fixable with `next/dynamic`, but that is a multi-file dashboard refactor and does not
touch image size. `@radix-ui/react-icons` is genuinely unused (zero imports repo-wide) but never
reaches the image anyway.

## Track C — Merge back before deploy

Intent: the user's requirement — mobile work from other sessions must ship with this.

| Step                                                                                 | Status                  |
| ------------------------------------------------------------------------------------ | ----------------------- |
| Identify spawn point: `codex/mobile-release-closure-integration-v1`                  | done                    |
| Merge parent's 11 mobile commits into this branch (`fd909e0e`)                       | done                    |
| Verify: contracts 280/277/58 unchanged, `@veyviz/shared` + `@veyviz/contracts` build | done                    |
| Merge this branch back into the parent                                               | **blocked** — see below |

### The blocker, stated plainly

The parent worktree `worktrees/closure-integration` has **667 uncommitted files** (628 modified,
40 untracked) belonging to a live session. Merging back would either clobber that work or fail.

More importantly: **uncommitted work cannot be deployed by anyone.** The stated reason for
merging back is "so the mobile changes being worked in other sessions get deployed too" — but
those 667 files are not in any branch, so no merge includes them. That session has to commit
first. Until then, a merge back would ship the 11 mobile commits that were already committed,
and none of the in-flight work.

Merging parent → here (done) was the safe half: it de-risks the eventual back-merge to a
fast-forward, and touched the other worktree not at all.

Two conflicts, both resolved by keeping both sides: `context/CURRENT_TASK.md` (both branches
prepended a log entry) and `libs/shared/src/index.ts` (parent added `./domain/timezone`, this
branch added `./domain/plate-text`).

---

## Deliberately not doing

- **Deploying.** Verdict is `NOT_READY` and no authorisation exists for this task.
- **Applying the Terraform bucket lifecycle rule.** Written in `289548db`, validated, not
  applied. An apply is a separate authorised step.
- **Deleting the `rollout-e2` node pool.** The survey's justification was withdrawn: it is
  rollout surge headroom, so "nothing selects it" is true and misleading. Needs a fresh
  decision on corrected facts. A2 is measuring it rather than assuming.
- **Deleting the recording-export worker RPC handlers.** Reverted once already — recordings is
  currently failing on device and undiagnosed; removing this would discard evidence.
- **Touching `apps/mobile`.** Frozen as rollback reference under MOBILE-001.

## Known pre-existing failures — not caused by this work, not being fixed here

- `check:i18n:arabic` — missing `page.reportRetryingTitle`, `page.reportRetryingDescription`.
- `deploy:readiness:static` — unresolved `<notification-delivery-retention-days>` and
  `<topology-service-tls-enabled>`.
- `tools/repo/check-large-files.mjs` — `apps/mobile/src/stitch/runtimeScreenAssets.generated.ts`
  at 11.24 MB.
- `live-transcoder.controller.spec.ts` — TS2345/TS2741; `.default()` fields are optional on
  `z.input` but required on `z.infer`, and the spec is typed against the output type. Hidden
  until now because `nest build` excludes `*.spec.ts`.
