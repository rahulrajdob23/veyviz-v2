# Post-12Z Engineering Load Capacity Report

Generated: 2026-06-15T09:50:35.606Z

Decision: **HOLD_FOR_FIXES_PENDING_FULL_RERUNS**

## Exact Root Cause

The old 401/429-heavy report is superseded. The current rev114 evidence says:

- Contract smoke is clean: 44 requests, 0 auth failures, 0 HTTP 401, 0 HTTP 429, 0 HTTP 5xx, p95 141 ms.
- Terraform is clean after applying the safe node-pool floor: 0 add, 0 change, 0 destroy, 0 replace.
- Helm is deployed: veyviz-qa revision 114.
- 250-user spike is clean after source-backed Helm fit: 62,775 requests, 0 HTTP failures, 0 auth failures, 0 401, 0 429, 0 5xx.
- The last full 100-user stress had one residual auth/session failure: one 401 on GET /web-api/dashboard/history, VU 17, 73 ms, out of 109,552 requests.
- The compressed 100-VU diagnostic after the warm-node evidence returned 12,694 requests, 0 HTTP failures, 0 session failures, p95 832 ms.

The earlier status=0 failures were not mystery military-code failures. In k6, status=0 means the client never received an HTTP response. The waterfall shows the exact pre-fit causes:

- 26 request timeouts.
- 4 connection refused.
- 3 unexpected EOF.
- Concentrated during the 250-user burst across web-api, page, and static-asset routes.

Kubernetes events in the same window showed HPA scaling web/topology, new pods waiting for NEG health, previous scheduling CPU/quota pressure, and Mongo probe instability. The source-backed fix was Helm rev114: warmer web/topology HPA floor, scheduler-friendly web/topology CPU requests, and longer Mongo probes.

The fresh diagnostic exposed the remaining burst headroom issue clearly: web HPA requested 6 replicas and topology HPA requested 5 replicas. Two web pods waited because nodes had insufficient CPU, then cluster autoscaler added the second app-n2-a node and CSI/NEG readiness completed. Terraform now keeps app-n2-a at min 2, so that second node is warm before the burst.

## Test Matrix

| Profile                                            | Configured Load                            | Max VUs | Avg RPS | Requests | p95 ms | p99 ms | 401 | 429 | 0/timeouts | 5xx | Decision                               |
| -------------------------------------------------- | ------------------------------------------ | ------: | ------: | -------: | -----: | -----: | --: | --: | ---------: | --: | -------------------------------------- |
| Authenticated contract smoke                       | 1 VU / 1 iteration                         |       1 |    9.11 |       44 |    141 |    416 |   0 |   0 |          0 |   0 | PASS                                   |
| Historical 60-minute onboarding load               | 60 minutes / authenticated browser/API mix |      50 |   25.66 |    92387 |   2217 |    n/a |   0 |   0 |          0 |   0 | HISTORICAL_PASS_NOT_RERUN_AFTER_REV114 |
| 100-user stress full post-fit                      | ramp to 100 VUs / 15m hold                 |     100 |   79.24 |   109552 |    874 |   1375 |   1 |   0 |          0 |   0 | HOLD_FOR_FIXES                         |
| 100-user compressed diagnostic after warm-node fix | ramp to 100 VUs / compressed 3m diagnostic |     100 |   69.41 |    12694 |    832 |   1621 |   0 |   0 |          0 |   0 | PASS                                   |
| 250-user spike before fit                          | 50 baseline -> 250 burst -> 50             |     250 |   73.28 |    70522 |   4156 |  11284 |   0 |   0 |         33 |   0 | FAILED_BEFORE_HELM_FIT                 |
| 250-user spike after fit                           | 50 baseline -> 250 burst -> 50             |     250 |   65.24 |    62775 |   4966 |   5688 |   0 |   0 |          0 |   0 | PASS                                   |
| Historical 2-hour soak                             | 2 hours / authenticated browser/API mix    |      50 |   25.91 |   186539 |   2192 |    n/a |   0 |   0 |          0 |   0 | HISTORICAL_PASS_NOT_RERUN_AFTER_REV114 |

## Status=0 Failure Waterfall Before Fit

