# A01/O1 literal connected native workflow

Current native execution passed **14/14 checks**, exit 0. No product source was changed.

- Receipt: `O1-connected-2026-10-02T20-08-08.010Z-60966daf-6fe4-4b62-8cad-dcfbd9936562.json`, SHA256 `875e07425552cb52545c10632c70a16373f1b0314776dc3c57a4d454c5e7a015`.
- Driver: `O1-connected-real-owner.cjs`, SHA256 `4b0045fea23c07616ea3dbd4682479571b325f641ce589cb2d996bb90689aac1`.
- Current loaded source/dist guard: `O1-connected-source-pins.json`, 246 pairs, SHA256 `02f98af302f3f2893fa0b52ad954b453dd5670d9535b3614094133ba6cfe8ee4`. All hashes and freshness passed before and after actual execution.
- Retained UUID database: `workflow_O1_60966daf6fe44b628caddcfbd9936562`. Independent cold Mongo connection reads actual native rows; no fixture database is dropped.
- Log: `O1-connected-native-exact-membership.log`. Every owned server/client and both Mongo connections closed before receipt completion.

Run from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/O1-connected-real-owner.cjs
```

Do not regenerate pins merely to pass a stale-source guard. Review changed source and root-owned builds first.

The fixture uses actual Topology frame/save/publish owner methods, with two distinct legacy `queue_zone` polygons and rule IDs. Actual criteria activation computes each revision/hash; the first native publication creates no criteria automatically. The queue rule has only queueDepthThreshold=11; crowd has only crowdThreshold=16. Native legacy `>=` comparisons therefore encode integer `>10` / `>15`. Both schedules are always active. Ingestion uses the supported strict HTTP `POST /api/topology/ai-rule-measurements`, native Topology eligibility validation, actual Analytics persistence/RPC and native Alerts source/incident/journal/daily transactions. One event per named rule; no invented multi-rule event, observation ID, source completion or aggregate response.

| Literal step | Detections | Incidents |
|---|---:|---:|
| T, below queue9/crowd14 | 0 | 0 |
| T+10, E-Q1 queue12 | 1 | 1 |
| T+20, E-C1 crowd18 | 2 | 2 |
| T+30, E-Q2/E-C2 above | 4 | 2 |
| Exact E-Q2/E-C2 replay | 4 | 2 |
| T+50, E-Q3 queue12 | 5 | 2 |
| T+171, E-Q4 queue12 | 6 | 3 |

Exact replay compares every cold source Alert, incident, Analytics history, journal and daily row. The final six exact IDs are independently retained: E-Q1/Q2/Q3 share one incident, E-Q4 is a different incident after 121 seconds, E-C1/C2 share one crowd incident. All eight acquired observation timestamps are actual BSON Dates. Native Analytics mirror uses its own actual model/schema, isolated from Alerts' dedupe schema in a separate logical collection.

Native public Alerts stats and list, with actual RolesGuard/PermissionsGuard/Tenant/I18n/problem response handling, agree on exact incident membership. The current Dashboard helper builds the incident link with detection_event_time and identical selected scope/period; the native query executes that link's actual list parameters. Native list `id` is a representative source Alert ID; `incidentId` is the grouping identity. Every returned sourceEventIds membership is compared against cold source rows, without equating the two ID contracts.

| Query | Incidents | Detections | New | Continuing |
|---|---:|---:|---:|---:|
| Alerts/Dashboard contract [T+25,T+60) | 2 | 3 | 0 | 2 |
| Alerts/Dashboard contract [T,T+200) | 3 | 6 | 3 | 0 |
| Analytics queue-breaches selected, queue-only | 1 | 2 | 0 | 1 |
| Analytics queue-breaches full, queue-only | 2 | 4 | 2 | 0 |

Analytics queue-breaches deliberately fixes type=ai_rule_queue_threshold; it is compared against the corresponding actual queue subset, never relabeled as a combined queue/crowd metric. The selected/full endpoint responses contain timeBasis=detection_event_time, exact from/to, exact per-item incident IDs and detectionCountInRange. Querying leaves all native source/history/journal/daily rows unchanged.

Prior failures and logs remain immutable. Corrections affected only the driver: explicit local internal-token TCP fixture mode after absent container PKI; actual Analytics mirror schema after the wrong Alerts schema produced duplicate-null-dedupe; legacy payload eventId rather than V2 sourceEventId; complete synthetic RequestUser.raw shape; list incidentId rather than source Alert id. None changed golden timestamps, counts, comparisons, rules, memberships or product behavior.

Limits: this validates supported **legacy eligible-rule grouping**, not canonical V2 quiet timeout or same-geometry MR semantics. No V2 O1 runtime was run; existing separate MR receipts remain unchanged. Initial camera/frame/human/machine identity and permission grants are synthetic input seams. Notifications/workflows are capped local sinks, storage disabled; no provider delivery or durable notification handoff. Dashboard browser/render/read-model projection and global-kpis period support are not claimed. No OIDC, mTLS, Redis, physical device/sensor or inference accuracy claim. Current native intervals include endpoints; these literal O1 windows contain no endpoint observation, so independent end-exclusive boundary acceptance remains separate. Family-level acceptance is for the parent audit to determine against the exact matrix.
