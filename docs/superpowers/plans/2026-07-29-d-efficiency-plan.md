# Track D — app efficiency implementation plan (2026-07-29)

Spec: `docs/superpowers/specs/2026-07-29-cost-fit-program-design.md` §Track D items 1–5 + 7.
Findings source: `docs/web-simplification/cost-reduction-plan.md` (§1–§4).
Guardrails (binding, cite rows before touching a workload):
`docs/web-simplification/guardrails/workload-inventory.md` (rows cited per task),
`notification-delivery-matrix.md` (outbox pipeline + projection loop),
`external-client-contract-map.md` (mqtt-bridge exclusion in D7).

## Goal

Source-only changes that cut MongoDB idle load (~469 queries/min at zero traffic),
remove the reports-service exec-probe CPU burn (178m at idle), declare MongoDB's cache
ceiling, right-size its CPU request, and pilot single-file bundling — all executable
tonight except the HPA change, which needs a one-line Product Owner decision first.

## Constraints

- NO deploy, cloud mutation, image push, terraform apply, kubectl mutation. `NOT_READY` stands.
- Focused tests only (`--runTestsByPath ... --runInBand` or `node --test <file>`).
- Windows host; if pnpm mismatches, `npx pnpm@9.12.3 <args>`.
- Do not touch `context/`, `AGENTS.md`, `CLAUDE.md`, or files dirty in the shared main worktree.
- Conventional commits, lowercase first word after the colon. lint-staged: `*.mjs` gets
  prettier only (the known eslint parse gap on `tools/deploy/render-helm-runtime-bundle.mjs`
  does not block commits); `deploy/helm/**/templates/**` is prettier-ignored, so the
  regenerated bundles commit byte-exact.

## Corrections to the spec's Track D wording (verified against source)

1. **"Five missing Mongo indexes" is really four query shapes across six schema files.**
   Spec item 5 ("analytics scans") is NOT an index fix — cost-reduction-plan §2.1 item 5
   itself says the three `find({})` scans at
   `services/analytics/src/services/analytics.service.ts:3857-3887` have "No index
   applicable by construction". The only levers there are a longer refresh interval or
   event-driven invalidation — an interval/product decision, **deferred** (no task tonight).
2. **"Twelve pollers" is eleven table rows**, of which two must be excluded
   (reports `@Cron` scheduled generation; analytics registry refresh — always does work,
   "idle" undefined), and two un-listed pollers exist and are included (forensics
   dispatch worker, default **500 ms**; device-identity runtime projection worker, 1 s).
   `integration-dispatcher` `main.mjs:80` is Track E1's file — hands off.
3. **HPA cannot be values-only** — 256Mi is the shared default
   (`veyviz-product-premium-shared-cost.yaml:192`) inherited by every HPA without a
   per-workload override; the template always renders a memory metric and Helm `default`
   treats `''` as unset. Needs a template knob + a PO decision (task D5, blocked).
4. **There is no Kustomize base for MongoDB** — the StatefulSet is Helm-native at
   `deploy/helm/veyviz-hub/templates/mongodb.yaml` (mongod args :120-129).
5. **mqtt-bridge is not a NestJS service** (deps: mqtt, ws, ioredis, jose, pino — zero
   `@nestjs/*`), sits on the external-AI SD/HD policy path
   (external-client-contract-map; `src/index.ts:1120` sdEnabled retained publish), and
   its three `.spec.ts` files are wired to no runner. The bundling pilot swaps it for
   `services/policy-audit` (real Nest + pg + platform-express, jest wired).

---

## Task D1 — four missing Mongo index shapes across six schema files

Guardrail rows: alerts 4, recordings 11, lpr 13, reports 10, mobile-experience 21,
mongodb 8. Pure additions: no query, contract, or behaviour change. No `autoIndex:false`
exists anywhere in the repo, so Mongoose (default `autoIndex: true`) builds new schema
indexes at service startup — nothing to deploy tonight, the deploy rides Train 1.

Index keys are derived from each service's actual claim filter (all verified tonight):

