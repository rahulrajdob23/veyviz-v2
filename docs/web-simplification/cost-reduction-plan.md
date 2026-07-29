# Application compute findings (companion to the cost plan)

> **This document contains no cost figures and no cost recommendations.**
> The authoritative cost analysis is `artifacts/web-simplification/cost-reduction-plan.md`.
> An earlier revision of this file carried an independent cost model with a baseline of
> ~$425.80/month. That model was **wrong in the same way the original $429 figure was
> wrong** — it measured usage over a window that only contained ~13 days of data, and it
> inventoried _resources_ rather than _usage_, so it omitted network egress entirely.
> The real bill is ≈$811/month and is dominated by networking, not compute. Do not cite
> any dollar figure from this file's history.

What follows is the part of that earlier work that stands: measurements of where the
application spends CPU and memory, and what to do about it. These are **correctness and
efficiency** findings. Their cost effect is small — the node line is ≈$123/month of an
≈$811 bill, and trimming pods does not shrink a node pool that is already at its floor.
They are worth doing on their own merits.

Status: findings only. Only one change has been applied — see §5.

---

## 1. `reports-service` burns 178m CPU at idle against a 25m request

It is the **only** workload in the production bundle whose liveness and readiness probes
are `exec` probes that spawn a full Node.js process.

- `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:9318-9340` (liveness) and
  `:9376+` (readiness) run `node -e "<script>" health.live|health.ready`.
- The script's first statement is `require('@nestjs/microservices')`, which pulls in rxjs
  and reflect-metadata before it can send a single TCP message.
- Readiness `periodSeconds: 10`, liveness `periodSeconds: 20` ⇒ **9 Node cold starts per
  minute, forever, with zero traffic.**

The Kustomize source it is generated from uses cheap `tcpSocket` probes
(`deploy/k8s/base/reports/reports-service/deployment.yaml:83-92`). The exec probe exists
**only** in the Helm bundle, injected by
`tools/deploy/render-helm-runtime-bundle.mjs:1019-1023` (builder literal at `:1092-1098`).
`grep -c ClientProxyFactory` over the cost-cell bundle returns 4 — all four inside the
reports-service block. Every other workload uses `tcpSocket`.

The server side is trivial and is not the cost:
`services/reports/src/health/reports-health.controller.ts:37-43` only reads
`this.connection.readyState === 1`, with no database round trip.

Checked and cleared: the minute cron (`reports.service.ts:837`) is a `distinct` plus a
handful of small reads; headless Chromium is launched per report and closed in a `finally`
(`report-pdf.renderer.ts:117-141`), never resident — 119Mi RSS confirms it.

**Fix:** either revert to `tcpSocket` for parity with the other 31 workloads, or keep the
RPC-level check and raise the periods to 60/30, which alone cuts 9 spawns/min to 3.

---

## 2. MongoDB burns 506m CPU serving ~469 queries/minute of polling, with no user traffic

Twelve background pollers. None has jitter. None has backoff.

| Poller                                                                      | Interval                         | Queries/min   | Collection                               |
| --------------------------------------------------------------------------- | -------------------------------- | ------------- | ---------------------------------------- |
| `services/iam/src/domain/live-reader-security-outbox.dispatcher.ts:43`      | **250 ms** (literal, no env var) | **240**       | `iam_live_reader_security_outbox`        |
| `services/alerts/src/services/delivery-outbox.service.ts:128`               | 5 s                              | 48            | `notification_delivery_jobs`             |
| `services/alerts/src/services/alerts-watchlist-projection-dispatcher.ts:40` | 5 s                              | 48            | `alerts_workflow_outbox`                 |
| `services/recordings/src/services/recording-export.worker.ts:73`            | 2 s                              | 30            | `recording_export_jobs`                  |
| `services/reports/src/services/delivery-outbox.service.ts:150`              | 5 s                              | 24            | `notification_delivery_jobs`             |
| `services/mobile-experience/src/services/delivery-outbox.service.ts:118`    | 5 s                              | 24            | `notification_delivery_jobs`             |
| `services/mobile-experience/src/services/alert-fact-consumer.service.ts:54` | 5 s                              | 24            | cross-service, into alerts + reports DBs |
| `services/watchlist/src/services/watchlist-alert-policy.service.ts:62`      | 5 s                              | 12            | `watchlist_policies`                     |
| `services/lpr/src/domains/lpr-analytics-summary.dispatcher.ts:34`           | 5 s                              | 12            | `lpr_outbox_events`                      |
| `services/analytics/src/services/analytics.service.ts:437`                  | 60 s                             | 3 full scans  | `cameras`, `agents`, `zones`             |
| `services/reports/src/services/reports.service.ts:837`                      | 60 s                             | 1 + N tenants | `agents`, `report_settings`              |

The IAM dispatcher alone is **51%** of the total. The top four rows are **78%**.

### 2.1 Five collections are queried with no usable index

This is the multiplier that turns 469 queries/minute into 506m of CPU.

