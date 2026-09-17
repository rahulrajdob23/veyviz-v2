# FIX-D05 — Make reports use authoritative facts instead of empty internal copies

## Binding wrapper: current owner order
Release R1D. Source pack D05 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1D -> FIX-D05
     -> original 8 implementation jobs / 7 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: reports. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Make reports use authoritative facts instead of empty internal copies


## 1. What this work means

The Reports service registers its own copies of camera, alert, perimeter, footfall, recording, live-state, and occupancy collections in the Reports database. The current task record states that these copies are not populated. One specific collection, `occupancy_events`, has no writer anywhere in the current repository. Reports therefore can generate a formally valid document containing false zeroes. It can also return 100% uptime when there are no camera-status rows at all.

**Intended scope of this pack:** Reports owns report definitions, runs, rendered output, delivery and audit—not a second unmaintained copy of other services’ operational data.

## 2. Concrete product example

If a report window has no report-local camera status rows, the current code uses 100 as `systemUptimePct`. That does not mean every camera was healthy; it means no rows were available to measure. If `occupancy_events` is empty, occupancy charts have no factual source.

**Source-based numerical check:** zero eligible camera-status rows must not produce 100% uptime.

## 3. What the customer sees

An enterprise report can say “0 entries, 0 alerts, 100% uptime,” which looks like a clean operating day rather than “data unavailable.” This is particularly dangerous because reports are retained, exported, and used for business decisions.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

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

Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
Source lines 302–354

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
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** D05. **Original requirement:** P0-5. Numbering follows the source organization, not execution order.

**Source priority:** P0 — source-defined risk of false retained business reports.

**Responsible team:** Reports owner, with Analytics, Alerts, Recordings and Topology providing read contracts.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Recheck services/reports/src/modules/shared-domain-imports.ts and reports.service.ts source reads; locate both empty-row systemUptimePct:100 paths named by the handoff. Find the orphan occupancy_events model and search for current producers. Record source/task-record findings separately from any explicitly authorized live query; do not repeat “empty live data” as verified without evidence.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### D05-T01. Inventory every report fact

- [ ] List camera, alert, perimeter, footfall, recording, live-state and occupancy inputs, their true owners, existing report-local copies and actual producer evidence.

### D05-T02. Define versioned owner snapshots

- [ ] Require customer-authorized source snapshots with metric-specific meanings, coverage, freshness, timestamps and contract versions. Reports requests the owner-approved facts; no direct copied-store mirror or arbitrary writer query.

### D05-T03. Replace false empty defaults

- [ ] No eligible input renders Not available — reason, not 0 entries/alerts or 100% uptime. Preserve a factual zero only when the owner explicitly provides a valid measured zero under the approved quality contract.

### D05-T04. Replace both report-source paths

- [ ] Update all identified report/analytics-summary paths, not just one template. Use direct area count and exact crossings distinctly, including consistent reporting time.

### D05-T05. Remove/quarantine the orphan responsibly

- [ ] After the owner-read contract works and retention is decided, remove or quarantine occupancy_events and foreign models. Do not add a new writer solely to perpetuate the wrong duplicated authority.

### D05-T06. Retain report-owned artifacts

- [ ] Own definitions, runs, fixed inputs/versions, rendered outputs, delivery and audit. Coordinate E09’s frozen writer package so one report has one agreed snapshot owner.

### D05-T07. Add dataQuality section

- [ ] List each source, coverage, freshness, missing metrics and contract version. Allow a later audit to reproduce the input selection and timestamps.

### D05-T08. Migrate readers with proof

- [ ] Compare controlled owner facts to rendered report/export, keep compatible consumers and approved rollback until source replacement is proved. Do not declare every retained prior report correct after a code fix.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| D05-V01 | No eligible data | No-input tenant/report window says Not available, never false 0 and never100%. Exercise both source-named empty branches. |
| D05-V02 | Owner facts | Analytics-provided Food Court 87 and exact entries 1245/exits 1015 render with distinct labels/methods, not one occupancy field. |
| D05-V03 | Wrong tenant | Reports cannot obtain another tenant’s snapshot. |
| D05-V04 | Reproducible inputs | Run records show source contract versions, input times/window and fixed facts used for rendering. |
| D05-V05 | Partial source | An unavailable owner produces the approved missing-source reason/coverage, not fallback to an empty local mirror. |
| D05-V06 | Orphan retirement | No runtime report depends on the orphan model after approved retirement; no new artificial producer is introduced merely to fill it. |
| D05-V07 | Writer independence | A factual report with missing inputs uses quality states even when optional writing is off or hidden by E09. |


## 9. Decisions that must not be guessed

### DEC-16 — Canonical ownership, Legal provider and actual service interfaces

