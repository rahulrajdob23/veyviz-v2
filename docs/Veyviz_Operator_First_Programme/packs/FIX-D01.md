# FIX-D01 — Separate area counts, crossings and whole-mall estimates

## Binding wrapper: current owner order
Release R1A. Source pack D01 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1A -> FIX-D01
     -> original 8 implementation jobs / 6 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: analytics. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Separate area counts, crossings and whole-mall estimates


## 1. What this work means

The application has one field called `latestCount`. For a directly measured area it means “people inside now.” For a crossing line, the model says it means “people entered minus people exited,” but the write code actually stores only the number of crossings in the latest update. The same stored field therefore changes meaning depending on where it came from.

**Intended scope of this pack:** Publish the additive versioned measurement contract. Stop treating latestCount as one cross-purpose quantity. Preserve legacy readers during the approved migration.

## 2. Concrete product example

At the Main Door today:

- 1,245 people have entered;
- 1,015 people have exited;
- the mall occupancy estimate is `1,245 - 1,015 = 230` people;
- the most recent update contains 3 entries and 1 exit.

The current writer stores `latestCount: 4`, not `230`, because it calculates `3 + 1`. A later reader that trusts the model comment and treats `latestCount` as the balance will show the wrong thing.

## 3. What the customer sees

A card or report can call `4` “occupancy,” even though it is only “four crossing events in the latest flush.” Conversely, the actual `230` balance is derived from two different fields. The user has no way to distinguish the two from the field name.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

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

Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
Source lines 59–124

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
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** D01. **Original requirement:** P0-1. Numbering follows the source organization, not execution order.

**Source priority:** P0 — source-defined risk of materially false operational numbers or reports.

**Responsible team:** Analytics service and API Gateway analytics route owners; Topology declares the complete exterior boundary set.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Recheck the handoff’s exact source locations: services/analytics/src/models/perimeter.model.ts; services/analytics/src/services/analytics.service.ts around the latestCount/totalIn/totalOut writer; services/analytics/src/services/analytics-queries.service.ts around global occupancy. Inventory every reader/export/UI using latestCount, totalIn, totalOut, currentOccupancy or trueOccupancy. Record the reviewed revision and what changed since the source baseline.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### D01-T01. Freeze the metric dictionary

- [ ] Use the exact MeasurementV2 metric/unit/calculation/scope/observedAt/quality/source fields in the source. Product, Analytics, Reports and UI approve their meanings. Do not rename entry crossings as unique visitors or a direct area reading as mall occupancy.

### D01-T02. Resolve unavailable representation explicitly

- [ ] The source type requires value:number but later requires an unknown estimate. Record and approve how unknown/stale/incomplete responses represent unavailable numeric values; do not silently return 0, null, NaN or an omitted field under an unmodified contract.

### D01-T03. Write direct readings with area meaning

- [ ] A direct camera count produces area_people_count, direct_reading, the actual named area/scope and people unit. Preserve observation time, quality and source lineage; no direct-reading number is inferred from a doorway delta.

### D01-T04. Write crossings as exact deltas

- [ ] Represent entry_crossings and exit_crossings separately with stable immutable source identity, handed to D03’s one authoritative exact crossing writer.

### D01-T05. Calculate mall estimate only from approved coverage

- [ ] Require a configured complete, non-overlapping exterior boundary set and explicit opening baseline. Compute the approved entry/exit balance from those inputs only; unknown coverage or baseline yields unknown quality, not a plausible-looking default.

### D01-T06. Version outward responses additively

- [ ] Expose the new measurement response version; preserve legacy fields for audited existing readers, mark them legacy and prevent new consumers from adding dependencies on them.

### D01-T07. Connect date, quality and consumers

- [ ] Use D02’s authoritative timezone/day bounds and E07’s quality. Coordinate D04 screen/endpoint migration and D05 owner-report input so the same measurement retains its definition throughout.

### D01-T08. Prepare safe rollout proof

- [ ] Dual-write under the approved migration and compare controlled input, retained facts and public responses. Do not claim lost historical facts can be reconstructed.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| D01-V01 | Exact source arithmetic | Prior totals 1242/1014 plus in=3/out=1 on a complete configured exterior set with valid baseline gives 1245/1015 and mall_occupancy_estimate=230. Response separately identifies entry_crossings=3 and exit_crossings=1. |
| D01-V02 | Named area | Food Court direct reading 87 returns area_people_count=87, people unit, scope label Food Court and direct_reading method. |
| D01-V03 | Required contract fields | Reject a response missing metric, unit, calculation, scope or observedAt. Validate the remaining source-required version/timezone/quality/source fields through the agreed contract. |
| D01-V04 | Missing baseline/coverage | Unknown opening baseline or incomplete/unconfigured boundary set never falls back to all lines or zero. Use the owner-approved unavailable representation. |
| D01-V05 | No field conflation | The three quantities 3, 1 and 230 never share one ambiguous current-count field in the new response. |
| D01-V06 | Scope/compatibility | Wrong customer/camera reads are refused; existing approved legacy clients remain compatible while new consumers use only the new version. |


## 9. Decisions that must not be guessed

### DEC-15 — Metric dictionary, exterior boundaries and opening balance

**Source gap/tension:** The data handoff requires Product-signed meaning, a complete non-overlapping exterior set and explicit opening baseline, without defining a customer-specific policy.

**Decision required:** Approve metric dictionary and per-site boundary/baseline setup. Until valid, mall estimate is unknown; never choose all-footfall or arbitrary area sums.

**Source:** DATA P0-1,P0-4,Delivery Phase0,Leadership1