1. `recording_export_jobs` — `services/recordings/src/services/recording-export-jobs.service.ts:244-279`.
   The filter carries no `tenantId`, but every compound index in
   `services/recordings/src/models/recording-export-job.model.ts:138-161` is `tenantId`-prefixed.
   Two of the three `$or` branches use `$expr`, which cannot use an index at all.
   **Result: an unindexed collection scan every 2 seconds.**
2. `alerts_workflow_outbox` — `services/alerts/src/workflow/alerts-outbox.store.ts:172-202`
   and `:206-231`. The claim matches `tenantId` with `$ne`/`$type` rather than equality, so
   neither index at `:63-64` gets a leading bound; the recovery filter leads with
   `eventType`, which is no index's prefix.
3. `lpr_outbox_events` — `services/lpr/src/domains/lpr-outbox.service.ts:74-92`. Leads with
   `eventType`, no `tenantId`; all three indexes at `lpr-outbox.schemas.ts:48-50` are
   `tenantId`-prefixed.
4. `notification_delivery_jobs` — in **three** services. The purpose-built
   `delivery_job_due_claim` index (`services/alerts/src/models/delivery-job.model.ts:158-160`)
   is `{tenantId,status,retryAfter,updatedAt}` and the claim query has no `tenantId`, so it
   cannot be used. The sort's second key `createdAt` has **no index at all**.
5. `cameras` / `agents` / `zones` — `services/analytics/src/services/analytics.service.ts:3857-3887`
   runs three `find({})` calls every 60 seconds. No index is applicable by construction.

Cross-checked and cleared: there are **no MongoDB change streams** anywhere in the repo, and
the analytics 500 ms flush timer costs Mongo nothing at idle (early-returns at
`analytics.service.ts:1742-1749`).

**Fix, in priority order:**

1. **Add the five missing indexes.** Pure addition, no behaviour change, no contract change.
   This is the whole fix for the unindexed scans and needs no judgement call.
2. **Give every poller adaptive backoff** — keep the current interval while claims are
   returning work, back off to 2–5 s once a claim comes back empty, reset on the first hit.
   Latency when there _is_ work is unchanged; idle cost goes to near zero. This is the
   correct answer for the IAM dispatcher specifically: it propagates authorization
   revocations to live viewers, so flatly lengthening its interval widens the window in
   which a revoked viewer keeps streaming. Adaptive backoff does not.
3. **Add jitter to every poller's start offset.** None of the 17 timer sites randomises
   today, so replicas tick in lockstep.

---

## 3. `web` and `iam-service` can never scale below 2 replicas

`web-hpa` and `iam-service-hpa` both target `cpu=150m, memory=256Mi` as **absolute**
`AverageValue`s. Measured per-pod memory is ~146Mi for `web` and ~135Mi for `iam-service`.

At 2 replicas the HPA computes `ceil(2 × 146 / 256) = 2` and holds. If it ever dropped to 1,
that single pod would hold ~293Mi, exceed the 256Mi target, and be scaled straight back up.
`kubectl describe hpa web-hpa` confirms it — _"recommended size matches current size"_, and
_"able to successfully calculate a replica count from **memory** resource"_. Memory is the
binding metric; CPU sits at ~30m per pod against a 150m target and never signals.

`minReplicas` is already 1 (and `tools/deploy/validate-veyviz-product-greenfield-config.mjs:289-303`
hard-requires it), so the target value is the only thing holding the extra replica.

**Fix:** absolute memory targets are the wrong control for a service whose baseline RSS is
mostly fixed runtime overhead. Two options, in order of preference:

1. **Drop the memory metric and scale `web` on CPU alone**, which is the signal that
   actually correlates with load for a Next.js front end. Keep `minReplicas: 2` for
   availability. This makes the HPA honest — it scales up under real load instead of
   sitting at a floor it cannot leave.
2. If a memory guard is wanted, set the target **above** steady-state RSS (e.g. 512Mi) so
   it fires on a genuine leak or burst rather than on baseline.

Do **not** simply lower `minReplicas` to 1 to save a pod: two replicas is the only thing
making a node loss a degradation rather than an outage for the front door.

---

## 4. Requests that bear no relationship to usage

| Workload           | Requested         | Actual              | Verdict                                                            |
| ------------------ | ----------------- | ------------------- | ------------------------------------------------------------------ |
| `clamav`           | 250m CPU / 1024Mi | **1m** CPU / 1028Mi | CPU over-requested 250×. Memory genuine — see §5.                  |
| `web` (×2)         | 300m / 768Mi      | 61m / 293Mi         | over-requested ~5× CPU                                             |
| `iam-service` (×2) | 220m / 640Mi      | ~50m / 270Mi        | over-requested ~4× CPU                                             |
| `mongodb-0`        | **100m** / 1024Mi | **506m** / 735Mi    | **under**-requested 5× — the one genuine stability risk found here |

