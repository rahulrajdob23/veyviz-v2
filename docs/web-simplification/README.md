# Veyviz simplification report

Four area surveys were written, then an independent adversarial review re-checked the eight
load-bearing claims against source. Where the review corrected a number, the corrected number is
used here. The section files are in `docs/web-simplification/sections/`.

Nothing in this report is authorised to land. The release verdict in `context/CURRENT_TASK.md` is
still `NOT_READY`. The waves describe order and risk, not permission.

---

## 1. Verdict

The uncomfortable part first: the biggest single lever is not code, and shrinking the code will not
lower your Google bill. The cluster costs what it costs because of its minimum node size, not
because of what runs on it (see section 2). The codebase is genuinely fat in three specific
places, and lean almost everywhere else. The fat is: about 20 MB of committed tool output in
`services/graphify-out/` and `apps/graphify-out/` that nothing reads, about 55,000 lines of gate
scripts under `tools/architecture/` that no CI job and almost no package script can reach, and
about 10,000 lines of superseded code left behind by rewrites that were never finished (a second
IAM screen in `apps/web/components/settings/iam-manager.tsx`, a second push stack in
`services/alerts/src/services/mobile-push-device.service.ts`, a second legal service in
`services/legal/src/domains/legal.service.ts`, a second LPR command family in
`services/analytics/src/domains/lpr/`). The services themselves are not over-built. The gateway
auth stack, the live video plane, the recordings export machinery, the forensics facade split and
the shared libraries were all checked and all earn their keep. Roughly a third of what the survey
first flagged as waste turned out to be load-bearing, and section 6 lists it so nobody deletes it
later.

---

## 2. The cost story

### The part you will not like

Trimming pod CPU and memory requests saves nothing. This was reproduced directly by rendering the
production chart:

```
helm template veyviz-product deploy/helm/veyviz-hub \
  -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
```

33 workloads (30 Deployments, 3 StatefulSets), every one of them at 1 replica, requesting
**2.030 vCPU and 7.312 GiB in total**. The node pools in
`deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json:90-126` have a combined
minimum of **6 vCPU and 24 GiB**. So the whole product is using about 34% of the CPU the cluster is
obliged to keep running even when idle.

What that means in plain terms: you are paying for the cluster's minimum size, not for the
containers. You could switch off `integration-dispatcher`, `forensics`, `operations-ledger`, the
three `redis-publisher` pods and `cloud-processor` and **not remove a single node**. The bill would
not change. Every "right-size the pods" and "scale to zero" idea in the original survey was dropped
for this reason (`sections/4-platform.md:36`).

### What actually would move the bill, in order

1. **Node pool floor.** `rollout-e2` in
   `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json:109-126` is kept always
   warm. No workload has a node selector or toleration for it, and it carries no taints. Deleting
   it or setting min 0 saves about **$62 a month, $745 a year**. That is the single largest
   verified dollar figure in this whole report, and it is a Terraform change, not a code change.
2. **Cloud Storage with no expiry.** `deploy/terraform/modules/tenant-cell/main.tf:435-460` turns
   on object versioning for the recordings bucket and defines exactly one lifecycle rule, a move to
   NEARLINE at 30 days. There is no delete rule and no noncurrent-version rule anywhere in the
   Terraform tree. So deleting a recording in the product frees zero bytes, and every overwrite
   leaves a billed shadow copy forever. For a CCTV product this is the line item that grows without
   limit. I cannot price it from source because current bucket size is a live number.
3. **Cloud Logging.** `services/api-gateway/src/common/request-tracing.interceptor.ts:78-90` writes
   an unconditional INFO line for every HTTP request, carrying the same four dimensions that the
   Prometheus histogram two lines above already records. At a sustained 100 requests per second
   that is roughly **$65 to $90 a month** of log ingest; at 10 requests per second, about **$7 to
   $9**. The web BFF at `apps/web/app/web-api/[...path]/route.ts:81-95` already has the correct
   slow-request-only version to copy.
4. **Duplicate plate storage.** `services/analytics/src/services/analytics.service.ts:1211-1223`
   still writes every licence plate event into the analytics database even though
   `services/lpr` is the production authority and serves all the reads. Closing that halves plate
   row storage and plate write IOPS, and removes a second copy of vehicle personal data.
5. **Build time and repo weight.** 19,909,836 bytes of generated graph output across 696 files is
   committed under `services/graphify-out/` and `apps/graphify-out/`. That is **20.2% of the
   98.4 MB tracked repository**. It lives inside `services/`, so every Node image build uploads it
   to Cloud Build as part of the build context, roughly 20 times per full release. It is in every
   clone and every CI checkout.