1. `services/recordings/src/models/recording-export-job.model.ts` — append after :161:
   ```ts
   RecordingExportJobSchema.index(
     { expiresAt: 1, availableAt: 1, createdAt: 1 },
     { name: 'recording_export_worker_scan' },
   );
   ```
   Serves `nextWorkerTenant()` (`recording-export-jobs.service.ts:244-279`): its `$or`
   carries `$expr` branches that can never use index bounds, but the sort is exactly
   `{expiresAt:1, availableAt:1, createdAt:1}` — this index lets the `findOne` walk in
   sort order and stop at the first match instead of collection-scan + blocking sort
   every 2 s. The `$expr` residue is by construction (documented in the cost plan).
2. `services/alerts/src/workflow/alerts-outbox.store.ts` — append after :64:
   ```ts
   AlertsWorkflowOutboxSchema.index(
     { eventType: 1, status: 1, nextAttemptAt: 1, createdAt: 1 },
     { name: 'alerts_outbox_event_status_due' },
   );
   ```
   Serves `claimDueByEventType` (:172-204, filter `eventType` + `status:'pending'` +
   `nextAttemptAt`, sort `{nextAttemptAt, createdAt}`) and `recoverStaleClaimsByEventType`
   (:206-233, prefix `eventType`+`status:'claimed'`). `claimDue` (:234) has only spec-file
   callers — no index for it.
3. `services/lpr/src/domains/lpr-outbox.schemas.ts` — append after :50:
   ```ts
   LprOutboxEventSchema.index(
     { eventType: 1, status: 1, nextAttemptAt: 1, occurredAt: 1 },
     { name: 'lpr_outbox_event_status_due' },
   );
   ```
   Serves `claimPendingAnalyticsSummaryFact` (`lpr-outbox.service.ts:74-92`).
4. Three copies (three separate collections in three DBs — notification-delivery-matrix
   "Outbox pipeline"): `services/alerts/src/models/delivery-job.model.ts` (after :170),
   `services/reports/src/models/delivery-job.model.ts` (after :161),
   `services/mobile-experience/src/models/delivery-job.model.ts` (same block):
   ```ts
   DeliveryJobSchema.index(
     { channel: 1, provider: 1, status: 1, retryAfter: 1, createdAt: 1 },
     { name: 'delivery_job_provider_due_claim' },
   );
   ```
   Serves the claim `findOneAndUpdate` (verified in reports at
   `delivery-outbox.service.ts:616-644` and alerts ~:495-525: filter
   `channel`+`provider`+`status $in`+`retryAfter ≤ now`, sort `{retryAfter, createdAt}` —
   no `tenantId`, so the existing tenant-prefixed `delivery_job_due_claim` cannot serve it,
   and `createdAt` had no index at all).

Existing index spec tests use `expect.arrayContaining` / `.find(...)` — additions do not
break them (verified: `services/alerts/src/services/delivery-outbox.service.spec.ts:104-134`,
`services/reports/src/services/delivery-outbox.service.spec.ts:121-156`,
`services/recordings/src/models/recording-export-job.model.spec.ts:14-30`). Still extend
each of the three with one assertion naming the new index, so a future removal fails loudly.
mobile-experience has no delivery-outbox spec — its build is the check.
Note: alerts' `TenantIndexMaintenanceService` touches only agents/cameras/zones legacy
indexes — no conflict.

Verify:

```
npx pnpm@9.12.3 --filter @veyviz/recordings test -- --runTestsByPath src/models/recording-export-job.model.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/alerts test -- --runTestsByPath src/services/delivery-outbox.service.spec.ts src/workflow/alerts-outbox.store.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/reports test -- --runTestsByPath src/services/delivery-outbox.service.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/lpr build
npx pnpm@9.12.3 --filter @veyviz/mobile-experience build
```

Rollback: revert the commit. Reverting source does not drop indexes already built in a
live DB (harmless; drop manually if ever desired).

---

## Task D2 — adaptive-backoff helper + the four hottest pollers (78% of idle query volume)

Guardrail rows: iam 6, alerts 4, recordings 11, mongodb 8.

