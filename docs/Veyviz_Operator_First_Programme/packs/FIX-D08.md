# FIX-D08 — Preserve exact results through restarts, multiple workers and heavy traffic

## Binding wrapper: current owner order
Release R1A. Source pack D08 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1A -> FIX-D08
     -> original 8 implementation jobs / 7 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: analytics. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Preserve exact results through restarts, multiple workers and heavy traffic


## 1. What this work means

The analytics service keeps live state and sampling timestamps in in-process maps. It updates crossing rows one at a time, and the daily job reads and broadcasts every tenant’s rows in one pass. The code itself says that is safe only for “a handful of tenants, hundreds of rows each.” It is not an enterprise-scale design.

**Intended scope of this pack:** Remove business-correctness dependence on process-local maps; partition work safely; batch with back-pressure; prove exact counts and customer fairness at approved load.

## 2. Concrete product example

If 2,000 cameras report at once, a 500 ms flush can execute a sequential database update for each crossing row. At the same time, a process restart loses its in-memory sampling map, changing which historical points are emitted. If multiple service replicas process the same inputs, each has a different map unless work is partitioned.

## 3. What the customer sees

At scale: delayed counts, gaps or spikes in history, uneven freshness between tenants, and a large all-tenant update/broadcast burst. In the worst case, dashboards may disagree briefly after a restart or traffic surge.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

The persistent rows are normal counter/readings, but correctness also depends on volatile process-local structures:

```ts
lastKnownCounts: Map<string, number>
footfallDeltaAccum: Map<string, { deltaIn: number; deltaOut: number }>
pendingUpdates: Map<string, ...>
lastHistoryTs: Map<string, number>
```

Those values disappear on process restart and are not shared across replicas.

Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
Source lines 475–525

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
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** D08. **Original requirement:** P1-8. Numbering follows the source organization, not execution order.

**Source priority:** P1 — source-defined risk to enterprise operation and scale.

**Responsible team:** Analytics platform; engineering leadership agrees camera/event/tenant/freshness targets.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Inspect lastKnownCounts, footfallDeltaAccum, pendingUpdates and lastHistoryTs in analytics.service.ts; sequential awaited footfall writes; all-tenant reset load/broadcast. Determine actual ingest transport, consumer ownership and storage transaction guarantees rather than introducing a new platform from the v8 package.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### D08-T01. Agree capacity before implementation acceptance

- [ ] Record cameras, maximum crossing events/second, tenants, p95 freshness/ingest delay, database write target, fairness and report window. Source example 2000 is a scenario, not a certified capacity promise.

### D08-T02. Partition stable inputs

- [ ] Use a stable tenant/boundary key or approved equivalent so each logical stream has one active consumer at a time. Document handoff/failover ownership and stale-worker behavior.

### D08-T03. Make acceptance durable

- [ ] Keep event identity and accepted state in durable owner storage. An in-memory performance cache may be rebuilt; it cannot decide whether an event was already counted or which historical quantities survive.

### D08-T04. Batch with bounded pressure

- [ ] Replace unbounded/sequential hot writes with bounded bulk operations and back-pressure that preserve every accepted delta and replay outcome. No silent event eviction or double count.

### D08-T05. Remove global reset burst

- [ ] Coordinate D02 retirement of the all-tenant reset and full zero broadcast. Do not retain small-estate assumptions in the critical path.

### D08-T06. Measure customer-specific performance

- [ ] Instrument queue age, input lag, accepted/deduplicated/rejected counts, per-tenant delay and database write time. Capture dashboard freshness under normal, burst, restart and uneven-tenant load.

### D08-T07. Prove concurrency and failover

- [ ] Run two controlled consumers against approved partitioning; kill/restart one mid-burst; compare exact before/after accepted event ledger and aggregates.

### D08-T08. Publish results and limits