6. **Idle database load.** Adding up the confirmed idle polling loops (IAM security outbox at 4 per
   second, `services/iam/src/domain/live-reader-security-outbox.dispatcher.ts:43`;
   `integration-dispatcher` at 1 per second; the recordings export worker at every 2 seconds,
   `services/recordings/src/services/recording-export.worker.ts:50-58`; the alerts and
   mobile-experience 5 second timers; the reports 60 second cron) the platform performs on the
   order of **600,000 database operations a day per replica before any user does anything**. This
   does not show up as a separate bill line on a self-hosted MongoDB, but it is the floor under
   your CPU reservations and it is why nothing can be scaled down.

### What I could not price from source

Current bucket size and object count, actual request rate (so the logging figure is a range, not a
number), measured container image sizes (the 760 MB often quoted for `cloud-processor` is a budget
ceiling in `tools/docker/image-size-budget.json:45-46`, not a measurement), the actual node count
currently running, and Cloud Build minutes per release. All of those need a live read of the
project, not the repository.

---

## 3. Wave 1: safe now

Pure deletions and one four-line guard. Nothing here sits on an auth path, a tenant boundary, a
`/web-api` handler or the live video path. Where a gate reads a deleted file as text, the row says
so.

| What                                                                                        | Area             | Files                                                                                                                                                                                                                                                    | Saving                                                                                       | Risk                                                                                                                                                              |
| ------------------------------------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Committed code-graph tool output                                                            | Platform         | `services/graphify-out/`, `apps/graphify-out/`, allowlist line `tools/repo/check-large-files.mjs:10`                                                                                                                                                     | 696 files, 19,909,836 bytes, 20.2% of the tracked repo                                       | None. No importer, no manifest, no gate input. Add `graphify-out/` to `.gitignore` in the same commit                                                             |
| Unreachable architecture gate scripts                                                       | Platform         | `tools/architecture/` (keep `generate-architecture-inventory.test.mjs`, named at `tools/mobile/verify-release-evidence.mjs:87`)                                                                                                                          | 275 files, 54,827 lines                                                                      | Low, but see Wave 2 #8: these check nothing live, yet no CI job would catch a wrong deletion either                                                               |
| Dead web components, hooks, stores and routes                                               | Web              | `apps/web/components/reports/ReportTemplate.tsx`, `components/settings/iam-manager.tsx`, `components/atoms/webrtc-player.tsx`, `components/atoms/ptz-pad.tsx`, `store/analytics.ts`, `hooks/use-idle-logout.ts`, `app/[locale]/docs/page.tsx` and 7 more | 3,319 lines, 14 files                                                                        | None. Zero importers repo-wide. Each is a superseded twin of a file that stays                                                                                    |
| Legal service Postgres fork                                                                 | Reports/Legal    | `services/legal/src/domains/legal.service.ts`, `legal.controller.ts`, `legal.types.ts`, `src/persistence/legal-pg.ts`, `src/auth/internal-auth.ts`                                                                                                       | 754 lines, 43% of the package's non-spec source, plus the `pg` dependency                    | Low. Not in any module. One trap: run `pnpm run contracts:catalog` and `contracts:check`, because the generated catalog still names `domains/legal.controller.ts` |
| Forked mobile push stack in alerts                                                          | Alerts           | `services/alerts/src/services/mobile-push-device.service.ts`, `mobile-push-delivery.service.ts`, `iam-revocation.client.ts`, `src/models/mobile-push-device.model.ts` and their specs                                                                    | 1,237 lines, 7 files                                                                         | None. Not providers in `alerts-core.module.ts`; the model is not registered so it could not start if it were                                                      |
| Second, unwired alert projection dispatcher                                                 | Alerts           | `services/alerts/src/services/alerts-notification-projection-dispatcher.ts`, `mobile-experience-projection.client.ts` and specs                                                                                                                          | 642 lines, 4 files                                                                           | None, and keeping it is the risk: switching its flag on would double-claim the rows `mobile-experience` already pulls                                             |
| Report design docs compiled as TypeScript                                                   | Reports          | `services/reports/src/templates/veyviz_enterprise_report_template.html`, `templates/README.md`, `services/reports/src/services/report-template.ingestion.ts` and spec                                                                                    | 1,500 lines, 4 files                                                                         | None at runtime. Move the HTML to `docs/` if a designer uses it as reference                                                                                      |
| Superseded forensics persistence files                                                      | Media            | `services/forensics/src/persistence/forensics-read-model.ts`, `forensics-pg.ts`, `forensics-dispatch.types.ts`, exclude list at `tsconfig.build.json:8-9`                                                                                                | 877 lines, 3 files                                                                           | None. Two are already excluded from the build, so production is provably unchanged                                                                                |
| Unreferenced logo assets                                                                    | Web              | `apps/web/public/archived logos/` (5), `public/emblem.png`, `public/emblem white.png`, `public/veyviz_logo white.png.png`                                                                                                                                | 434,399 bytes of the 897,377-byte `public/` tree                                             | None. `apps/web/lib/brand-assets.ts` is the live list and names none of them                                                                                      |
| Decision records written as schemas, and the gate policing them                             | Libs             | `libs/contracts/src/workflow-boundary.ts`, `workflow-eventing.ts`, `observability-boundary.ts`, `tools/architecture/check-phase-12l-observability-closure.mjs`                                                                                           | 397 lines plus an ~880 line gate                                                             | None. No importers. The decisions already live in `context/DECISIONS.md`                                                                                          |
| Unhandled recording-export RPC commands                                                     | Media            | `services/recordings/src/domains/recording-exports/recording-exports.controller.ts:25-53`, `libs/contracts/src/api-gateway-commands.ts:333-338,652-670`                                                                                                  | ~110 lines, 6 internal mutation endpoints off the surface                                    | Low. All six have empty sender lists. Needs `contracts:catalog` and an edit to `recording-exports.controller.spec.ts:6-10`                                        |
| Stale compiled files checked into `libs/shared/src`                                         | Libs             | `libs/shared/src/index.js`, `index.d.ts`, `types.js`, `constants.js`, `schemas/alert.js`, `schemas/device.js` and their siblings                                                                                                                         | 15 files                                                                                     | None, and they are actively harmful: `index.js` re-exports 4 modules where `index.ts` re-exports 38                                                               |
| Dead `libs/shared` files and orphan aliases                                                 | Libs             | `libs/shared/src/constants.ts`, `src/domain/group.ts`, `src/schemas/device.ts`, 3 re-export lines in `src/index.ts`                                                                                                                                      | 3 files, 40 lines                                                                            | None. Zero occurrences of any exported name anywhere. `schemas/alert.ts` stays                                                                                    |
| Unreferenced root scripts                                                                   | Platform         | `package.json`                                                                                                                                                                                                                                           | 49 of 227 entries                                                                            | Low. Keep `check:tenant-isolation:boundary`, `check:tenant-data-plane-boundary`, `check:tenant-isolation:live`, `backup:vm`, `restore:vm`                         |
| Analytics tab polls the backend in hidden tabs                                              | Web              | `apps/web/app/[locale]/analytics/page.tsx:1126`, `components/dashboard/hub-dashboard.tsx:2262`                                                                                                                                                           | ~2,880 requests a day per backgrounded tab, 4-line change                                    | None. Copies the `document.visibilityState === 'visible'` guard the dashboard already ships                                                                       |
| Scheduled-report cron does a collection-wide `distinct` plus one query per tenant every 60s | Reports          | `services/reports/src/services/reports.service.ts:394-403,837,842,850`, `report-settings.service.ts:162-165`                                                                                                                                             | ~7,200 Mongo queries a day at 4 tenants, growing linearly                                    | Low. One `find()` replaces the fan-out. Each run keeps its tenant-scoped signature                                                                                |
| Dead upload path in recordings storage                                                      | Media            | `services/recordings/src/services/storage.service.ts:107-140,174-180,212-229`                                                                                                                                                                            | 59 lines                                                                                     | None. `uploadDataUrl`, `inferExt` and the private `buildUrl` have no caller. `buildPublicUrl` stays                                                               |
| `analytics.tree_grid` query, command and route with no caller                               | Analytics        | `services/analytics/src/services/analytics-queries.service.ts:445-529`, `analytics-core.controller.ts:33`                                                                                                                                                | 130 to 150 lines, one fewer public surface                                                   | Low. Four sibling commands were checked the same way and all have callers. Needs `contracts:catalog`                                                              |
| Topology one-off payload type aliases and unused K8s ConfigMap types                        | Topology         | `services/topology/src/domains/topology/topology.controller.ts:10-56`, `src/services/runtime-config-refresh.types.ts:52-58,81-88,90-93`                                                                                                                  | 68 lines, 1 file                                                                             | None. Type-level only, erased at compile time                                                                                                                     |
| Unused topology runtime dependencies                                                        | Topology         | `services/topology/package.json:31,34,40,42,44,45,54`                                                                                                                                                                                                    | `ws` and `node-forge` and their trees out of the production image, 5 dev deps, 1 dead script | None. Zero occurrences across all 79 source files                                                                                                                 |
| Unused web dependencies                                                                     | Web              | `apps/web/package.json` (`uuid`, `@types/uuid`, plus `html2pdf.js` with the row above)                                                                                                                                                                   | 3 dependency entries                                                                         | None. `@radix-ui/react-icons` is **not** in this row, see section 6                                                                                               |
| Redirect-only page files                                                                    | Web              | `apps/web/app/[locale]/setup/redis-publishers/page.tsx`, `setup/service-clients/page.tsx`, `setup/service-clients/[clientId]/page.tsx`, `next.config.mjs`                                                                                                | 3 files, 23 lines, 3 fewer compiled routes                                                   | Low. Same URLs, same redirect type. Authorisation is on the destination via `MenuRouteGate`                                                                       |
| No-op autoscalers                                                                           | Platform         | `deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml`, `autoscaling-vpa.yaml`                                                                                                                                                                          | 8 Kubernetes objects (reports HPA min 1 max 1, plus 7 VPAs at `updateMode: Off`)             | Low. Update `tools/deploy/veyviz-product-hpa-right-sizing.test.mjs` in the same commit                                                                            |
| Duplicated small dead code in live plane and analytics                                      | Live / Analytics | `services/live-transcoder/main.py:300-311`, `services/signaling/src/viewer-session-types.ts:150` and 3 siblings, `services/analytics/src/domains/runtime-domain.ts`                                                                                      | 52 lines                                                                                     | Low. Do not reformat the ICE handler region of `services/signaling/src/index.ts`, a spec reads it as raw text                                                     |
| Six private copies of the plate-text normaliser                                             | Analytics / LPR  | `services/analytics/src/services/analytics-queries.service.ts:2541-2546`, `services/lpr/src/domains/lpr-authority.service.ts:914` and 4 more                                                                                                             | ~30 lines net                                                                                | Low, and this is a correctness win: two of the copies gate allow and deny matching, so a plate could match in one service and miss in another                     |
| Junk file                                                                                   | Web              | `apps/web/lint-output.txt`, 5 dead exports in `apps/web/lib/operations-ledger.ts` and `lib/menu-config.ts`                                                                                                                                               | 1 committed log, ~5 functions                                                                | None                                                                                                                                                              |

