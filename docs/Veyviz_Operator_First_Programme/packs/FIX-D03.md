# FIX-D03 — Retain and count every accepted entry and exit exactly once

## Binding wrapper: current owner order
Release R1A. Source pack D03 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1A -> FIX-D03
     -> original 8 implementation jobs / 7 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: analytics. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Retain and count every accepted entry and exit exactly once


## 1. What this work means

The live counter receives every crossing delta, but the retained event history writes at most one row per line every five seconds. Deltas that arrive during the skipped interval are not accumulated into the next historical row. Therefore a report that sums historical `countIn` and `countOut` can undercount real footfall.

**Intended scope of this pack:** Create the exact crossing ledger without converting sampled direct-area readings into an exact ledger. Mark old sampled crossing history honestly; no invented exact backfill.

## 2. Concrete product example

Between 10:00:00 and 10:00:05, a door receives five updates: `1 in`, `1 in`, `1 out`, `2 in`, `1 in`. The true result is 5 entries and 1 exit. If only the first update is selected by the five-second sampler, history records 1 entry and misses the rest, while the live running total may still be 5/1.

## 3. What the customer sees

The immediate dashboard can look plausible, while a trend, hourly chart, report, or exported historical total is lower than the actual door traffic. The mismatch gets worse as event rate rises.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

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

Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
Source lines 180–233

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
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** D03. **Original requirement:** P0-3. Numbering follows the source organization, not execution order.

**Source priority:** P0 — source-defined historical-count correctness risk.

**Responsible team:** Analytics; device/ingest owner supplies stable source event identity.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Inspect HISTORY_SAMPLE_INTERVAL_MS gating, the latestIn/latestOut history writer and the perimeter-event model’s documented 30-day TTL. Trace trend/report/export sums of countIn/countOut and current counters. Identify actual device delta identity and retry semantics before enabling new writes.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### D03-T01. Agree stable crossing identity

- [ ] Require a stable source event ID or explicitly documented idempotency key per accepted delta. Use tenantId/boundaryId/sourceEventId uniqueness or the approved equivalent; absence of stable identity blocks new exact acceptance rather than inviting timestamp guesses.

### D03-T02. Create immutable crossing events

- [ ] Store each accepted entry/exit delta once with boundary, source identity, time, quantities and required lineage. Do not discard deltas between sampled writes or infer them later from sampled counters.

### D03-T03. Batch without losing additions

- [ ] Implement bounded efficient writes, durable dedupe and back-pressure with D08. Exact replay of an event/batch adds nothing; no correctness depends on an in-memory sampler surviving.

### D03-T04. Retain direct samples as samples

- [ ] Keep sampled direct area readings clearly separate. Their count is a level measurement, not an entry/exit event quantity.

### D03-T05. Build deterministic hour/day rollups

- [ ] Compute hourly/daily totals from accepted immutable crossings using the approved timezone/day policy. Record separate retention for raw events and aggregates; no duration is chosen by this pack.

### D03-T06. Reconcile every consumer

- [ ] Compare accepted input IDs and sums with live totals, hourly/daily rollups, reports and exported totals for the same post-cutover period. Any mismatch must be fixed, not smoothed or averaged.

### D03-T07. Label pre-cutover history

- [ ] Mark older crossing history/reports sampled or non-auditable. Do not claim exact backfill of deltas that were never retained. Preserve the known historical limitation in exports and reports.

### D03-T08. Migrate safely

- [ ] Install unique constraints before enabling new exact writes, dual-write for comparison, move readers under approved gates and retire the unsafe historical path only after consumer audit.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| D03-V01 | Five-second example | Within five seconds accept 1 in, 1 in, 1 out, 2 in, 1 in. Retained history and rollups equal 5 entries and 1 exit. |
| D03-V02 | 1000 deliveries | Send 1000 delta deliveries containing repeated delivery of 50 source IDs: retain 950 unique accepted events, with exact sums of their quantities. The bundled generated quantities are clearly test-fixture choices, not source claims. |
| D03-V03 | Whole-batch replay | Resend the entire batch. Record and total counts do not change. |
| D03-V04 | Consumer reconciliation | Live, hourly rollup, report and export sums agree for the exact cutover range. |
| D03-V05 | Restart/concurrency | Coordinate restart/two-consumer testing with D08; immutable accepted event sums remain the reference. |
| D03-V06 | History labels | A pre-cutover sampled report is not presented as exact or auditable, and no missing-event backfill is fabricated. |
| D03-V07 | Retention separation | Raw-event and aggregate retention follow separate approved policies; expiring detail does not silently change a retained published aggregate. |