| Route                                                                | Failures |
| -------------------------------------------------------------------- | -------: |
| api.recordings.list                                                  |        5 |
| api.dashboard.history                                                |        3 |
| api.alerts.stats                                                     |        3 |
| api.inventory.zones                                                  |        3 |
| api.dashboard.snapshot                                               |        2 |
| api.alerts.list                                                      |        2 |
| asset.app.veyviz.com.next.static.chunks.59ddffb7.86a7c18115d512e8.js |        2 |
| asset.app.veyviz.com.next.static.css.88ad49a8f25814cc.css            |        2 |
| api.analytics.hot-cold-zones                                         |        2 |
| api.analytics.infrastructure                                         |        1 |
| page.root                                                            |        1 |
| api.analytics.directory                                              |        1 |
| api.analytics.global-kpis                                            |        1 |
| api.analytics.leaderboards                                           |        1 |
| api.inventory.cameras                                                |        1 |
| asset.app.veyviz.com.next.static.chunks.4210.7a06bb188a6516ff.js     |        1 |
| page.recordings                                                      |        1 |
| page.alerts                                                          |        1 |

## HPA State

| Workload          | Min | Max | CPU target | Memory target | Current idle replicas |
| ----------------- | --: | --: | ---------: | ------------: | --------------------: |
| web               |   3 |  10 |        70% |           80% |                     3 |
| api-gateway-core  |   2 |   6 |        70% |           80% |                     2 |
| topology-service  |   3 |   8 |        70% |           80% |                     3 |
| analytics-service |   2 |   6 |        70% |           80% |                     2 |
| lpr-service       |   2 |   6 |        70% |           80% |                     2 |

## KEDA State

KEDA is installed and CRDs are present, but ScaledObjects remain disabled because the services do not yet expose durable backlog metrics. Required metrics:

- alerts_outbox_pending_total
- lpr_outbox_pending_total
- lpr_projection_backlog_total
- operations_ledger_outbox_pending_total
- forensics_queue_depth
- oldest_pending_age_seconds

Do not use KEDA for normal page/API traffic. KEDA belongs on event/backlog workers after those metrics exist.

## Resource Utilization Snapshot

| Workload                  | Pods | Observed CPU m | Observed Memory Mi |
| ------------------------- | ---: | -------------: | -----------------: |
| mongodb                   |    1 |            127 |                632 |
| reports-service           |    1 |             73 |                 74 |
| web                       |    5 |             19 |                105 |
| api-gateway-core          |    2 |              6 |                 62 |
| topology-health-redis     |    1 |              5 |                  4 |
| topology-service          |    7 |              4 |                 57 |
| api-gateway-alerts        |    1 |              3 |                 57 |
| runtime-config-controller |    1 |              3 |                 65 |
| api-gateway               |    1 |              3 |                 57 |
| qa-reports-mongo          |    1 |              3 |                176 |
| integration-dispatcher    |    1 |              2 |                 34 |
| mqtt-bridge               |    1 |              2 |                 39 |
| operations-ledger-service |    1 |              2 |                 47 |
| keycloak                  |    1 |              2 |                542 |
| analytics-service         |    2 |              2 |                 60 |

## Capacity Charts

The required chart facts are represented as machine-readable aggregates in `artifacts/architecture/post-12z-load-capacity-report.json`:

- Response time percentile chart over time: per-profile p50/p95/p99 and source summary paths.
- RPS vs concurrent users: max VUs and avg RPS per profile.
- Error timeline by type: failure waterfall by route/status/error type for the failing pre-fit spike and the last full 100-user stress issue.
- Resource utilization heatmap: workload CPU/memory table above and JSON workloadUsage array.
- Transaction success waterfall: status/failure counts by route from the failure waterfall.

## Shared / Premium / Independent Guidance

- Shared-cell: use for small tenants below roughly 50 active concurrent users and low ingest. Keep HPA on. KEDA waits for backlog metrics.
- Premium-shared: use up to 100 active concurrent users only after rerunning the full 100-user hold clean and rerunning 60m/2h after rev114 plus the Terraform warm-node fix.
- Premium-independent: use for bursty 250-user traffic, heavy LPR/AI ingest, or strict p95 under 2 seconds. Provide dedicated node quota, transaction-capable Mongo, and backlog metrics/KEDA.

## Remaining HOLD Reasons

- Full 100-user stress acceptance has not been rerun after the Terraform warm-node fix. The last full run had one residual 401; the later compressed 100-VU diagnostic passed cleanly but is not a full hold replacement.
- 60-minute onboarding load and 2-hour soak were clean historically but were not rerun after Helm rev114; they remain historical evidence, not fresh post-fit acceptance.
- KEDA has no enabled ScaledObjects because durable backlog metrics are not exposed yet; KEDA remains installed but event/backlog autoscaling is not active.
- mTLS ingest/eventing load was not rerun in this final rev114 wave.