**Wave 1 total: approximately 10,100 lines of source and 331 files deleted, plus 20.3 MB of
committed binary and generated content (19.9 MB of graph output and 434 KB of unused images).**

---

## 4. Wave 2: needs your decision

Eight yes-or-no questions. Each states the saving and the risk of saying yes.

### 1. Cap `analytics-service` at one replica?

`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:205-207` allows analytics to run up
to 6 pods. The code is not built for that: a global 07:00 cron with no lock, per-process in-memory
counters flushed every 500ms, and a Redis `xread` loop with no consumer group and no persisted
cursor (`services/analytics/src/services/analytics.service.ts:321,344-369,416-447`). The same chart
file caps `reports-service` at 1 for exactly this reason at `:216-220`, with a comment saying so.

**Yes saves:** up to 5 pods of worst-case bill, and removes a configuration in which your dashboard
numbers can be silently wrong (6 copies of the cron, 6 duplicate stream deliveries).
**Yes risks:** if analytics genuinely needs more than one pod under load, dashboards go stale.
Recoverable by raising the cap. No gate catches this either way.

### 2. Add lifecycle rules to the recordings bucket?

`deploy/terraform/modules/tenant-cell/main.tf:435-460` has versioning on and no delete rule. Two
parts. The noncurrent-version expiry rule can land immediately and touches only superseded
generations, never a live object. The delete-after-N-days rule needs a number from you, because
retention age is a contractual and legal figure, not an engineering one.

