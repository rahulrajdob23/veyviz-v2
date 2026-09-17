# Enterprise data corrections — engineering handoff

**Scope.** This is a source-audited handoff for the persistent-data and analytics problems found in the repository at revision `2b08cd7dca266891c2c39d64eb6c2ccce3cc89c1`. It is not a claim that every defect has been observed in a live tenant: no live database was queried for this document. “Current behaviour” means the checked source; the release owner must run the acceptance checks below against a controlled tenant before enabling any change.

## What needs to be true when this work is complete

A person looking at the product must be able to tell, without guessing:

- whether a number is **people counted in one named area**, **crossings through a boundary**, or a **mall-wide estimate from entry minus exit**;
- what time period it covers, in the tenant’s own business timezone;
- whether it is fresh and complete enough to act on;
- which service owns the data and which services are only allowed to read it;
- whether an automated answer was calculated from verified facts rather than guessed by an LLM.

The work below is ordered by risk. `P0` means it can display a materially false operational number or report. `P1` means it can make enterprise operation, audit, migration, or scale unsafe. `P2` means it blocks safe automation or a dependable lightweight-LLM retrieval experience.

## The target measurement contract

Do not keep one generic “occupancy” number. Create an additive, versioned measurement envelope and return it from a new response version before retiring old fields.

```ts
type MeasurementV2 = {
  contractVersion: 2;
  metric:
    | 'mall_occupancy_estimate'
    | 'area_people_count'
    | 'entry_crossings'
    | 'exit_crossings'
    | 'dwell_duration'
    | 'queue_depth'
    | 'availability_percent';
  value: number;
  unit: 'people' | 'crossings' | 'seconds' | 'percent';
  calculation: 'direct_reading' | 'entry_exit_balance' | 'sum_of_non_overlapping_areas';
  scope: {
    kind: 'mall' | 'site' | 'floor' | 'named_area' | 'boundary';
    id: string;
    label: string;
  };
  observedAt: string;       // ISO timestamp
  businessDate?: string;    // e.g. 2026-09-04, in timezone below
  timezone: string;         // IANA value, e.g. Asia/Kolkata
  quality: {
    state: 'good' | 'stale' | 'incomplete' | 'unknown';
    inputCoverage?: number; // 0–100, only when it can be measured
    reason?: string;
  };
  source: {
    perimeterOrBoundaryIds: string[];
    methodVersion: string;
  };
};
```

This is intentionally explicit. A field with `unit: 'seconds'` can never be mistaken for a percentage, and a direct reading of “Food Court” cannot be presented as a whole-mall count.

---

## P0-1 — one stored field has two incompatible meanings

### Plain statement

The application has one field called `latestCount`. For a directly measured area it means “people inside now.” For a crossing line, the model says it means “people entered minus people exited,” but the write code actually stores only the number of crossings in the latest update. The same stored field therefore changes meaning depending on where it came from.

### Concrete example

At the Main Door today:

- 1,245 people have entered;
- 1,015 people have exited;
- the mall occupancy estimate is `1,245 - 1,015 = 230` people;
- the most recent update contains 3 entries and 1 exit.

The current writer stores `latestCount: 4`, not `230`, because it calculates `3 + 1`. A later reader that trusts the model comment and treats `latestCount` as the balance will show the wrong thing.

### What a user could see

A card or report can call `4` “occupancy,” even though it is only “four crossing events in the latest flush.” Conversely, the actual `230` balance is derived from two different fields. The user has no way to distinguish the two from the field name.

### Data currently stored

```json
{
  "id": "cam-west-main-door",
  "type": "footfall",
  "latestCount": 4,
  "latestIn": 3,
  "latestOut": 1,
  "totalIn": 1245,
  "totalOut": 1015,
  "is_mall_entry": true,
  "lastUpdated": 1788509100000
}
```

- `latestCount` is currently latest **activity** for a footfall line: `latestIn + latestOut`.
- `latestIn` and `latestOut` are the last incoming deltas.
- `totalIn` and `totalOut` are running counters, but they are reset by the daily job described in P0-2.
- `is_mall_entry` marks a boundary intended to represent exterior mall entry.

### Source proof