**Helper** — new `libs/shared/src/domain/adaptive-poller.ts`, exported from
`libs/shared/src/index.ts` (append `export * from './domain/adaptive-poller';`):

```ts
export type AdaptivePollerOptions = {
  activeIntervalMs: number;
  maxIdleIntervalMs: number;
  startJitterMs?: number; // default activeIntervalMs
  random?: () => number; // injectable for deterministic tests
};
export type AdaptivePoller = { stop(): void };
export function startAdaptivePoller(
  options: AdaptivePollerOptions,
  tick: () => boolean | Promise<boolean>,
): AdaptivePoller;
```

Semantics (~45 lines, setTimeout chain, never setInterval): first run after
`random() * startJitterMs` (start jitter — none of the 17 timer sites randomises today);
`await tick()`; returned `true` (did work) → next run in `activeIntervalMs`; `false` or
throw → next in `min(max(prev, activeIntervalMs) * 2, maxIdleIntervalMs)`; every timer
`.unref?.()`; `stop()` clears the pending timer and is idempotent. Active-interval
behaviour is byte-identical to today while claims return work.

`libs/shared` has no test script (only build/lint/format — verified `libs/shared/package.json`),
so the helper's jest spec lives where it executes: new
`services/alerts/src/services/adaptive-poller.spec.ts` importing
`startAdaptivePoller` from `@veyviz/shared`, using jest fake timers + injected `random`.
Cover: jittered start, stays at active while tick returns true, doubles to the ceiling on
idle, resets on next hit, survives a throwing tick, `stop()`.
Build `@veyviz/shared` first — services resolve it via `dist`.

**Call sites (each keeps its existing overlap guard; tick returns claimed>0):**

| Site                                                                        | Active                       | Ceiling | Notes                                                                                                                                                                             |
| --------------------------------------------------------------------------- | ---------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/iam/src/domain/live-reader-security-outbox.dispatcher.ts:43`      | 250 ms (literal, keep)       | **1 s** | make `pump()` return `true` when any `dispatchOne` was non-idle ('acked' or 'retry' both mean rows exist)                                                                         |
| `services/alerts/src/services/delivery-outbox.service.ts:128`               | `workerIntervalMs` (5 s env) | 30 s    | thread a claimed-count out of the drain pass; direct `requestDrain()` calls from `enqueueAndSend`/`registerAdapter` (:152, :162) stay — the active send path is timer-independent |
| `services/alerts/src/services/alerts-watchlist-projection-dispatcher.ts:40` | `intervalMs()` (5 s)         | 15 s    | `dispatchDue` already returns `{claimedCount}`                                                                                                                                    |
| `services/recordings/src/services/recording-export.worker.ts:73`            | `pollIntervalMs` (2 s env)   | 15 s    | `drain()` counts processed; tick awaits the drain promise                                                                                                                         |

**Honest latency statement (record in the commit message):** when there IS work, cadence
is unchanged. The first event after an idle stretch waits up to the ceiling, not the
active interval: an IAM live-viewer revocation arriving during idle waits ≤ 1 s
(today 250 ms); an alert's watchlist-match enrichment ≤ 15 s (today 5 s); an export
start ≤ 15 s (today 2 s). Alerts notification sends are NOT delayed — the enqueue path
calls `requestDrain()` directly in-process; the timer is retry/recovery only.

Idle Mongo load from these four drops from ~366 to ~74 queries/min worst-case-idle.

Verify:

```
npx pnpm@9.12.3 --filter @veyviz/shared build
npx pnpm@9.12.3 --filter @veyviz/shared lint
npx pnpm@9.12.3 --filter @veyviz/alerts test -- --runTestsByPath src/services/adaptive-poller.spec.ts src/services/delivery-outbox.service.spec.ts src/services/alerts-watchlist-projection-dispatcher.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/iam test -- --runTestsByPath src/domain/live-reader-security-outbox.dispatcher.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/recordings test -- --runTestsByPath src/services/recording-export.worker.spec.ts --runInBand
```

Rollback: revert the commit; each site degrades to its previous fixed `setInterval`.

---

## Task D3 — adaptive backoff, remaining seven pollers (+ explicit exclusions)

Guardrail rows: reports 10, mobile-experience 21, lpr 13, watchlist 14, forensics 15,
device-identity 20. Depends on D2 (helper must exist in `@veyviz/shared` dist).

| Site                                                                                                      | Active                             | Ceiling  | Notes                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/reports/src/services/delivery-outbox.service.ts` (timer in `onModuleInit`, class head :100-150) | 5 s env                            | 30 s     | same shape as alerts' delivery outbox                                                                                                                                                                                                                                                                                                                                                   |
| `services/mobile-experience/src/services/delivery-outbox.service.ts:118`                                  | 5 s env                            | 30 s     | same shape                                                                                                                                                                                                                                                                                                                                                                              |
| `services/mobile-experience/src/services/alert-fact-consumer.service.ts:54`                               | 5 s                                | **15 s** | mobile push latency after idle ≤ 15 s; claims go via RPC into alerts DB                                                                                                                                                                                                                                                                                                                 |
| `services/lpr/src/domains/lpr-analytics-summary.dispatcher.ts:34`                                         | 5 s env                            | 30 s     | `dispatchDue` returns `{claimed}`                                                                                                                                                                                                                                                                                                                                                       |
| `services/watchlist/src/services/watchlist-alert-policy.service.ts:62`                                    | 5 s                                | **15 s** | different refactor shape: drop `@Interval(5_000)` (`@nestjs/schedule`), add `OnModuleInit`/`OnModuleDestroy` + helper; `dispatchPending` must report claimed>0. Keep the ceiling small: this loop is the E2 stale-recipient RECOVERY path (notification-delivery-matrix :22-32); edits still dispatch immediately via `dispatchForTenant` (:58,:81-86), the timer only retries failures |
| `services/forensics/src/workers/forensics-dispatch.worker.ts:40`                                          | **500 ms** default (:19, keep env) | 15 s     | not in the cost plan's table but polls at 2× the rate of any 5 s poller                                                                                                                                                                                                                                                                                                                 |
| `services/device-identity/src/domain/runtime-projection-outbox.worker.ts:44`                              | 1 s default (:13-16, keep env)     | 30 s     | its `initialBackoffMs`/`maxBackoffMs` are per-row retry delays, unrelated — leave them                                                                                                                                                                                                                                                                                                  |