**Yes saves:** every shadow copy in the bucket, and it makes the delete button in the product
actually free storage. This is the largest uncapped cost line in the product.
**Yes risks:** if a retention age is set too short, evidence is gone permanently. The noncurrent
rule alone carries essentially no risk. Requires a Terraform apply, which `NOT_READY` does not
currently authorise.

### 3. Delete the always-warm `rollout-e2` node pool?

`deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json:109-126`. No workload selects
it, it has no taints, and `app-e2` already autoscales 1 to 6.

**Yes saves:** about $62 a month, $745 a year. The largest verified dollar figure in this report.
**Yes risks:** rollouts wait for a node to boot instead of landing on a warm one, so upgrades are
slower. Note the survey's claim that no gate protects this pool is wrong:
`tools/deploy/validate-veyviz-product-greenfield-config.mjs` checks it and would fail loudly at
deploy preflight, before production, so a bad edit is caught early.

### 4. Switch off the workloads that appear to have no input?

Four candidates, all the same shape: they run, they poll, and their inputs look empty by
construction. `integration-dispatcher` (`services/integration-dispatcher/src/main.mjs:120-135`,
polling a Mongo collection whose only writer in the entire repo is a different Postgres table in
`services/device-identity/src/persistence/integration-subscription.store.ts`); the three
`redis-publisher` pods plus a Tailscale proxy and a 2Gi disk
(`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:1012-1025`, production defines no
publishers key at all); `forensics` (processor flag is `false` at `:729`, so every queued search
returns at the worker's first line); `operations-ledger` (production returns 403 for it, per
`context/CURRENT_TASK.md`).

