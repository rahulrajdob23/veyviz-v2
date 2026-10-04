# A07 direct-area fact reconnect

Prepared only. The parent owns the serial native run. This is a bounded Topology/Analytics owner-path slice, not full A07 acceptance.

From `E:/vw/veyviz-mobile-app-v2`:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/direct-fact-reconnect-real-owner.cjs
```

Requires the existing local replica-set Mongo endpoint on `127.0.0.1:51469`, installed workspace dependencies, and fresh compiled Analytics/Topology outputs. The runner checks source hashes, compiled hashes and source-to-dist modification times before and after the owner work. It writes a new timestamp/UUID receipt for every launch and never overwrites receipts or removes fixture data. The Analytics default database is used only with one new UUID tenant; cold inspection uses a separate native Mongo connection.

The selected prior camera is read from `execution/reports/r3-r4-real-owner.json`, then copied into the unique tenant as a declared local fixture using the native camera schema. Its RTSP URL is synthetic and never opened. The runner uses actual Topology site policy, frame, draft publication, readiness-ingest, and operator-fact-configuration owners over their supported methods/TCP surface. Worker readiness, owner association and fixture clock are explicit synthetic inputs; they are not external worker, IAM, camera or device proof.

The Analytics TCP service uses the actual `analytics.ai_rule_measurements.ingest` and `analytics.operator_facts.current` commands. Native `AnalyticsService` writes the direct `count_zone` event and `perimeters` projection. The unchanged Topology-backed reader and `MongoDirectAreaFactOwner` resolve the current value. A separate cold connection reads the retained event/projection. The Analytics connection, reader, service and TCP controller are then stopped and recreated before stale state is read again. There are no direct Mongo writes for observation rows, no Reports/Alerts owners, no generated report and no response stubs.

## Required matrix

| Stage | Required native result |
| --- | --- |
| Configured area before observation | `unavailable`, `direct_reading_missing`, `value: null` |
| Actual count-zone ingest `7` at `t0` | Available `7`, observed at `t0`, direct-observation lineage |
| Read at `t0 + 300000ms` | Still available `7` (freshness boundary is inclusive) |
| Read at `t0 + 300001ms` | `unavailable`, `direct_reading_stale`, `value: null`; retain `observedAt`, stale quality and source lineage |
| Separate cold Mongo connection | Latest projection remains `7` at `t0`; one accepted event |
| Fresh Analytics connection/controller/reader | Same stale result and unchanged persisted event count |
| Actual new ingest `27` at `t1` | Available `27` |
| Distinct actual ingest `0` at `t2` | Available `0`; final accepted event count is three |

The freshness assertions follow the deployed `directFreshnessMs = 5 * 60 * 1000` and strict `age > limit` check. The receipt records both exact boundary instants, every passed assertion, all pinned source/dist hashes and any bounded failing stage. The 180-second process watchdog and per-operation deadlines keep the run finite. There is no tenant cleanup or mutation to other tenants.

## Limits

This proves only a legacy named-area direct observation through actual local Topology and Analytics owner paths. It does not prove complete site occupancy, exact crossing history, V2, hardware/media inference, a physical worker, Gateway/IAM, Reports, Alerts, browser, delivery, deployment or full A07 acceptance. The `0` case is an explicit persisted count event, distinct from missing data.

Preparation validation is syntax-only; no test suite, build, service, Mongo owner operation or runtime was launched.