- The model labels `latestCount` as a footfall tally (`totalIn - totalOut`) in [`services/analytics/src/models/perimeter.model.ts`](../../services/analytics/src/models/perimeter.model.ts).
- The write path sets `latestCount: u.deltaIn + u.deltaOut` and separately increments `totalIn` and `totalOut` in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L1913).
- The global endpoint correctly derives its `trueOccupancy` from `totalIn - totalOut`, rather than using `latestCount`, in [`services/analytics/src/services/analytics-queries.service.ts`](../../services/analytics/src/services/analytics-queries.service.ts#L302).

### Required correction

1. Stop exposing `latestCount` as a generic cross-purpose field in new contracts.
2. Write `area_people_count` only for direct area readings.
3. Write `entry_crossings` and `exit_crossings` as separate immutable deltas for a crossing boundary.
4. Derive `mall_occupancy_estimate` only from configured, complete, non-overlapping exterior boundaries plus an explicit opening baseline. If coverage or baseline is unknown, return `quality.state: 'unknown'`, not zero.
5. Keep old fields during the transition but mark them legacy and block new consumers from using them.

### Acceptance checks

- Feed `in=3`, `out=1` into a configured mall boundary with prior totals `1242/1014`.
- The new response must contain `entry_crossings=3`, `exit_crossings=1`, and `mall_occupancy_estimate=230`; none of those values may appear under the same field.
- A direct Food Court reading of `87` must return `area_people_count=87`, scope label `Food Court`, and calculation `direct_reading`.
- Contract tests must reject a response without `metric`, `unit`, `calculation`, `scope`, and `observedAt`.

**Owner:** Analytics service and API Gateway analytics route owners. **Dependencies:** topology configuration must declare which boundaries form a complete exterior set.

---

## P0-2 — the daily counter job also erases live people counts

### Plain statement

At 07:00 on the server clock, one scheduled job sets every tenant’s running footfall totals **and** every directly measured area count to zero. This is not a cosmetic “new day” display reset. It changes the stored live state and immediately pushes zeroes to open dashboards.

### Concrete example

At 06:59, the Main Door balance is 230 people and Food Court’s direct camera reading is 87 people. At 07:00 the job stores both as zero. At 07:01, a door event of 3 in / 1 out makes the mall estimate look like 2, despite people still being inside. Food Court remains false zero until its next camera reading arrives.

### What a user could see

“People inside now” can fall from 230 to 0 at 07:00. A named direct area can also briefly show 0. A daily footfall chart can disagree with “peak flow,” because the peak query starts at midnight while the counters reset at 07:00.

### Data currently stored

```json
{
  "latestCount": 0,
  "latestIn": 0,
  "latestOut": 0,
  "totalIn": 0,
  "totalOut": 0,
  "lastUpdated": 1788514200000
}
```

The reset applies this shape to all tenant-owned perimeter rows, without separating direct measurements from daily footfall counters. The schedule has no tenant timezone argument; its documented meaning is “07:00 server time.”

### Source proof

- The all-tenant scheduled reset is `@Cron('0 7 * * *')` and writes zero to all five fields in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L2282).
- It explicitly broadcasts the zero rows to dashboards in the same method.
- `peakFlow` instead begins at server-local midnight in [`services/analytics/src/services/analytics-queries.service.ts`](../../services/analytics/src/services/analytics-queries.service.ts#L401).

### Required correction

1. Delete the scheduled reset of live direct counts. Direct measurements expire through freshness rules, never by a daily reset.
2. Do not reset the balance used for mall occupancy. Carry it through the business-day boundary, or represent the unavailable baseline honestly.
3. Create a separate `daily_flow_rollup` keyed by `{tenantId, boundaryId, businessDate}`. It stores daily entries/exits without changing live state.
4. Store an IANA tenant/site timezone and define business-day start per tenant. Every query and rollup must use that same value.
5. Make reset-camera a carefully named operational recovery action. It must not silently erase a live count; it should set a quality state such as `unknown_pending_sensor` and create an audit record.

### Acceptance checks

- With a tenant timezone of `Asia/Kolkata`, a business-day rollover changes daily totals but leaves direct area count and mall balance unchanged.
- The same test in a second timezone proves tenants do not reset together accidentally.
- The UI displays `Updated` and an `unknown/stale` state rather than zero when a direct camera has not sent a reading.
- The total, peak, trend, and report for one business date use the identical start/end range.

**Owner:** Analytics. **Dependencies:** tenancy/topology must supply an authoritative timezone; reporting must consume the same business-date definition.

---

## P0-3 — durable footfall history silently drops crossing deltas

### Plain statement

The live counter receives every crossing delta, but the retained event history writes at most one row per line every five seconds. Deltas that arrive during the skipped interval are not accumulated into the next historical row. Therefore a report that sums historical `countIn` and `countOut` can undercount real footfall.

### Concrete example

Between 10:00:00 and 10:00:05, a door receives five updates: `1 in`, `1 in`, `1 out`, `2 in`, `1 in`. The true result is 5 entries and 1 exit. If only the first update is selected by the five-second sampler, history records 1 entry and misses the rest, while the live running total may still be 5/1.

### What a user could see

The immediate dashboard can look plausible, while a trend, hourly chart, report, or exported historical total is lower than the actual door traffic. The mismatch gets worse as event rate rises.

### Data currently stored

```json
{
  "perimeterId": "cam-west-main-door",
  "type": "footfall",
  "count": 1,
  "countIn": 1,
  "countOut": 0,
  "totalIn": 1245,
  "totalOut": 1015,
  "ts": 1788506400000
}
```

`countIn` and `countOut` look like a ledger, but this row is only a selected sample. The collection expires after 30 days.

### Source proof

- History writes only when `now - lastWrite >= HISTORY_SAMPLE_INTERVAL_MS` in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L1975).
- The footfall row stores only that flush’s `latestIn` and `latestOut`, rather than accumulated skipped deltas, in the same method.
- The event schema describes `countIn`/`countOut` as a particular update and applies a 30-day TTL in [`services/analytics/src/models/perimeter-event.model.ts`](../../services/analytics/src/models/perimeter-event.model.ts).