**Explicit exclusions (do NOT wrap these):**

- `services/reports/src/services/reports.service.ts:837` — `@Cron(EVERY_MINUTE)` scheduled
  report GENERATION on a deliberate singleton (prod values comment
  `veyviz-product-premium-shared-cost.yaml:223-225`, inventory row 10). "Back off when
  idle" = scheduled reports silently late. Untouched.
- `services/analytics/src/services/analytics.service.ts:426` (500 ms flush — early-returns
  at :1742-1749, costs Mongo nothing) and `:437` (60 s registry refresh — always does
  work; backing it off serves stale camera/agent/zone registry). Untouched. The three
  `find({})` scans behind it are an interval/event-driven product decision — deferred.
- `services/integration-dispatcher/src/main.mjs:80` — Track E1 is rewriting this poller's
  collection contract tonight. Touching it here collides. Untouched.

Verify:

```
npx pnpm@9.12.3 --filter @veyviz/reports test -- --runTestsByPath src/services/delivery-outbox.service.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/mobile-experience test -- --runTestsByPath src/services/alert-fact-consumer.service.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/lpr test -- --runTestsByPath src/domains/lpr-analytics-summary.dispatcher.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/watchlist test -- --runTestsByPath src/services/watchlist-alert-policy.service.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/forensics test -- --runTestsByPath src/workers/forensics-dispatch.worker.spec.ts --runInBand
npx pnpm@9.12.3 --filter @veyviz/device-identity test -- --runTestsByPath src/domain/runtime-projection-outbox.worker.spec.ts --runInBand
```

Rollback: revert; independent of D2's four sites.

---

## Task D4 — reports-service probes: exec → tcpSocket

