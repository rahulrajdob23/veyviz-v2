# FIX-E07 — Keep valid observations and show complete, incomplete and stale information honestly

## Binding wrapper: current owner order
Release R1C. Source pack E07 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1C -> FIX-E07
     -> original 8 implementation jobs / 7 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: analytics. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Keep valid observations and show complete, incomplete and stale information honestly


## 1. What this work means

Veyviz must keep valid observations even when an alert rule is inactive. Rules decide whether customer gets alert; they do not erase what camera reported. Veyviz must show missing data honestly.

**Intended scope of this pack:** Build versioned measurement, health and hourly-fact intake; retain raw accepted facts, current state and rollups. Do not substitute the ZIP’s storage choices for this handoff’s requirements.

## 2. Concrete product example

Camera reports occupancy 6 at 10:00 while queue alert schedule is off. Veyviz stores occupancy 6. It does not send queue alert. At 10:15 Camera 8 stops reporting. Daily report says 7 of 8 cameras reported, not zero occupancy for Camera 8.

## 3. What the customer sees

Analytics shows coverage, incomplete, provisional, stale, offline, no active rule, empty but complete, and permission denied as separate messages. Operations shows AI health and delivery backlog.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

| Item | Meaning |
| --- | --- |
| measurement event | One reported count, queue depth, dwell, activity, or safety value |
| coverage | Expected cameras and reporting cameras |
| complete through time | Latest point at which data is complete |
| quality state | Complete, incomplete, provisional, stale, or offline |
| health sample | AI box resource and readiness information |
| operational incident | Backlog, heat, storage, restart, or configuration failure |


Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
[EDGE-P0132]
R7 Measurements analytics and health truth

[EDGE-P0133]
What this means

[EDGE-P0134]
Veyviz must keep valid observations even when an alert rule is inactive. Rules decide whether customer gets alert; they do not erase what camera reported. Veyviz must show missing data honestly.

[EDGE-P0135]
Example

[EDGE-P0136]
Camera reports occupancy 6 at 10:00 while queue alert schedule is off. Veyviz stores occupancy 6. It does not send queue alert. At 10:15 Camera 8 stops reporting. Daily report says 7 of 8 cameras reported, not zero occupancy for Camera 8.

[EDGE-P0137]
What customer sees

[EDGE-P0138]
Analytics shows coverage, incomplete, provisional, stale, offline, no active rule, empty but complete, and permission denied as separate messages. Operations shows AI health and delivery backlog.

[EDGE-P0139]
What Veyviz keeps

[EDGE-T11-R01]
Item | Meaning

[EDGE-T11-R02]
measurement event | One reported count, queue depth, dwell, activity, or safety value

[EDGE-T11-R03]
coverage | Expected cameras and reporting cameras

[EDGE-T11-R04]
complete through time | Latest point at which data is complete

[EDGE-T11-R05]
quality state | Complete, incomplete, provisional, stale, or offline

[EDGE-T11-R06]
health sample | AI box resource and readiness information

[EDGE-T11-R07]
operational incident | Backlog, heat, storage, restart, or configuration failure

[EDGE-P0141]
Engineering requirement

[EDGE-P0142]
Build validated measurement, health-sample, and hourly-fact intake only through versioned contracts. Store raw accepted facts plus current state and rollups. Do not convert missing values to zero. Veyviz decides stale/offline from missed reports; AI box cannot declare itself offline.

[EDGE-P0143]
Current proof

[EDGE-P0144]
Current Veyviz has narrow perimeter analytics and heartbeat data. Known issue: gateway schedule validation can discard a measurement before analytics stores it. Full quality/read model is absent.
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** E07. **Original requirement:** R7. Numbering follows the source organization, not execution order.

**Source priority:** P1 — health history and analytics quality; the source also identifies a current schedule-discard defect without a separate per-defect priority.

**Responsible team:** Analytics engineering; Topology supplies expected scope/configuration; Operations and vendor supply health evidence.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Trace validation → analytics write → rule evaluation and find where inactive schedules discard observations. Inventory current perimeter analytics, heartbeat producers, expected camera registry, health/result read paths and any existing hourly facts. Recheck the source claims against the selected revision.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### E07-T01. Contract before enabling new inputs