**Yes saves:** honestly, almost no money, because of the node-floor problem in section 2. It saves
about 86,400 pointless Mongo queries per day for the dispatcher, ~17,280 no-op log lines a day from
the bridge, a 2Gi disk, one Tailscale node, and four databases out of the nightly backup set.
**Yes risks:** all four emptiness claims are inferred from source, not measured against the live
cluster. If any tenant does have a webhook subscription or a publisher registered, delivery stops
silently with no alarm. **Do not answer this one from the repository. It needs a live read of four
Mongo collections first.** For `operations-ledger` the likely correct answer is the opposite: the
Helm tenant catalog advertises the module while the settings authority refuses it, so the fix may
be repairing the settings, not disabling the service.

### 5. Formally close the LPR migration?

`services/lpr` is the production authority. Analytics still carries a full 15-command shim
(`services/analytics/src/domains/lpr/`, plus 1,006 lines in `analytics-queries.service.ts`) and
still writes every plate into a second database. The adversarial review made this stronger, not
weaker: `services/lpr/src/contracts/lpr-command-contracts.ts:51` sets
`requestTimeFallbackToAnalytics: false`, proven by
`lpr-authority-routing.service.spec.ts:37-60`, so the shim has **zero request-time callers today**.
It has no safety role.

**Yes saves:** about 1,800 lines, 17 catalog commands, one Mongo write and one internal call per
plate detection, the `lnprEvent` collection, and a second copy of vehicle personal data.
**Yes risks:** five fetch sites in `apps/web/hooks/use-lnpr.ts:177,201,245,284,370` must move to
`/api/lpr/*` first, or the web LNPR screen breaks. Mobile already reads the native path, so
`apps/mobile-next` is unaffected. Two architecture gates assert the old command names and need
updating in the same change.

### 6. Cut the per-request overhead on the human request path?

Two things run on every request a person makes. First, `LegalAcceptanceGuard`
(`services/api-gateway/src/auth/legal-acceptance.guard.ts`) adds one RPC hop and 5 Mongo operations,
three of which re-upsert the same compile-time constants every single time
(`services/legal/src/legal.service.ts:265-292`). Second, the unconditional INFO log at
`services/api-gateway/src/common/request-tracing.interceptor.ts:78-90`, duplicating a Prometheus
histogram two lines above. Scope correction from the review: machine ingress (device mTLS and
service clients) is exempt from the guard, so this is web and mobile human traffic only.

**Yes saves:** three wasted database round trips per human request outright by seeding the
documents at boot, and the remaining hop and two reads for most requests with a short TTL cache
keyed on tenant plus principal. Plus roughly $65 to $90 a month of Cloud Logging at 100 requests
per second, $7 to $9 at 10.
**Yes risks:** a cache on a legal-acceptance check must be invalidated on accept, or a user who has
just accepted keeps getting blocked for the cache lifetime. Errors log separately at
`request-tracing.interceptor.ts:66-73`, so removing the INFO line hides no failures.

### 7. Reports: is the enterprise-styled PDF a customer commitment, and may tenant data leave the cluster?

Two live findings in one place. `services/reports/src/services/report-pdf.renderer.ts:116-123`
selects the Playwright branch in production, but no Chromium is installed: the Dockerfile never
runs `playwright install` and the runner stage copies only the pruned output. `chromium.launch()`
throws on every call and the catch swallows it, so every report has quietly been the plainer PDFKit
one. Separately, `report-pdf.renderer.ts:151-205` POSTs per-tenant hourly footfall and occupancy
figures to the public `quickchart.io` API, with no host override anywhere and no egress restriction
in `deploy/k8s/base/reports/network-policy.yaml`.