### Required correction

1. Write an immutable, idempotent crossing event for every accepted device delta, using a source event identifier and a unique index such as `{tenantId, boundaryId, sourceEventId}`.
2. Keep sampled area readings as samples, but never use them as the exact crossing ledger.
3. Build hourly/daily rollups from the immutable crossing event stream. Retain raw events according to the product retention policy and use a separate, documented retention policy for aggregates.
4. The write path must batch efficiently, but preserve every delta and deduplicate retried inputs.
5. Mark all pre-cutover historical crossing reports as `sampled` / non-auditable. Do not claim an exact backfill where the missed deltas no longer exist.

### Acceptance checks

- Send 1,000 deltas inside a five-second window, including duplicate delivery of 50 source event IDs. The durable ledger must contain 950 accepted unique events and the hourly rollup must equal their exact sums.
- Retry the entire batch; totals must not change.
- Compare real-time totals, hourly rollup, report totals, and export totals: all must agree for the cutover period.

**Owner:** Analytics. **Dependencies:** device/ingest contract must always provide a stable source event ID or an explicitly documented idempotency key.

---

## P0-4 — similar analytics endpoints answer different questions under similar names

### Plain statement

There are two summary endpoints. One calls current occupancy the sum of direct readings from every perimeter. The other calls `trueOccupancy` the entry-minus-exit balance from configured mall entrances. They are both reasonable metrics in different contexts, but they are not interchangeable. One endpoint also falls back to summing every footfall line when no mall entrance is configured, which can count the same visitor multiple times.

### Concrete example

A shopper crosses a mall door, a corridor line, and a store door. If the mall-entry flag is missing, the fallback can treat the same one person as three visitors. Separately, direct cameras for an atrium and an overlapping corridor can each see 20 people; summing them as a mall count says 40 even when the same people are in both areas.

### What a user could see

Different screens, widgets, reports, or API clients can show different “occupancy” and “visitors” numbers for the same moment. The current Analytics page’s main card is already a mall balance, while its trend averages direct area readings. The UI labels need to state this instead of making the values appear to be one series.

### Data currently stored

```json
{
  "type": "footfall",
  "is_mall_entry": true,
  "totalIn": 1245,
  "totalOut": 1015
}
```

and, separately:

```json
{
  "type": "perimeter",
  "label": "Food Court",
  "latestCount": 87,
  "lastUpdated": 1788509100000
}
```