## 9. Decisions that must not be guessed

### DEC-01 — Exact message identity, versions and content fingerprints

**Source gap/tension:** The sources require stable identity and changed-body conflicts but do not supply complete field types, canonical serialization, fingerprint algorithm or maximum sizes for every event family.

**Decision required:** Approve the versioned base/review/measurement/health/fact/receipt envelopes, canonical immutable fields, comparison algorithm and replay response. Never replace full identity with camera name/time.

**Source:** EDGE §4 association and §8 pseudocode; DATA P0-3

**Status:** Not decided by this package.

### DEC-18 — Authoritative timezone and business-day start

**Source gap/tension:** Asia/Kolkata is an example; the source requires a tenant/site authority but does not select a default boundary or resolve conflicting site settings.

**Decision required:** Approve the IANA timezone/day-start authority, opening-baseline/time-range handling and second-zone acceptance fixture. Total, peak, trend and report must share the same range.

**Source:** DATA P0-2 and Delivery Phase0

**Status:** Not decided by this package.

### DEC-19 — Capacity, retention-backed replay and operating limits

**Source gap/tension:** Cameras2000, flush 500 ms and history 30 days describe examples/current behavior, not a chosen future service target.

**Decision required:** Agree cameras/events/second/tenants, p95 delay/freshness, fair-share bounds, batching/back-pressure limits and retention sufficient for accepted replay. Record measured results against targets.

**Source:** DATA P1-8 and Leadership3–4

**Status:** Not decided by this package.

### DEC-27 — API transition, retention/rollback window and removal date

**Source gap/tension:** Both sources preserve old clients until audit. DATA requires an explicit versioning window/removal date and retirement only after reconciliation/retention/rollback conditions.

**Decision required:** Inventory clients and approve additive contract rollout and retirement date. Old readers/writers are removed only after their specific gates, not when a lane’s tests happen to pass.

**Source:** EDGE R12; DATA Delivery and Leadership5

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- D01: delta meaning and measurement contract
- D02: business period
- D08: safe batch/consumer implementation
- D04/D05: consumers
- E02: shared source identity when reused
- E12: cutover/legacy-history notice

**Parallel work:** One owner implements exact acceptance for E07/D01/D03/D08. Report/export verification can proceed against shared fixtures; two independent crossing writers would violate the one-count intention.

## 11. Deliverables and handback

- [ ] Immutable idempotent crossing ledger
- [ ] Efficient bounded writer
- [ ] Hourly/daily rollups and separate retention
- [ ] Source-event reconciliation tools/tests
- [ ] Sampled-history labels and migration evidence

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Do not delete accepted exact events when reverting readers. Preserve source identities and reconciliation ledger. Old missing data cannot be recovered by rollback; keep its sampled label.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T19-R06]
Measurement | Add after versioned contract | Sends occupancy/queue/dwell etc. | Saves facts even when alert schedule inactive; derives rollups.

[DATA-L0614]
1. Add `MeasurementV2`, immutable crossing events, direct-reading freshness, and daily rollup schemas.

[DATA-L0615]
2. Add idempotency constraints and indexes before enabling writes.

[DATA-L0617]
4. Emit reconciliation telemetry comparing old live totals, new ledger totals, and input event counts.

[DATA-L0639]
- Event idempotency and restart tests prove exact crossing totals survive retry, restart, and replica failover.

[DATA-L0650]
2. Name the authoritative provider for direct area count, exact crossing ledger, rollups, report snapshots, and database ownership registry.

[DATA-L0651]
3. Choose retention periods for raw crossing events, direct reading samples, daily rollups, report input snapshots, and evidence/audit records.
~~~~

</details>