**Yes (delete the branch, render charts locally) saves:** 14.5 MB out of the reports image, about
35 dead lines, two synchronous external round trips per report, and it stops tenant aggregates
leaving the cluster.
**Yes risks:** if the enterprise-styled PDF is something customers were promised, deleting the
branch makes that permanent instead of fixing the image. This one is a product answer, not an
engineering one.

### 8. Delete the unreachable gate scripts, and shrink `architecture:guardrails`?

275 files and 54,827 lines under `tools/architecture/` cannot be reached from any package script
or CI job. `architecture:guardrails` in `package.json` is a hand-written 79-step `&&` chain of 78
subprocess spawns. Zero architecture gates run in CI at all
(`.github/workflows/mobile-next.yml` is the only workflow). What they assert is that a committed
markdown or JSON record still contains specific words about migrations that finished and a cluster
that was retired.

**Yes saves:** 54,827 lines, and 2 to 4 minutes off every developer's guardrails run.
**Yes risks:** no CI job catches a wrong deletion, because no CI job runs these. Keep
`tools/architecture/generate-architecture-inventory.test.mjs`, which is named in the release
evidence list at `tools/mobile/verify-release-evidence.mjs:87`. Git history keeps the audit trail
either way, so the real question is whether you still need the in-tree copy.

**Smaller Wave 2 items not listed above**, carried in the section files: the drawing overlay's
private English dictionary (`apps/web/components/drawing/VideoCanvasOverlay.tsx:331-584`), the web
Dockerfile's six unnecessary graphics packages (`apps/web/Dockerfile:11`), collapsing the 26
web-BFF route files onto the generic proxy, the duplicate 465 KB Helm runtime bundle
(`deploy/helm/veyviz-hub/templates/runtime-bundle.yaml`), the dead `/api/dashboard/events` SSE
endpoint, the private renderer fork in `services/runtime-config-refresher/src/renderers.mjs`, the
orphan watchlist store in alerts, eight unusable indexes on the alerts collection, an alerts
retention policy, the ClamAV signature PVC, the reports NATS publisher, and the recordings export
worker's 2-second poll.

---

## 5. Wave 3: after release

Blocked because they touch something currently under test, currently broken, or requiring a
migration.

| What                                                                                                                          | Files                                                                                                                                                                 | Why blocked                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delete the 440-line mobile pass-through service                                                                               | `services/api-gateway/src/api/mobile/mobile-read.service.ts`                                                                                                          | Sits on the mobile read path that `apps/mobile-next` is being device-tested against right now                                                                                                                             |
| Consolidate 7 copies of the internal RPC client (834 lines to ~130)                                                           | `services/*/src/**/internal-tcp-client.ts`, `libs/internal-rpc`                                                                                                       | One copy lives in `mobile-experience`, which the app under test consumes. The merge must keep the hard failure when the CA file is missing                                                                                |
| Live transcoder: back off the 1 Hz demand poll, cap fallback streams at 15fps/640px, add per-tenant slot reservation          | `services/live-transcoder/main.py:1074,1187,212-214`, `services/signaling/src/live-control-service.ts:508-573`                                                        | All three move video. The slot item matters: the claim key is the target path alone, so the first tenant to fill the four slots keeps them, and one production tenant has five cameras                                    |
| Make the IAM security outbox adaptive instead of a flat 250ms poll                                                            | `services/iam/src/domain/live-reader-security-outbox.dispatcher.ts:43`                                                                                                | It drains authorisation revocations. Must be adaptive backoff, not a slowdown, so the 250ms cadence returns the moment an event appears                                                                                   |
| Fold the three delivery-outbox workers onto a shared base (~1,400 duplicated lines)                                           | `services/{alerts,reports,mobile-experience}/src/services/delivery-outbox.service.ts`                                                                                 | Three services, three owners. Only ~711 of the lines are genuinely common                                                                                                                                                 |
| Gate the push adapter and its 5s timer on `pushEnabled`, delete the push registration migration, slow the alert fact consumer | `services/mobile-experience/src/services/mobile-push-delivery.service.ts:44-47`, `mobile-push-registration-migration.service.ts`, `alert-fact-consumer.service.ts:54` | All inside `mobile-experience`, the backend the device test is exercising                                                                                                                                                 |
| Remove `VaultService`, the retired third signed-URL path                                                                      | `services/recordings/src/services/vault.service.ts`, `services/api-gateway/src/services/vault.service.ts`                                                             | Recordings is already failing on device for both tenants. Do not touch the signed-URL path until that is diagnosed, or this cleanup gets blamed for it                                                                    |
| Fold `legal-service` into `iam-service`                                                                                       | `services/legal/`, `libs/data-authority`                                                                                                                              | A data-authority change on an auth-adjacent path: cross-database denial rules, Terraform secret wiring, and a data migration with rollback proof the package's own `migration-rollback-proof.ts` records as not performed |
| Converge `getKpis` and `getGlobalKpis`                                                                                        | `services/analytics/src/services/analytics-queries.service.ts:221-308,314-438`                                                                                        | The mobile Dashboard reads these. Converging them will change numbers on screen, so it cannot land mid device-test                                                                                                        |
| Merge the two near-identical stream-lease hooks                                                                               | `apps/web/hooks/use-sd-h264-lease.ts`, `use-viewer-hd-lease.ts`                                                                                                       | Both live, and these leases meter transcoder work                                                                                                                                                                         |
| Remove the legacy Redis-authority read path in the watchlist store                                                            | `services/watchlist/src/services/watchlist.store.ts`                                                                                                                  | 400 to 700 lines, but 15 tenant-isolation assertions target this file and the spec needs rewriting                                                                                                                        |
| Retire `runtime-config-refresher`                                                                                             | `services/runtime-config-refresher/`                                                                                                                                  | Zero production cost, but it is still the only producer of the generated VerneMQ ACL and camera manifests that `pnpm run release:docker:verify` depends on. Wire the controller into Compose first                        |