- [ ] Report the tested profile, p95 values, fairness, freshness, failures and remaining bottlenecks. A synthetic suite passing below target does not establish enterprise readiness.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| D08-V01 | Mid-burst restart | Restart Analytics under controlled load. Exact accepted crossing totals match the immutable ledger before and after recovery. |
| D08-V02 | Two consumers | Controlled two-replica partitioning accepts each source event exactly once; duplicate delivery does not become duplicate totals. |
| D08-V03 | Cache rebuild | Lose/rebuild process caches. Retained historical totals and current accepted state do not change simply due to cache loss. |
| D08-V04 | Approved enterprise profile | Publish actual p95 ingest delay, write time, per-customer delay/fairness and dashboard freshness for the agreed camera/event/tenant profile. |
| D08-V05 | Tenant surge | One tenant’s surge cannot push another beyond the agreed freshness/latency target. |
| D08-V06 | Reset removed | After approved D02 cutover there is no all-tenant live-zero reset/broadcast burst. |
| D08-V07 | Back-pressure | A slow owner store produces bounded observable backlog/retry behavior with no lost accepted delta or fabricated success. |


## 9. Decisions that must not be guessed

### DEC-01 — Exact message identity, versions and content fingerprints

**Source gap/tension:** The sources require stable identity and changed-body conflicts but do not supply complete field types, canonical serialization, fingerprint algorithm or maximum sizes for every event family.

**Decision required:** Approve the versioned base/review/measurement/health/fact/receipt envelopes, canonical immutable fields, comparison algorithm and replay response. Never replace full identity with camera name/time.

**Source:** EDGE §4 association and §8 pseudocode; DATA P0-3

**Status:** Not decided by this package.

### DEC-19 — Capacity, retention-backed replay and operating limits

**Source gap/tension:** Cameras2000, flush 500 ms and history 30 days describe examples/current behavior, not a chosen future service target.

**Decision required:** Agree cameras/events/second/tenants, p95 delay/freshness, fair-share bounds, batching/back-pressure limits and retention sufficient for accepted replay. Record measured results against targets.

**Source:** DATA P1-8 and Leadership3–4

**Status:** Not decided by this package.

### DEC-26 — Live environment authorization, supplier evidence and missing underlying references

**Source gap/tension:** The handoff explicitly authorizes no deployment/cloud/vendor activation. It summarizes an external contract’s sections/appendices without supplying that full external contract or edge code.

**Decision required:** Name the selected repo/environment and explicitly allowed tests/mutations. Obtain vendor outbox/masking/delete/restart/corruption proof and any needed full appendix. Never represent local mocks or source coverage as vendor/runtime certification.

**Source:** EDGE Status,§11,§12; DATA Scope/Release gates

**Status:** Not decided by this package.

### DEC-28 — Exact cutover timing for resets and reader migration

**Source gap/tension:** DATA correction says remove the live reset; its Delivery Phase3 schedules final retirement. EDGE lists read migration before one-camera canary, whereas DATA Phase2 describes canaries before switching reads.

**Decision required:** Preserve both descriptions and approve the operational controlled-test versus customer-read sequence. Specify when live-reset stop and legacy-read retirement become safe; no replacement execution schedule is imposed here.

**Source:** EDGE R12/§9; DATA P0-2 and Delivery Phases1–3

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- D03: immutable exact ledger and replay identity
- D02: global-reset retirement
- D01/E07: fact/quality meaning
- E11: safe customer separation
- E12: authorized stress/restart environment

**Parallel work:** D03/D08/E07 share one acceptance writer owner. Metrics/testing can run independently; multiple agents cannot replace the same consumer loop in parallel. No automatic production-scale load test.

## 11. Deliverables and handback

- [ ] Stable work-partition/failover design
- [ ] Durable accepted-event state and bounded writer
- [ ] Per-customer pressure/freshness metrics
- [ ] Two-worker/restart/tenant-surge test harness
- [ ] Measured agreed-capacity report

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Preserve durable progress and event identities when changing worker counts/version. Never roll back to two active logical owners or map-dependent acceptance; operational restarts/load require explicit approved scope.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T24-R24]
5.8 Partitioning indexes | Typed searchable fields and bounded extensions | Engineering design

[DATA-L0639]
- Event idempotency and restart tests prove exact crossing totals survive retry, restart, and replica failover.

[DATA-L0644]
- Load tests meet the agreed tenant-fairness and freshness SLOs at the intended camera/event volume.

[DATA-L0652]
4. Set capacity targets: cameras, maximum crossing events/second, tenants, p95 freshness, and report window size.
~~~~

</details>