**Status:** Not decided by this package.

### DEC-17 — Unavailable numerical value in the provided type

**Source gap/tension:** MeasurementV2 declares value:number but later requires unknown/unavailable results; its quality states also differ from EDGE provisional/offline vocabulary.

**Decision required:** Approve the additive representation and mapping while preserving distinctions. Do not silently use0, omit value, add null or coerce every state to good. Preserve the original source type as supplied.

**Source:** DATA target contract/P0-1; EDGE R7,R10

**Status:** Not decided by this package.

### DEC-18 — Authoritative timezone and business-day start

**Source gap/tension:** Asia/Kolkata is an example; the source requires a tenant/site authority but does not select a default boundary or resolve conflicting site settings.

**Decision required:** Approve the IANA timezone/day-start authority, opening-baseline/time-range handling and second-zone acceptance fixture. Total, peak, trend and report must share the same range.

**Source:** DATA P0-2 and Delivery Phase0

**Status:** Not decided by this package.

### DEC-27 — API transition, retention/rollback window and removal date

**Source gap/tension:** Both sources preserve old clients until audit. DATA requires an explicit versioning window/removal date and retirement only after reconciliation/retention/rollback conditions.

**Decision required:** Inventory clients and approve additive contract rollout and retirement date. Old readers/writers are removed only after their specific gates, not when a lane’s tests happen to pass.

**Source:** EDGE R12; DATA Delivery and Leadership5

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- Product/Topology approval of boundary set and opening baseline
- D02: time policy
- D03: exact crossings
- D04: named consumers/read migration
- E07: coverage
- D05/D09: consistent reports and answers

**Parallel work:** D01 owns the shared measurement definition; D02/D03/D04 use it. Consumer UI/tests can work in parallel against frozen examples; one Analytics owner coordinates shared writer/query changes.

## 11. Deliverables and handback

- [ ] Signed metric dictionary and unavailable representation decision
- [ ] Additive MeasurementV2 implementation
- [ ] Direct-reading and exact-delta write mapping
- [ ] Boundary/baseline estimate calculation
- [ ] Compatibility and source example tests

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Keep legacy fields during transition and roll readers back only under E12’s audit/window rules. Preserve new exact facts and record any unavailable old semantics; rollback does not authorize reintroducing misleading customer numbers.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T19-R06]
Measurement | Add after versioned contract | Sends occupancy/queue/dwell etc. | Saves facts even when alert schedule inactive; derives rollups.

[DATA-L0017]
## The target measurement contract

[DATA-L0019]
Do not keep one generic “occupancy” number. Create an additive, versioned measurement envelope and return it from a new response version before retiring old fields.

[DATA-L0021]
```ts

[DATA-L0022]
type MeasurementV2 = {

[DATA-L0023]
  contractVersion: 2;

[DATA-L0024]
  metric:

[DATA-L0025]
    | 'mall_occupancy_estimate'

[DATA-L0026]
    | 'area_people_count'

[DATA-L0027]
    | 'entry_crossings'

[DATA-L0028]
    | 'exit_crossings'

[DATA-L0029]
    | 'dwell_duration'

[DATA-L0030]
    | 'queue_depth'

[DATA-L0031]
    | 'availability_percent';

[DATA-L0032]
  value: number;

[DATA-L0033]
  unit: 'people' | 'crossings' | 'seconds' | 'percent';

[DATA-L0034]
  calculation: 'direct_reading' | 'entry_exit_balance' | 'sum_of_non_overlapping_areas';

[DATA-L0035]
  scope: {

[DATA-L0036]
    kind: 'mall' | 'site' | 'floor' | 'named_area' | 'boundary';

[DATA-L0037]
    id: string;

[DATA-L0038]
    label: string;

[DATA-L0039]
  };

[DATA-L0040]
  observedAt: string;       // ISO timestamp

[DATA-L0041]
  businessDate?: string;    // e.g. 2026-09-04, in timezone below

[DATA-L0042]
  timezone: string;         // IANA value, e.g. Asia/Kolkata

[DATA-L0043]
  quality: {

[DATA-L0044]
    state: 'good' | 'stale' | 'incomplete' | 'unknown';

[DATA-L0045]
    inputCoverage?: number; // 0–100, only when it can be measured

[DATA-L0046]
    reason?: string;

[DATA-L0047]
  };

[DATA-L0048]
  source: {

[DATA-L0049]
    perimeterOrBoundaryIds: string[];

[DATA-L0050]
    methodVersion: string;

[DATA-L0051]
  };

[DATA-L0052]
};

[DATA-L0053]
```

[DATA-L0055]
This is intentionally explicit. A field with `unit: 'seconds'` can never be mistaken for a percentage, and a direct reading of “Food Court” cannot be presented as a whole-mall count.

[DATA-L0057]
---

[DATA-L0607]
1. Publish a metric dictionary signed off by Product, Analytics, Reports, and UI owners.

[DATA-L0608]
2. Decide the complete exterior boundary configuration and opening-baseline policy for every mall/site that wants a mall estimate.

[DATA-L0614]
1. Add `MeasurementV2`, immutable crossing events, direct-reading freshness, and daily rollup schemas.

[DATA-L0638]
- Metric contract tests prove unit, scope, calculation method, timezone, and quality state for every returned measurement.

[DATA-L0649]
1. Approve the canonical meaning of **mall occupancy estimate**: exterior entry/exit balance plus opening-baseline policy, with no misleading fallback.

[DATA-L0650]
2. Name the authoritative provider for direct area count, exact crossing ledger, rollups, report snapshots, and database ownership registry.
~~~~

</details>