The first record supports a **mall occupancy estimate** only when the exterior boundary set is complete. The second supports **people inside Food Court now**. Neither record proves a sum of arbitrary zones equals whole-mall occupancy.

### Source proof

- `/api/analytics/kpis` falls back from configured mall boundaries to all footfall lines and sums direct perimeters as `currentOccupancy` in [`services/analytics/src/services/analytics-queries.service.ts`](../../services/analytics/src/services/analytics-queries.service.ts#L204).
- `/api/analytics/global-kpis` derives `trueOccupancy` only from `is_mall_entry` footfall records in the same file at [`#L297`](../../services/analytics/src/services/analytics-queries.service.ts#L297).
- Trend aggregation averages direct perimeter `count` rows only, not entry-minus-exit balances, at [`#L532`](../../services/analytics/src/services/analytics-queries.service.ts#L532).
- Both public routes exist under `/api/analytics` in [`services/api-gateway/src/api/analytics/analytics.controller.ts`](../../services/api-gateway/src/api/analytics/analytics.controller.ts).

### Required correction

1. Publish metric-specific endpoints or a typed response envelope. Do not return a bare `occupancy` field.
2. Remove the “all footfall” fallback. Missing boundary configuration must return `unknown` with a setup action, not an inflated count.
3. Restrict any sum of direct areas to an explicitly configured non-overlapping coverage set. Otherwise present named areas separately.
4. Update the UI copy:
   - `Mall occupancy (estimate)` — “main-door entries minus exits”; show coverage and last update.
   - `People inside now` — include the actual named area or perimeter.
   - `Footfall` — show crossings, never call it occupancy.
5. Version the response additively; migrate web, mobile, reporting, and external clients before removing legacy properties.

### Acceptance checks

- An unconfigured mall has `mall_occupancy_estimate: unknown`, not a sum of corridor/store crossings.
- A configured complete mall boundary gives balance 230 for totals 1,245/1,015.
- Two overlapping direct area cameras may appear as two named values but must not appear in a whole-mall total without an explicit coverage configuration.
- Every screen and report can show the metric name, method, scope, unit, quality state, and update time.

**Owner:** Analytics contract owner, API Gateway, web/mobile analytics consumers, Reports.

---

## P0-5 — Reports can calculate from its own empty copies instead of owner data

### Plain statement

The Reports service registers its own copies of camera, alert, perimeter, footfall, recording, live-state, and occupancy collections in the Reports database. The current task record states that these copies are not populated. One specific collection, `occupancy_events`, has no writer anywhere in the current repository. Reports therefore can generate a formally valid document containing false zeroes. It can also return 100% uptime when there are no camera-status rows at all.

### Concrete example

If a report window has no report-local camera status rows, the current code uses 100 as `systemUptimePct`. That does not mean every camera was healthy; it means no rows were available to measure. If `occupancy_events` is empty, occupancy charts have no factual source.

### What a user could see

An enterprise report can say “0 entries, 0 alerts, 100% uptime,” which looks like a clean operating day rather than “data unavailable.” This is particularly dangerous because reports are retained, exported, and used for business decisions.

### Data currently stored

```json
{
  "tenantId": "tenant-a",
  "cameraId": "cam-foodcourt-1",
  "floorId": "floor-1",
  "peopleCount": 87,
  "ts": 1788509100000
}
```

This is the report-local `occupancy_events` shape. It is a direct people-count sample, not a footfall record. The repository-wide source review recorded no current writer for it. Its 30-day TTL also makes it unsuitable as a long-term report authority.

### Source proof

- Reports registers `OccupancyEventEntity` and other copied domain models in [`services/reports/src/modules/shared-domain-imports.ts`](../../services/reports/src/modules/shared-domain-imports.ts#L7).
- Reports reads the local occupancy model in [`services/reports/src/services/reports.service.ts`](../../services/reports/src/services/reports.service.ts#L1152).
- The empty-row branch returns `systemUptimePct: 100` in [`services/reports/src/services/reports.service.ts`](../../services/reports/src/services/reports.service.ts#L679) and again in the analytics summary path at [`#L1842`](../../services/reports/src/services/reports.service.ts#L1842).
- The current project task evidence documents the missing producers and empty report-local data at [`context/CURRENT_TASK.md`](../../context/CURRENT_TASK.md#L87). The `occupancy_events` schema itself is in [`services/reports/src/models/occupancy-event.model.ts`](../../services/reports/src/models/occupancy-event.model.ts).

### Required correction

1. Make Reports own only report definitions, run records, rendered output, delivery state, and report audit data.
2. Make Reports request a versioned, tenant-authorized report snapshot from the service that owns each metric. It must not read copied collections as another service’s database mirror.
3. If an owner cannot provide a metric with an acceptable quality state, render `Not available — reason`, not zero or 100%.
4. Remove or quarantine the orphan `occupancy_events` model after the owner-read contract is working. Do not add another writer merely to keep an incorrect duplicated authority alive.
5. Add a report `dataQuality` section listing source, coverage, freshness, missing metrics, and contract version.

### Acceptance checks

- A report for a tenant with no eligible data reads `Not available`, never `0` and never `100%`.
- A report with Analytics-provided area count 87 and exact crossings 1,245/1,015 displays their distinct metric labels and methods.
- A tenant-negative test proves Reports cannot obtain another tenant’s snapshot.
- A report run records source contract versions and timestamps so a later audit can reproduce its inputs.

**Owner:** Reports service owner, with Analytics, Alerts, Recordings, and Topology owners supplying read contracts.

---

## P1-6 — the declared database ownership map disagrees with active service configuration

### Plain statement

The repository has a central list meant to say which service owns which permanent database and collections. Several active services contradict it: IAM and Integration Hub have active Mongo databases that are absent from the list, while Legal is listed as PostgreSQL but its service configuration defaults to Mongo. This prevents a reliable answer to “who owns this data?”

### Concrete example

An operator prepares a backup, tenant deletion, access policy, or migration from the ownership catalogue. The catalogue tells them Legal is in PostgreSQL, while the service starts with a Mongo default. The operator can back up, encrypt, delete, or grant access to the wrong place.

### What a user could see

Usually nothing immediately. The failure appears later as missing data after a recovery, data surviving a deletion request, an outage during migration, or an audit that cannot prove where customer data lives.

### Data currently stored

The relevant information is control data, not a customer event. It should be one canonical registry row per service, for example:

```json
{
  "service": "legal",
  "provider": "postgresql",
  "logicalDatabase": "veyviz_legal",
  "ownedCollectionsOrTables": ["legalDocuments", "legalAcceptances"],
  "runtimeConfigContract": "LEGAL_DB_URL_FILE",
  "owner": "Legal"
}
```

At present the central map and the active configuration do not agree on this row.

### Source proof

- The ownership registry assigns Legal to PostgreSQL in [`libs/data-authority/src/database-authority.ts`](../../libs/data-authority/src/database-authority.ts#L312).
- Legal’s runtime Mongo module defaults to `veyviz_legal` in [`services/legal/src/config/mongo.module.ts`](../../services/legal/src/config/mongo.module.ts#L43).
- IAM defaults to `veyviz_iam` in [`services/iam/src/config/mongo.module.ts`](../../services/iam/src/config/mongo.module.ts#L45), but is absent from the registry.
- Integration Hub enforces `veyviz_integration_hub` as its authority in [`services/integration-hub/src/config/mongo.module.ts`](../../services/integration-hub/src/config/mongo.module.ts#L42), but is absent from the registry.

### Required correction

1. Choose one canonical registry and generate service startup configuration and runbook inventory from it; do not maintain parallel hand-written truths.
2. Add every active persistent service, including IAM and Integration Hub.
3. Resolve Legal’s provider decision before any further migration work. A service must not have PostgreSQL in the authority registry and Mongo as its default runtime data store.
4. Enforce build-time and startup checks: a service must refuse to start if its configured provider/database does not match its registry entry.
5. Add owner, data classification, retention, backup/restore procedure, deletion participant, and permitted reader contracts for every data store.

### Acceptance checks

- CI compares all service database modules to the canonical registry and fails on additions, omissions, provider mismatch, or database-name mismatch.
- A deployment manifest test proves each service receives only its own credential reference.
- A tenant purge dry-run produces one complete participant list from the same registry and records an outcome per participant.

**Owner:** Platform architecture / data governance, with every persistent-service owner accountable for their row.

---

## P1-7 — alert thresholds do not carry a unit and can be invalid in storage

### Plain statement

One shared threshold shape is used for people counts, queue lengths, dwell time in seconds, and percentages. The normal API validation caps every threshold at 100, but the stored database field is an untyped object and seed/direct writes can bypass that validation. The default dwell profile already needs 300 seconds, which proves 0–100 is not a universal rule.

### Concrete example

For dwell time, `high: 300` means “five minutes.” For camera availability, `high: 75` means “75 percent.” For queue length, `high: 25` means “25 people.” A generic UI slider cannot know which unit it is editing. A normal API write of 300 can be rejected by the shared 0–100 rule; a direct seed can still store it.

### What a user could see

Settings can describe a five-minute dwell rule as if it were a percentage, reject a valid dwell value, or show the wrong units. Alert severity can be inconsistent after seeded/configured data bypasses gateway validation.

### Data currently stored

```json
{
  "key": "ai_rule_dwell_threshold",
  "thresholds": { "low": 0, "medium": 60, "high": 300 }
}
```

The three numbers have no stored `metric`, `unit`, comparison rule, or version. `thresholds` is persisted as a generic Object rather than a nested numeric schema.

### Source proof

- The stored alert type declares `thresholds` as `@Prop({ type: Object })` in [`services/alerts/src/models/alert-type.model.ts`](../../services/alerts/src/models/alert-type.model.ts#L43).
- Gateway/shared validation limits `low`, `medium`, and `high` to 0–100 in [`libs/shared/src/domain/enums.ts`](../../libs/shared/src/domain/enums.ts#L14).
- Default alert types use the same three properties for crowd count, queue count, dwell seconds (`high: 300`), and availability percentage in [`libs/shared/src/domain/alert-type.ts`](../../libs/shared/src/domain/alert-type.ts#L115).

### Required correction

1. Replace the generic shape in new data with a unit-tagged severity profile:

```json
{
  "metric": "dwell_duration",
  "unit": "seconds",
  "comparison": "greater_than_or_equal",
  "bands": [
    { "severity": "medium", "value": 60 },
    { "severity": "high", "value": 300 }
  ],
  "contractVersion": 2
}
```

2. Validate the profile in the service domain as well as the gateway. Seeder, migration, internal RPC, and direct writes must use the same validator.
3. Use per-metric bounds: percent 0–100; counts non-negative integers; duration non-negative seconds; no cross-metric shared cap.
4. Migrate existing rows with explicit known units and quarantine unknown custom rows for operator review.

### Acceptance checks

- A dwell rule accepts 300 seconds and displays `5 minutes`.
- A camera availability rule accepts only 0–100 percent.
- A direct/seed write with a string, inverted bands, unknown unit, or invalid value is rejected by the domain service.
- The alert evaluator, settings UI, API, seed jobs, and audit payload all use the same contract version.

**Owner:** Alerts and topology/rule configuration owners. **Dependencies:** all seed and internal-write code paths must be enumerated before cutover.

---

## P1-8 — the current state path is sized for a small estate and will not scale safely

### Plain statement

The analytics service keeps live state and sampling timestamps in in-process maps. It updates crossing rows one at a time, and the daily job reads and broadcasts every tenant’s rows in one pass. The code itself says that is safe only for “a handful of tenants, hundreds of rows each.” It is not an enterprise-scale design.

### Concrete example

If 2,000 cameras report at once, a 500 ms flush can execute a sequential database update for each crossing row. At the same time, a process restart loses its in-memory sampling map, changing which historical points are emitted. If multiple service replicas process the same inputs, each has a different map unless work is partitioned.

### What a user could see

At scale: delayed counts, gaps or spikes in history, uneven freshness between tenants, and a large all-tenant update/broadcast burst. In the worst case, dashboards may disagree briefly after a restart or traffic surge.

### Data currently stored

The persistent rows are normal counter/readings, but correctness also depends on volatile process-local structures:

```ts
lastKnownCounts: Map<string, number>
footfallDeltaAccum: Map<string, { deltaIn: number; deltaOut: number }>
pendingUpdates: Map<string, ...>
lastHistoryTs: Map<string, number>
```

Those values disappear on process restart and are not shared across replicas.

### Source proof

- The process-local maps are declared in [`services/analytics/src/services/analytics.service.ts`](../../services/analytics/src/services/analytics.service.ts#L330).
- Footfall updates are issued inside a `for` loop using awaited `findOneAndUpdate` calls in the same service at [`#L1908`](../../services/analytics/src/services/analytics.service.ts#L1908).
- The daily reset loads all tenant rows and its comment says the one-pass approach is safe for only a handful of tenants/hundreds of rows at [`#L2307`](../../services/analytics/src/services/analytics.service.ts#L2307).

### Required correction

1. Remove the all-tenant daily reset path as part of P0-2.
2. Partition ingest by a stable key such as `{tenantId, boundaryId}` so one logical input stream has one active consumer at a time.
3. Make idempotency and accepted-event state durable; no business correctness may depend on a process-local map surviving restart.
4. Batch writes with bounded bulk operations and back-pressure. Measure queue age, input lag, accepted/deduplicated/rejected counts, and per-tenant delay.
5. Retain only performance caches in memory. Rebuilding a cache must not change a historical total.

### Acceptance checks

- Restart the analytics service mid-burst. Exact accepted crossing totals before/after restart remain equal to the source-event ledger.
- Run two consumer replicas in a controlled partitioning test; each source event is accepted exactly once.
- Load test the agreed enterprise camera/event profile and publish p95 ingest delay, database write time, tenant fairness, and dashboard freshness.
- A single tenant surge must not delay another tenant’s measurement updates beyond the agreed SLO.

**Owner:** Analytics platform. **Dependencies:** capacity targets must be agreed before implementation; no hard-coded “small estate” assumptions remain in the critical path.

---

## P2-9 — a lightweight LLM must retrieve verified measurements, not interpret ambiguous records

### Plain statement

A small/cheap LLM is useful for turning a business question into a short explanation. It is not reliable enough to infer whether `300` means seconds, whether `latestCount` means a balance or recent activity, whether two areas overlap, or whether data is stale. The current ambiguous fields force the model to guess exactly the facts it must not guess.

### Concrete example

Question: “How many people are in the mall and why did it change?”

Unsafe retrieval gives a lightweight model raw documents containing `latestCount: 4`, `totalIn: 1245`, a Food Court `latestCount: 87`, and threshold `high: 300`. It may answer “4 people” or call 300 a percentage.

Safe retrieval gives it this verified fact bundle:

```json
{
  "metric": "mall_occupancy_estimate",
  "value": 230,
  "unit": "people",
  "calculation": "entry_exit_balance",
  "scope": { "kind": "mall", "label": "City Centre Mall" },
  "quality": { "state": "good", "inputCoverage": 100 },
  "explanationFacts": { "entries": 1245, "exits": 1015 },
  "observedAt": "2026-09-04T10:05:00+05:30"
}
```

The model can safely say: “Estimated mall occupancy is 230 people, based on 1,245 entries minus 1,015 exits. Updated at 10:05.”

### What a user could see

Answers become explainable and consistent with the screen: the model names the scope, method, quality, and time. When data is incomplete it says so instead of inventing a number.

### Data required for retrieval

Create a tenant-scoped, access-controlled **fact view**, not a copy of raw operational documents. Each row/document must contain the `MeasurementV2` fields plus an immutable source reference and an authorization scope. Retrieve by deterministic filters first:

```ts
{
  tenantId,
  allowedSiteIds,
  allowedCameraIds,
  metric,
  scopeId,
  observedAtRange,
  qualityState
}
```

Use semantic/vector search only to find narrative documents, labels, runbooks, and previously approved explanations. Do not use it to choose numerical values, cross tenant boundaries, or calculate totals.

### Required correction

1. Build a deterministic retrieval tool that accepts only allow-listed metrics, scopes, ranges, and aggregation types, then returns typed facts from owner APIs/materialized read models.
2. Give the LLM a constrained answer schema requiring `metric`, `value`, `unit`, `scope`, `method`, `observedAt`, `quality`, and source references.
3. The application, not the LLM, performs arithmetic, timezone conversion, access control, and freshness/coverage decisions.
4. Require the LLM to answer “not available” when quality is `unknown`, `stale`, or `incomplete` for the requested use case.
5. Log question intent, retrieved fact IDs, contract version, answer, and model version without storing unnecessary personal/biometric content.

### Trade-off and acceptance checks

| Choice | Benefit | Cost / guardrail |
| --- | --- | --- |
| Lightweight LLM + typed fact tool | Low latency/cost; consistent summaries | Cannot perform unconstrained database reasoning; deterministic code owns calculations |
| Larger model over raw data | More flexible wording | Still cannot repair ambiguous data; higher cost and higher hallucination/privacy risk |
| No LLM for numeric answers | Maximum correctness | Less conversational; use templates for common questions |

- A test suite asks 100 variants of “people in mall,” “Food Court count,” “today’s entries,” and “dwell threshold.” Every numeric answer matches the typed fact view exactly.
- Cross-tenant and unauthorized-scope prompts return no facts.
- A stale direct reading yields “not available/freshness issue,” never a confident count.
- Evaluation tracks factual accuracy, unsupported-number rate, p95 answer latency, cost per answer, and abstention correctness—not only answer fluency.

**Owner:** AI/retrieval platform, consuming owner-approved Analytics/Alerts/Reports fact contracts. **Non-negotiable:** an LLM is never the source of truth for a metric.

---

## Delivery sequence

### Phase 0 — freeze meaning before changing data

1. Publish a metric dictionary signed off by Product, Analytics, Reports, and UI owners.
2. Decide the complete exterior boundary configuration and opening-baseline policy for every mall/site that wants a mall estimate.
3. Declare the tenant/site timezone and business-day start authority.
4. Disable or label any UI/report number whose scope/method cannot be stated truthfully.

### Phase 1 — add exact data without breaking existing screens

1. Add `MeasurementV2`, immutable crossing events, direct-reading freshness, and daily rollup schemas.
2. Add idempotency constraints and indexes before enabling writes.
3. Dual-write old fields and new facts; do not read the new facts in customer-facing screens yet.
4. Emit reconciliation telemetry comparing old live totals, new ledger totals, and input event counts.

### Phase 2 — validate and switch reads

1. Run controlled tenant canaries with an agreed door/camera test script.
2. Fix any mismatch; do not average or silently smooth it away.
3. Switch web, mobile, reporting, and exports to the versioned typed contract.
4. Make Reports use owner-provided snapshots and render unavailable data honestly.

### Phase 3 — retire unsafe paths

1. Stop daily reset of live state.
2. Remove the all-footfall fallback and legacy generic occupancy fields from new clients.
3. Remove/quarantine report-local foreign models, including the orphan occupancy model, after an auditable retention decision.
4. Migrate unitless threshold data; reject legacy direct writes once every known path uses the domain validator.
5. Delete legacy readers only after a retention period, reconciliation sign-off, and rollback window.

## Release gates

A change must not be considered ready until all of these are true:

- Metric contract tests prove unit, scope, calculation method, timezone, and quality state for every returned measurement.
- Event idempotency and restart tests prove exact crossing totals survive retry, restart, and replica failover.
- Day-boundary tests prove live counts do not become zero merely because the reporting day changes.
- Report test proves missing inputs render unavailable, never false zero/100%.
- Database registry CI proves every persistent service has one declared authority that matches runtime configuration.
- Tenant-negative tests prove no fact, report snapshot, or retrieval answer crosses authorization boundaries.
- Load tests meet the agreed tenant-fairness and freshness SLOs at the intended camera/event volume.
- Lightweight-LLM evaluation proves every number comes from a cited typed fact, or the answer abstains.

## Decisions required from engineering leadership

1. Approve the canonical meaning of **mall occupancy estimate**: exterior entry/exit balance plus opening-baseline policy, with no misleading fallback.
2. Name the authoritative provider for direct area count, exact crossing ledger, rollups, report snapshots, and database ownership registry.
3. Choose retention periods for raw crossing events, direct reading samples, daily rollups, report input snapshots, and evidence/audit records.
4. Set capacity targets: cameras, maximum crossing events/second, tenants, p95 freshness, and report window size.
5. Approve the API-versioning window and the legacy-field removal date.