Guardrail row: reports 10 ("reports, report email" — probes only change how kubelet
checks the pod, not what it serves). Finding: cost-reduction-plan §1 (9 Node cold starts
per minute forever; 178m CPU at idle vs 25m request).

Edits, all in `tools/deploy/render-helm-runtime-bundle.mjs`:

1. :1013 — add `'reports-service'` to the array:
   `if (['alerts-service', 'recordings-service', 'reports-service'].includes(deploymentName))`.
   The reports container port is named `tcp` (verified
   `deploy/k8s/base/reports/reports-service/deployment.yaml:80-82`), so
   `tcpProbe('tcp', 30, 20, 3, 1)` / `tcpProbe('tcp', 15, 10, 3, 1)` (:1132-1141) apply
   identically to its siblings.
2. Delete the now-dead `reports-service` branch :1019-1023.
3. Delete both dead builders: `reportsTcpMicroserviceProbe` (:1092-1108) and the
   already-caller-less `tcpMicroserviceProbe` (:1074-1090).

Regenerate BOTH committed bundles (the parity gate compares renderer output to the
committed files, so byteDelta 0 is the post-regen acceptance state, not a no-change claim):

```
npx pnpm@9.12.3 run deploy:helm:render:default
npx pnpm@9.12.3 run deploy:helm:render:cost-cell
```

`git diff` on the two bundles must show changes ONLY inside the reports-service
Deployment probe blocks; `grep -c ClientProxyFactory deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml`
must go 4 → 0.

Rewrite the consumer test `tools/deploy/helm-runtime-chart.test.mjs:1286-1304`
("runtime bundle makes reports probes honor internal service TLS") to instead assert the
reports-service Deployment carries `tcpSocket` liveness+readiness on port `tcp` and
`doesNotMatch(/ClientProxyFactory/)`.

Accepted semantics loss (one commit-message line): the probe no longer verifies Mongo
`readyState` via `health.ready` — identical probe depth to the other 31 workloads;
the RPC health commands stay served for the deep-health tooling.

Verify:

```
node --test tools/deploy/helm-runtime-chart.test.mjs
node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce   # byteDelta: 0, changedResources: []
```

Rollback: revert the commit (renderer + regenerated bundles + test travel together).

---

## Task D5 — HPA memory-metric fix for web/iam (ready, medium)

Guardrail rows: web 1 (entire browser product), iam 6 (all authorization).
Finding: cost-reduction-plan §3 — the 256Mi absolute memory AverageValue is the only
thing holding web and iam-service at 2 replicas (CPU idles at ~30m vs the 150m target).

**The decision that must come first (verified arithmetic):**

- `minReplicas` is 1 for web in prod values (:197-199) and the committed validator
  HARD-REQUIRES 1 (`tools/deploy/validate-veyviz-product-greenfield-config.mjs:289-303`).