- [ ] Define/validate measurement, cleaned health-sample and hourly-fact contracts with version, approved source, scope and source-event association. Distinguish facts from vendor narrative; broader inputs stay disabled until contracts and producer proof exist.

### E07-T02. Store before applying alert schedules

- [ ] Persist an accepted measurement independently of alert schedule. Use the schedule to decide whether a rule creates an alert, not whether the reported observation exists in history.

### E07-T03. Preserve facts and derived views

- [ ] Save raw accepted facts plus current state and rollups under the metric-specific contracts from D01–D04. Exact crossing additions must not become sampled history. Do not equate a history-retention choice with permission to lose accepted quantities.

### E07-T04. Compute coverage and complete-through time

- [ ] Use the approved expected camera/signal set, actual reporting sources, observation times and allowed lateness to produce coverage, latest complete-through point and provisional/incomplete/freshness states. No hard-coded denominator or deadline is supplied.

### E07-T05. Derive stale/offline in Veyviz

- [ ] Missed reports determine stale/offline at the product side. An unreachable AI box is not expected to announce its own current disconnection. Use approved clocks/cadence thresholds.

### E07-T06. Record AI estate health

- [ ] Retain cleaned resource/readiness samples and operational incidents for backlog, heat, storage, restart and configuration failure. Add Operations visibility and correlation references without exposing credentials or raw vendor logs.

### E07-T07. Keep zero distinct from unknown

- [ ] Expose complete-empty, no active rule, incomplete, provisional, stale, offline and denied separately. Coordinate actual numeric-unavailable representation with D01 rather than using value zero.

### E07-T08. Supply reports and screen owners

- [ ] Return approved health/measurement facts with coverage/limitations to E09/D05 and prepared customer reads to E10. Verified hourly facts are not an independently authoritative customer narrative.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| E07-V01 | Inactive alert schedule | Store occupancy 6 at 10:00 while the queue schedule is off; do not send the queue alert. |
| E07-V02 | Missing camera | Camera 8 stops at 10:15 in an eight-camera installation. Show 7 of 8 reporting and incomplete data, not zero activity for Camera 8. |
| E07-V03 | Complete-through | Delay one required source under the approved lateness policy. The complete-through marker does not jump past missing facts; provisional state is explicit. |
| E07-V04 | Zero versus gap | A genuine authorized zero with complete coverage is distinguishable from absent, stale, unsupported and denied information. |
| E07-V05 | Health operations | Backlog, heat, storage, restart and configuration failure produce safe retained operational incidents and customer/operator views as approved. |
| E07-V06 | Version/owner | Malformed or wrong-customer input is refused. Uncontracted hourly facts/narrative cannot silently enter authoritative reports. |
| E07-V07 | Clock/cadence | Controlled missed-report tests produce the approved stale/offline transitions even though the device sends no offline message. |


## 9. Decisions that must not be guessed

### DEC-14 — Health cadence, freshness, complete-through and controlled restart

**Source gap/tension:** The source requires these states/markers but gives no universal cadence, lateness threshold or proof of target-map live reload.

**Decision required:** Agree expected source set, reporting cadence, late-data rule, complete-through calculation and stale/offline limits. Target-map change remains a controlled restart until separate live-reload proof is accepted.

**Source:** EDGE R6–R7

**Status:** Not decided by this package.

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

### DEC-19 — Capacity, retention-backed replay and operating limits

**Source gap/tension:** Cameras2000, flush 500 ms and history 30 days describe examples/current behavior, not a chosen future service target.

**Decision required:** Agree cameras/events/second/tenants, p95 delay/freshness, fair-share bounds, batching/back-pressure limits and retention sufficient for accepted replay. Record measured results against targets.

**Source:** DATA P1-8 and Leadership3–4

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- D01–D04: measurement meaning, date, exact crossings and consumer contract
- D08: durable ingestion under restart/load
- E02/E06: identity/applied setup
- E10/E11: prepared screens and access
- E09/D05: report owner-read interface