**Source gap/tension:** DATA names Legal provider conflict and missing IAM/Integration Hub rows; the final provider decision and full runtime inventory must be measured/approved.

**Decision required:** Choose canonical registry/provider decision and actual snapshot/acceptance owners. Do not migrate Legal data or update secrets merely to make a checker pass.

**Source:** DATA P1-6,Leadership2; EDGE final instruction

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

### DEC-20 — Partial-data report example versus narrative-suppression rule

**Source gap/tension:** EDGE R9 freezes a 7-of-8-camera example and describes a writer result, but its engineering requirement says missing data suppresses writer text; §8 uses quality.isUnsafeToDescribe.

**Decision required:** Product must decide whether any incomplete report may contain narrative and what quality policy permits it. Until resolved do not enable partial-data narrative or silently choose the permissive reading. Preserve report facts/coverage.

**Source:** EDGE R9 and §8 report-writing pseudocode

**Status:** Not decided by this package.

### DEC-21 — Report fact seal format and frozen-input contract

**Source gap/tension:** The handoff requires an echoed exact seal but does not specify canonicalization, provider response schema, scope of the sealed content or late responses.

**Decision required:** Approve canonical safe fact package, seal/version, output schema and immutable run association. Missing/mismatched seal hides writer text.

**Source:** EDGE R9,§6,§8

**Status:** Not decided by this package.

### DEC-27 — API transition, retention/rollback window and removal date

**Source gap/tension:** Both sources preserve old clients until audit. DATA requires an explicit versioning window/removal date and retirement only after reconciliation/retention/rollback conditions.

**Decision required:** Inventory clients and approve additive contract rollout and retirement date. Old readers/writers are removed only after their specific gates, not when a lane’s tests happen to pass.

**Source:** EDGE R12; DATA Delivery and Leadership5

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- D01–D04: correct metrics/time/history/query meaning
- E07: coverage/health facts
- E01/E03/E05: event/review/evidence owners
- E09: frozen writing package
- D06: actual ownership inventory
- E12: safe retirement

**Parallel work:** D05 owns report fact sourcing; E09 owns writer exchange over that agreed result. Report renderer/UI tests can be parallel; one owner modifies shared reports.service.ts and model-registration paths.

## 11. Deliverables and handback

- [ ] Every report-input/producer/owner map
- [ ] Versioned authorized snapshot reads
- [ ] Both false-zero/100% fixes
- [ ] dataQuality section and reproducible run record
- [ ] Orphan/foreign-model retirement plan and tests

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Rollback can disable affected metrics/writer and retain clear unavailable reasons. Do not restore unpopulated mirrors as truth. Preserve report-run/input evidence and obey audited retention before deleting orphan data.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[EDGE-T01-R04]
P0 | Report fact snapshot and source check | Writing AI must receive checked Veyviz facts, not query cameras or write unsupported claims.

[EDGE-T03-R03]
Does Veyviz already send trusted report facts to writing AI? | Partly. Current report code can send calculated values to an optional writing provider. It does not yet create the contract-required fixed fact package and source check. Current report sources also have a known empty-data problem.

[EDGE-T04-R05]
Reports and writing AI | Optional writing provider exists and report text is inserted into generated report. | Default off. No source-fact seal or check. Report source collections have no writers, so values can be false zero.

[EDGE-T21-R08]
Reports | Add source check and coverage summary. Hide writer text when source fact check fails. | Daily summary unavailable because source data changed.

[EDGE-T26-R09]
One camera missing | Analytics/report says incomplete, never zero.

[DATA-L0607]
1. Publish a metric dictionary signed off by Product, Analytics, Reports, and UI owners.

[DATA-L0610]
4. Disable or label any UI/report number whose scope/method cannot be stated truthfully.

[DATA-L0623]
3. Switch web, mobile, reporting, and exports to the versioned typed contract.

[DATA-L0624]
4. Make Reports use owner-provided snapshots and render unavailable data honestly.

[DATA-L0630]
3. Remove/quarantine report-local foreign models, including the orphan occupancy model, after an auditable retention decision.

[DATA-L0640]
- Day-boundary tests prove live counts do not become zero merely because the reporting day changes.

[DATA-L0641]
- Report test proves missing inputs render unavailable, never false zero/100%.

[DATA-L0643]
- Tenant-negative tests prove no fact, report snapshot, or retrieval answer crosses authorization boundaries.

[DATA-L0650]
2. Name the authoritative provider for direct area count, exact crossing ledger, rollups, report snapshots, and database ownership registry.

[DATA-L0651]
3. Choose retention periods for raw crossing events, direct reading samples, daily rollups, report input snapshots, and evidence/audit records.
~~~~

</details>