---

## 6. Refuted, and load-bearing

This section exists to stop the next person deleting something that matters.

**Looks like waste, is not:**

- **Pod requests and scale-to-zero.** Fully refuted. 2.030 vCPU across 33 workloads against a
  6 vCPU node floor. There is nothing to squeeze.
- **`forensics-dependency-facade`** (`deploy/helm/veyviz-hub/templates/forensics-dependency-facade.yaml`)
  looks like a redundant proxy. It is the only pod holding `INTERNAL_SERVICE_TOKEN` and `REDIS_URL`,
  which keeps them out of the pod terminating untrusted external callbacks. A gate asserts that
  split. It also has no resources block at all, so it reserves nothing.
- **Collapsing all 31 `withInternalToken` copies** onto one shared helper. At least 6 read
  owner-specific tokens (`services/api-gateway/src/api/iam/iam.service.ts:260`, `device.service.ts:50`,
  `redis-publishers.service.ts:182`). Collapsing them reverts a per-owner token boundary, and **no
  test catches it**, because unit tests and local Compose set the plain env var while production
  mounts per-owner files. This looked like the biggest safe cleanup in the gateway. It is neither.
- **`@radix-ui/react-icons`.** Genuinely unused, but removing it regenerates `pnpm-lock.yaml`
  without the importer entry and fails `check:react-type-isolation`, which sits in the release gate
  bundle at `tools/quality/ci-release-gates.mjs:48`. Needs a coordinated three-file edit, which is
  why it is not in Wave 1.
- **The separate publisher-gateway Redis** (`redis-publisher-gateway.yaml:110-146`). Deliberate
  blast-radius boundary for externally reachable traffic. Keep it separate even if the workloads
  above it get gated off.
- **`dashboard.snapshot`, `dashboard.history`, `dashboard.events`.** Flagged as having no handler.
  They are live, registered by indexing into a constant array that the catalog scanner cannot
  resolve. The 225 entries with empty `gatewaySenders` are also live: that field tracks gateway
  callers only.
- **`services/signaling/src/index.ts:12,17`.** Two modules that look unimported are imported without
  a file extension.
- **`date-fns` in the web app.** Live, three imported symbols.
- **`policy-audit`, `iam` and `device-identity` as separate services.** All three earn their
  deployment. Folding `policy-audit` back is a deliberate boundary regression for about 100m of CPU
  that section 2 shows you cannot bank anyway.
- **The gateway auth stack, DTO layer and rate limiting.** Checked and clean. Zod over
  `@veyviz/shared`, no class-validator duplication, exactly one rate-limit implementation.
- **`API_GATEWAY_ROUTE_GROUPS`.** Production runs 2 of 8 route groups as separate deployments. The
  mechanism is doing its job.