**Parallel work:** Contract and health-view design can run in parallel with report/UI work. D01–D04/D08 share the Analytics writer and must be subtasked under one owner, not concurrent uncoordinated rewrites.

## 11. Deliverables and handback

- [ ] Versioned measurement/health/hourly-fact inputs
- [ ] Schedule-independent acceptance
- [ ] Coverage/complete-through quality logic
- [ ] AI resource/operational health history
- [ ] Owner-provided report/screen facts

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Introduce additive records, compare outcomes and migrate reads under E12. Do not restore a removed schedule-discard behavior as a silent read rollback; preserve accepted facts and document actual safe rollback limits.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T01-R06]
P1 | Applied setup, health history, analytics quality, evidence lifecycle | Customer needs to know whether AI is configured, working, complete, and safe to trust.

[EDGE-T04-R06]
Configuration | Drawing and AI rule setup exists. Some newer revision routes exist. | Customer flow does not show desired versus actually applied setup. Current schedule validation can discard measurements.

[EDGE-T04-R07]
Health and analytics | Heartbeats and narrow perimeter analytics exist. | No complete AI estate view, health history, completeness watermarks, or broad event record.

[EDGE-T19-R06]
Measurement | Add after versioned contract | Sends occupancy/queue/dwell etc. | Saves facts even when alert schedule inactive; derives rollups.

[EDGE-T19-R07]
Health sample | Add after versioned contract | Sends cleaned resource/readiness state. | Builds health history and stale/offline state.

[EDGE-T19-R09]
Hourly fact package | Add only after contract | Sends verified hourly facts; no customer narrative authority. | Validates and stores facts before report use.

[EDGE-T21-R06]
Cameras and Sites | Add estate health rollup and per-camera readiness. | 7 of 8 cameras reporting. Camera 8 stale for 18 minutes.

[EDGE-T21-R07]
Analytics | Show coverage and limitation before totals. Distinguish empty complete from missing data. | Occupancy unavailable. One expected camera did not report.

[EDGE-T21-R09]
Operations | Show delivery backlog, quarantined messages, storage/heat/restart, and configuration drift. | Critical: Camera 4 alert delivery queue is full.

[EDGE-T24-R02]
Action summary | Build source event, review, health, evidence, read models, migration | R1 to R12

[EDGE-T24-R12]
4.7 Health reports logs | Clean bounded edge samples and hourly facts | R7 vendor proof

[EDGE-T24-R16]
5 Product permanent record | Veyviz long-term truth | R1 to R11

[EDGE-T24-R20]
5.4 Analytics current state | Fact history, current state, freshness | R7

[EDGE-T24-R23]
5.7 Health | Veyviz detects stale/offline and operational incident | R7

[EDGE-T24-R24]
5.8 Partitioning indexes | Typed searchable fields and bounded extensions | Engineering design

[EDGE-T24-R27]
6.3 Required endpoints | Add review, health, setup receipt, measurement/fact lanes | R3 R6 R7 R9

[EDGE-T24-R31]
7.5 Quality | Coverage completeness lineage limitation not false zero | R7 R9 R10

[EDGE-T24-R33]
8 Screens | Estate camera alert incident analytics reports operations | R3 R4 R6 R7 R9 R10

[EDGE-T24-R39]
11 Failure contract | Retry conflict missing proof review failure setup failure outbox failure | R1 R3 R5 R6 R7 R12

[EDGE-T25-R05]
Analytics engineering | R7 R9. Measurements, coverage, health facts, report fact package.

[EDGE-T25-R07]
Web/mobile engineering | R3 R4 R6 R7 R9 R10. Screens and safe states.

[EDGE-T25-R09]
AI vendor | Outbox/retry/masking/delete/restart proof, event/review fixtures, source ownership, health and setup receipts.

[EDGE-T25-R11]
Operations | Quarantine, backlog, health, certificate rotation, orphan cleanup, rollback runbooks.

[EDGE-T26-R09]
One camera missing | Analytics/report says incomplete, never zero.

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
~~~~

</details>