- Dropping the memory metric ⇒ HPA computes `ceil(2×30m/150m)=1` ⇒ **web and iam settle
  at 1 replica on the current 2-node cluster** — exactly what cost-reduction-plan §3
  says not to do casually ("two replicas is the only thing making a node loss a
  degradation rather than an outage for the front door").
- The "512Mi guard" alternative is NOT availability-preserving: `ceil(2×146Mi/512Mi)=1`
  too — it reaches the same single replica, just via a live memory metric.
- The ONLY change that keeps 2 replicas is `minReplicas: 2`, which requires editing the
  validator and contradicts the single-node program direction.

**DECIDED 2026-07-30 — Product Owner chose (a):** _"drop the metric, consistent with your
coturn call."_ One replica each for web and iam-service is accepted, pre-adopting the
single-node trade (spec §Accepted trades 1). The reasoning is the same as the TURN decision
recorded in the e-defects plan Task 8: on a single-node cluster a second replica protects
against a pod crash but not against node loss, and node loss already takes the whole product
down. Spending ~256 MiB of an ~5 GiB workload budget for pod-crash-only protection on the
front door is not the trade this program is making. Revisit if the cluster ever has more than
one node — at which point `minReplicas: 2` becomes meaningful rather than decorative.

**Scheduling note (2026-07-30):** this task edits
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml`, which the deploy-efficiency
lane holds for tasks d6/e6. D5 must run AFTER that lane completes, not beside it.

**Implementation** (template + values + tests; NOT values-only —
256Mi is the shared default at prod values :192, inherited by every HPA; the template
`deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml:63-73` always renders a memory
metric and Helm `default` treats `''` as unset):

1. Template: wrap the memory metric block (:63-73) in
   `{{- if ne (toString $workload.memoryMetricEnabled) "false" }}` … `{{- end }}`.
2. Prod values `veyviz-product-premium-shared-cost.yaml`: add `memoryMetricEnabled: false`
   under `web:` (:197) and `iam-service:` (:232). Defaults untouched —
   `tools/deploy/veyviz-product-hpa-right-sizing.test.mjs:26-33` pins
   AverageValue/'256Mi' for alerts/recordings/watchlist and must keep passing unmodified
   in that respect.
3. Extend `veyviz-product-hpa-right-sizing.test.mjs`: `web-hpa` and `iam-service-hpa`
   render exactly one metric (cpu). Note `HPA_MANAGED_DEPLOYMENTS` deep-equal check in
   `helm-production-availability.test.mjs:67-70` is key-based — adding a sub-key changes
   nothing.
4. Consequence to record: web keeps its PDB `minAvailable: 1`
   (prod values :168-179; `helm-production-availability.test.mjs:99-102`); with a single
   replica a node drain must reschedule web before eviction completes — slower drains,
   not blocked upgrades (GKE surge upgrades tolerate this). iam-service has no PDB.

Verify:

```
node --test tools/deploy/veyviz-product-hpa-right-sizing.test.mjs tools/deploy/helm-production-availability.test.mjs tools/deploy/helm-runtime-chart.test.mjs
node tools/deploy/check-greenfield-node-capacity.mjs --summary   # still fits: true
```

Rollback: remove the two values lines (metric returns); the template knob is inert by default.

---

## Task D6 — MongoDB: declared wiredTiger cache cap + honest CPU request

Guardrail row: mongodb 8 ("the whole product's durable state"). Finding:
cost-reduction-plan §4 (100m requested vs 506m measured — "the one genuine stability
risk found here"; no declared cache ceiling). No Kustomize base exists — the StatefulSet
is Helm-native.

Edits:

1. `deploy/helm/veyviz-hub/templates/mongodb.yaml` args block (:120-129): add
   ```yaml
   {{- if .Values.mongodb.wiredTigerCacheSizeGB }}
   - --wiredTigerCacheSizeGB={{ .Values.mongodb.wiredTigerCacheSizeGB }}
   {{- end }}
   ```
2. `deploy/helm/veyviz-hub/values.yaml` mongodb block (:439-489, limits 1 CPU/2Gi):
   add `wiredTigerCacheSizeGB: 0.5`.
3. `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml` (:309-333): add
   `wiredTigerCacheSizeGB: 0.5` and raise `resources.requests.cpu` 100m → **300m**.

**Why 0.5, not 1:** with the 2Gi container limit, mongod's container-aware default cache
is already ~0.5 GB (`max(0.25, (2−1)/2)`; measured 735Mi RSS confirms the limit is
honored) — a 1 GB "cap" would INCREASE memory use. 0.5 pins today's effective value so a
future limit change can't silently double the cache. The local VM mirror already does
this (`docker/mongo/start-tls.sh:13`, 0.75 against a larger container).

**Why 300m, not 500m:** the committed capacity gate
(`tools/deploy/check-greenfield-node-capacity.mjs`) budgets 2130m CPU and the render
currently totals 1830m (measured tonight) — +400m fails the gate, +200m passes with 100m
headroom. The 506m measurement is dominated by the poller/index load that D1–D3 remove in
the same release train, so 300m reflects the post-fix steady state. If post-Train-1
measurement still shows >300m sustained, raise further alongside the node-shape work.

Verify:

```
node tools/deploy/check-greenfield-node-capacity.mjs --summary   # fits: true (product ≤ 2130m)
node --test tools/deploy/helm-runtime-chart.test.mjs tools/deploy/helm-production-availability.test.mjs tools/deploy/veyviz-product-hpa-right-sizing.test.mjs
helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
helm template veyviz-product deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml --set imagePolicy.requireDigestImages=false | grep -A2 wiredTigerCacheSizeGB
```

(The mongodb template is not part of the generated runtime bundles — no regen/parity step.)

Rollback: revert; the args knob is `if`-gated so removing the value removes the flag.

---

## Task D7 — single-file bundling + distroless pilot (legal + policy-audit)

Spec Track D item 7 (mandated pilot, fleet rollout only with measured wins). Guardrail
rows: legal 18, policy-audit 19. **Pilot swap, recorded:** the spec named mqtt-bridge,
but mqtt-bridge has zero `@nestjs/*` dependencies (plain mqtt/ws/ioredis/jose/pino app),
no wired test runner for its three spec files, and carries the external-AI stream-policy
contract (`external-client-contract-map.md`; `src/index.ts:1120`) — bundling it proves
nothing about the Nest fleet's real hazard (dynamic/optional requires inside
`@nestjs/microservices` and friends). Pilot on **services/legal** (Nest + mongoose +
microservices, tests via `node scripts/run-tests.mjs`) and **services/policy-audit**
(Nest + pg + platform-express, jest) instead.

Honest tooling note: SWC is a transpiler; its bundler (`spack`) is experimental. Use
**esbuild** for the single-file bundle (devDependency in the two services only) and keep
`tsc` for typecheck. Record this deviation in the pilot doc.

Steps per service:

1. Add `build:bundle` script: bundle `dist/main.js` → `dist-bundle/main.js`
   (`esbuild --bundle --platform=node --target=node20 --outfile=...`), with
   `--external:` for the optional Nest transports/peers that are genuinely absent
   (`@nestjs/websockets`, `@nestjs/platform-socket.io`, `kafkajs`, `nats`, `amqplib`,
   `amqp-connection-manager`, `mqtt`, `ioredis`, `@grpc/*`, `class-validator`,
   `class-transformer` — trim per actual build errors) plus a tiny require-stub where
   esbuild needs one. The bundle must boot to the "connecting to Mongo/PG" stage with no
   `MODULE_NOT_FOUND`.
2. New `Dockerfile.pilot` (do NOT modify the production `Dockerfile`): builder stage as
   today, runtime stage `gcr.io/distroless/nodejs20-debian12:nonroot` copying only
   `dist-bundle/main.js` — no `node_modules`, no pnpm deploy step.
3. Measurement — if `docker info` succeeds locally: build baseline and pilot images, run
   each with stub env (services retry-loop on missing Mongo/PG, which is fine for a
   settled-RSS reading at T+60 s), record `docker stats --no-stream` RSS and
   `docker image ls` size, three samples each. If Docker is unhealthy (known condition on
   this host), implement everything and write the exact measurement commands as a
   runnable checklist instead of numbers.
4. Deliverable: `docs/web-simplification/bundle-pilot.md` — what was bundled, the
   external list and why each entry, RSS/image-size table (or the pending-measurement
   checklist), and the go/no-go recommendation for fleet rollout. The spec's 20–40%
   estimate stays labelled unproven until the numbers exist.

Verify:

```
npx pnpm@9.12.3 --filter @veyviz/legal build && npx pnpm@9.12.3 --filter @veyviz/legal test
npx pnpm@9.12.3 --filter @veyviz/policy-audit build && npx pnpm@9.12.3 --filter @veyviz/policy-audit test -- --runInBand
node services/legal/dist-bundle/main.js   # boots past module resolution; Ctrl-C at the Mongo retry loop
node services/policy-audit/dist-bundle/main.js
```

Rollback: delete the pilot files; production Dockerfiles and images untouched.

---

## Sequencing

D1, D4, D6, D7 are independent. D2 → D3 (helper first). D5 waits on the PO line.
All deploys ride Release Train 1 per the program spec — nothing here deploys tonight.