- **Per-camera stream conversion and teardown.** Already correct: demand is aggregated per camera,
  teardown is demand-driven with fencing tokens, passthrough is preferred over re-encode.
- **`libs/shared` vs `libs/contracts` duplication.** Zero exported name collisions. Both are lean.
- **The 44 topology RPC commands.** All 44 have real senders.

**Numbers the survey got wrong, corrected:**

- `cloud-processor` is not "the largest image at 760 MB". 760 is a budget ceiling in
  `tools/docker/image-size-budget.json:45-46`. No measured image size exists in this repo. Its
  Deployment does not render at all under production values, so its runtime cost is already zero,
  not "replicas: 0". `docs/product-readiness/cloud-processor-zero-replica-proof.md:25-28` is stale
  and says otherwise.
- `integration-dispatcher` reserves 10m CPU / 64Mi, not 100m/192Mi. The survey read the Kustomize
  base; production renders from `runtime-bundle-cost-cell.yaml`.
- The graphify output is **larger** than claimed, not smaller: 19,909,836 bytes across 696 files,
  20.2% of a 98.4 MB tracked repo, against a claimed 11 MB and 16 MB.
- The alerts delivery layer is not triplicated. `delivery-job.model.ts` is three genuinely
  different files (188/150/179 lines) with real field differences and must not be merged blindly.
  The three outbox services share about 711 lines of a 974/776/1,239 split.
- The legal guard runs on every **user-principal** request, not every request. Device mTLS and
  service clients are exempt, so alert, media and MQTT ingest do not pay it. The 5 operations run
  in 3 waves, not 5 serial trips, and the 3 upserts write identical values so Mongo skips the oplog.
- `runtime-config-refresher`'s 2-second poll has zero production cost. It runs only in the Compose
  and VM mirror.
- The web dead-export claim of "38 exports, ~150 lines" is really about 5 exports. The "58 dead
  locale keys" claim came from a text heuristic, and `check:i18n:arabic` is **already failing** on
  2 missing keys before anyone touches it.
- The `rollout-e2` pool **is** protected by a gate:
  `tools/deploy/validate-veyviz-product-greenfield-config.mjs`.

**Found while checking, not a saving, worth knowing:**

- ROI polygons and camera feature metadata (`services/topology/src/services/polygons.service.ts`,
  `features.service.ts`) are stored only in Redis with no Mongo model behind them. That contradicts
  the stated rule that Redis is never the source of truth. Fixing it is work, not a saving.
- Production has been shipping the plainer PDF for as long as the Playwright flag has been set,
  because the browser was never put in the image and the exception is caught. That is a live
  quality regression wearing the costume of a dead-code finding.

---

## 7. What I could not verify

Everything below needs a live read of the production project or a running cluster. None of it can
be answered from this repository, and no decision that depends on it should be taken from this
report alone.

1. **Whether four "empty" collections are actually empty.** The `integration_subscriptions`
   collection, the publisher registration store, the `operations-ledger` settings collection, and
   the forensics search queue. Emptiness is inferred from the absence of a writer in source. Wave 2
   question 4 hangs entirely on this.
2. **Current Cloud Storage size, object count and shadow-copy volume** in the recordings bucket. The
   lifecycle finding is structurally certain; the dollar value is not.
3. **Actual production request rate.** The Cloud Logging estimate is a range from $7 to $90 a month
   because I have no measured requests per second.
4. **Measured container image sizes.** No measurement exists anywhere in the repo, only budget
   ceilings. So the "14.5 MB Playwright" and "760 MB cloud-processor" figures are both sourced from
   configuration, not from a registry.
5. **Actual node count running today**, and therefore the true baseline bill. The $62/month for
   `rollout-e2` is derived from the machine type in the tfvars, not from an invoice.
6. **Whether any BI tool, export or out-of-band consumer reads
   `lpr_analytics_summary_facts`** or the `lnprEvent` collection. Nothing in the repo reads them.
   Something outside it might.
7. **Real MongoDB query plans on the alerts collection.** The claim that 8 of its single-field
   indexes are dominated by existing compounds is derived from reading every query path in source.
   It should be confirmed against production plans before an index-drop migration.
8. **The customer's contractual retention period** for recordings and alerts. This is not an
   engineering number and I did not guess one.
9. **Whether Operations Ledger is meant to be live.** The Helm tenant catalog says yes for two
   tenants, the runtime says 403. Only the settings collection can settle it.
10. **Cloud Build minutes and cost per release**, so the 19.9 MB context upload saving is described
    in bytes and repetitions rather than dollars.
