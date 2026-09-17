# FIX-D04 — Make every analytics screen use the correct metric, method and location

## Binding wrapper: current owner order
Release R1C. Source pack D04 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1C -> FIX-D04
     -> original 7 implementation jobs / 7 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: analytics, web. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Make every analytics screen use the correct metric, method and location


## 1. What this work means

There are two summary endpoints. One calls current occupancy the sum of direct readings from every perimeter. The other calls `trueOccupancy` the entry-minus-exit balance from configured mall entrances. They are both reasonable metrics in different contexts, but they are not interchangeable. One endpoint also falls back to summing every footfall line when no mall entrance is configured, which can count the same visitor multiple times.

**Intended scope of this pack:** Publish metric-specific/versioned responses; remove all-footfall fallback; restrict whole-site sums to approved coverage; migrate every reader before removing old fields.

## 2. Concrete product example

A shopper crosses a mall door, a corridor line, and a store door. If the mall-entry flag is missing, the fallback can treat the same one person as three visitors. Separately, direct cameras for an atrium and an overlapping corridor can each see 20 people; summing them as a mall count says 40 even when the same people are in both areas.

## 3. What the customer sees

Different screens, widgets, reports, or API clients can show different “occupancy” and “visitors” numbers for the same moment. The current Analytics page’s main card is already a mall balance, while its trend averages direct area readings. The UI labels need to state this instead of making the values appear to be one series.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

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

Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
Source lines 235–300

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
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** D04. **Original requirement:** P0-4. Numbering follows the source organization, not execution order.

**Source priority:** P0 — source-defined risk of contradictory or inflated numbers.

**Responsible team:** Analytics contract owner, API Gateway, web/mobile analytics consumers and Reports.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Trace /api/analytics/kpis, /api/analytics/global-kpis, direct-area trend aggregation and their actual consumers. Inventory dashboard widgets, analytics screens, mobile, reports, exports and external clients using similarly named occupancy/visitor fields. Locate overlap/boundary configuration and distinguish no configuration from valid zero.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### D04-T01. Expose explicit measurements

- [ ] Use D01’s typed response or approved metric-specific endpoints, never a bare ambiguous occupancy field. Carry scope, method, unit, quality and update time consistently.

### D04-T02. Remove internal-crossing fallback

- [ ] An unconfigured mall returns unknown plus a setup action. Do not sum corridor and store crossings because mall entrance flags/results are absent or zero.

### D04-T03. Control direct-area aggregation

- [ ] Only an explicitly configured non-overlapping coverage set may support a whole-site sum. Otherwise present each named area separately, including overlapping views.

### D04-T04. Separate trend meanings

- [ ] A direct-area reading trend is not the same series as an entry-minus-exit mall balance. Name and query the correct series rather than placing different methods under one label.

### D04-T05. Apply source UI copy

- [ ] Use Mall occupancy (estimate) with main-door entries minus exits, coverage and update; People inside now with the named area; Footfall as crossings, never occupancy. Do not promote crossings to unique-person counts.

### D04-T06. Migrate all consumers additively

- [ ] Identify actual web/mobile/report/external uses, support a versioned transition, prevent new use of legacy fields and retain old properties until consumer audit/rollback gates pass.

### D04-T07. Test coverage and permissions

- [ ] Combine valid-zero, absent boundaries, overlap and unauthorized-scope cases. Do not make missing configuration look like an empty site.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| D04-V01 | Unconfigured mall | No complete exterior set returns unknown with setup guidance, never the sum of corridor/shop crossings. |
| D04-V02 | Correct balance | Complete configured set, valid baseline, entries 1245/exits 1015 returns estimate 230 with method, unit, scope, quality and time. |
| D04-V03 | Overlap | Two cameras each see 20 in overlapping atrium/corridor. Show two named readings; do not claim 40 whole-mall occupants without approved non-overlapping coverage. |
| D04-V04 | Metric distinction | Food Court 87 remains a direct named-area count; footfall is crossings. Card/trend/report labels identify different methods. |
| D04-V05 | Every client | Audited web/mobile/report/export/external consumers render required metadata or explicitly remain on supported legacy version during migration. |
| D04-V06 | Valid zero | A valid complete zero is not mistaken for missing configuration and must not trigger an all-footfall fallback. |
| D04-V07 | Authorization | Each new endpoint/read respects authorized customer/cameras. |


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

### DEC-24 — Stable pagination and safe error contracts

**Source gap/tension:** EDGE traceability references stable feeds, safe errors and request references but the underlying detailed appendix/page contract is not included.

**Decision required:** Define versions, cursor/order, safe error fields and request correlation using the actual application conventions. No arbitrary limit/page-size is asserted as source requirement.

**Source:** EDGE §11 rows5.8 and7.6

**Status:** Not decided by this package.

### DEC-27 — API transition, retention/rollback window and removal date

**Source gap/tension:** Both sources preserve old clients until audit. DATA requires an explicit versioning window/removal date and retirement only after reconciliation/retention/rollback conditions.

**Decision required:** Inventory clients and approve additive contract rollout and retirement date. Old readers/writers are removed only after their specific gates, not when a lane’s tests happen to pass.

**Source:** EDGE R12; DATA Delivery and Leadership5

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- D01: shared metric contract and boundary/baseline policy
- D02: consistent date range
- D03: exact events
- E07: quality
- D05/E10: report and UI consumers
- E12: complete consumer audit

**Parallel work:** UI and owner-query teams can work on frozen metric fixtures in parallel. Same analytics endpoint/query files need a single writer shared with D01/D02/D05.

## 11. Deliverables and handback

- [ ] Versioned endpoint/response mapping
- [ ] Fallback removal and approved area-sum logic
- [ ] Metric-specific trends/labels
- [ ] All-client migration inventory
- [ ] Overlap/missing/zero/authorization tests

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Additive versioning preserves current clients through audit. Do not roll back by relabelling wrong totals as correct; hide/mark unavailable any interpretation that cannot be justified.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T21-R07]
Analytics | Show coverage and limitation before totals. Distinguish empty complete from missing data. | Occupancy unavailable. One expected camera did not report.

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

[DATA-L0623]
3. Switch web, mobile, reporting, and exports to the versioned typed contract.

[DATA-L0629]
2. Remove the all-footfall fallback and legacy generic occupancy fields from new clients.

[DATA-L0632]
5. Delete legacy readers only after a retention period, reconciliation sign-off, and rollback window.

[DATA-L0649]
1. Approve the canonical meaning of **mall occupancy estimate**: exterior entry/exit balance plus opening-baseline policy, with no misleading fallback.

[DATA-L0653]
5. Approve the API-versioning window and the legacy-field removal date.
~~~~

</details>