`mongod` also runs with no `--wiredTigerCacheSizeGB`, so its cache ceiling is inherited from
node RAM rather than declared.

Requests are what the scheduler reserves, so they — not actual usage — determine how many
nodes the cluster needs. Closing this gap is the prerequisite for any node-shape change,
but on its own it does not reduce the bill.

---

## 5. Applied

**ClamAV CPU request 250m → 50m**, in
`deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml:482-491` and the Kustomize
base `deploy/k8s/base/reports/clamav.yaml:58-67`.

Memory stays at 1Gi and the 1 CPU limit stays. The 1Gi is the resident virus-signature
database — it is what makes the scanner work, not slack. The limit stays so a burst of
concurrent scans is not throttled.

ClamAV is a fail-closed malware scanner on a live customer upload path — watchlist face
enrolment (`services/watchlist/src/services/storage.service.ts:76-80`, reached from
`apps/web/components/watchlist/watchlist-person-editor-sheet.tsx:221-228`) and report PDFs
(`services/reports/src/services/storage.service.ts:129-133`), with `CLAMAV_REQUIRED=true`.
It is not a cost lever and nothing here reduces what it scans or how it fails.

Verified: `audit-helm-runtime-bundle-parity.mjs --enforce` reports `byteDelta: 0`,
`changedResources: []`; `helm lint` clean against the production values; `helm template`
renders `cpu: 50m` / `memory: 1Gi` requests. **Not deployed.**

---

## 6. Not pursued here

The three-hop media path (Tailscale userspace WireGuard 417m, an HAProxy `mode tcp`
pass-through 153m, MediaMTX 157m — together ~35% of cluster CPU) is a _networking_
question, and the networking analysis belongs to
`artifacts/web-simplification/cost-reduction-plan.md`, which reaches it from the traffic
side and finds a far larger prize there. MediaMTX's own 157m is real work: its config sets
`source: publisher` on every path with no `runOnInit`, `runOnDemand`, `runOnReady`,
`hlsAlwaysRemux` or `sourceOnDemand` anywhere in the repo, so it initiates nothing and
transcodes nothing. The load is one always-on `sd` stream per camera pushed in by the edge
connectors, which is documented behaviour and defaults on
(`services/mqtt-bridge/src/index.ts:1120`, `sdEnabled = body.sdEnabled !== false`).

---

## 7. Found while costing TURN: a single point of failure for all live video

TURN was investigated as a cost candidate (two regional forwarding rules, ~$22/month). It
is not a cost candidate, and the reason matters more than the money.

**coturn is not a restrictive-NAT fallback. It is the only public media path.** MediaMTX is
deliberately configured with `webrtcLocalUDPAddress: ''` and `webrtcLocalTCPAddress: ''`
(`deploy/k8s/base/live-video/mediamtx/workload.yaml:28-29`), so it publishes no ICE listener
of its own; its only internet-reachable candidate is a relay allocated on coturn. The
`webrtcICEServers2: []` on the next line is a decoy — the real value arrives at runtime from
Secret Manager via `MTX_WEBRTCICESERVERS2_0_*` (`:98-106`), and
`tools/deploy/validate-helm-runtime-chart.mjs:1440-1444` _requires_ the ConfigMap stay empty.
coturn's peer denylist blocks 172.16/12 and 192.168/16 but not 10.0.0.0/8, because that is
MediaMTX's pod address (`turn/workload.yaml:27-28`, enforced at `validate-...:1456-1460`).

Three consequences:

1. **`deploy/k8s/base/live-video/turn/workload.yaml:39` sets `replicas: 1`.** One pod,
   limits 500m/512Mi, carrying every live stream for every tenant on web and mobile. A
   restart drops all playback simultaneously. This is the sharpest availability gap found
   in this review. coturn with `--use-auth-secret` holds no shared state across allocations,
   so a second replica behind the existing LoadBalancer plus a PDB is most of the fix —
   confirm in-flight allocation behaviour before changing it.
2. **`WEBRTC_P2P_ONLY=true` would end all mobile live video**, not harden it
   (`services/signaling/src/index.ts:969,973-974`; currently `'false'` at
   `runtime-bundle.yaml:1699`). The web player's `stun.l.google.com` fallback
   (`WebRTCPlayer.tsx:85,277,304`) is dead code for the same reason — STUN cannot reach a
   server with no listener.
3. **No production telemetry records relay usage.** Signaling logs credential _issuance_
   (`index.ts:1070-1073`), not bytes. The only candidate-type logging sits behind `__DEV__`
   (`libs/mobile-runtime/src/mobileWhepSessionRuntime.ts:621-639`, guard at `:262-263`), so
   release builds emit nothing, and the web player's `getStats` reads only `inbound-rtp`
   (`WebRTCPlayer.tsx:786-800`). Lifting the `__DEV__` guard makes this permanently
   answerable from data instead of from a manual runbook
   (`docs/k8s-media-proof-runbook.md:346-395`).
