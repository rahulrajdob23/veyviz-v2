# FIX-D07 — Store and validate the right units for alert thresholds everywhere

## Binding wrapper: current owner order
Release R1C. Source pack D07 remains completely preserved below. Its priority word P0 refers to its internal source severity, **not** the already-fixed ingest P0. Start with SET-01, fixed source contract/co-design and resource leases.

```text
Root -> ZIP repairs -> R1C -> FIX-D07
     -> original 7 implementation jobs / 7 tests
     -> integrated source proof -> staging -> manual original product journey
```

Resources: alerts, contracts. Service/path ownership from controls/RESOURCE_OWNERSHIP.json. Interrelated E/D packs must share one owner or serialize; no circular shared-API builds. Original dependencies remain cross-pack acceptance obligations; the release DAG resolves the sequence.

**Retain every original job, example and verification case.** Claim SOURCE_TESTED or STAGING_VERIFIED only on actual evidence. Current code first inspected at execution-time SHA. Original source baseline is source evidence, not every current defect reproduced. See DECISION_DISPOSITION for all open supplier/contract choices. Missing model/runtime truth is BLOCKED, not a guessed number.

Latest owner additions apply: existing UI reused; generate actual design images before any changed UI code; map every element; structured rule forms; site timezone confirmed; advisory-only EDA; platform-controlled grants; self-service payments held. No permanent stale V1 preservation, but no broken partial migration either.

## Unabridged original source execution pack

# Store and validate the right units for alert thresholds everywhere


## 1. What this work means

One shared threshold shape is used for people counts, queue lengths, dwell time in seconds, and percentages. The normal API validation caps every threshold at 100, but the stored database field is an untyped object and seed/direct writes can bypass that validation. The default dwell profile already needs 300 seconds, which proves 0–100 is not a universal rule.

**Intended scope of this pack:** Replace unitless thresholds with the source’s unit-tagged severity profile and one validation path. Do not import an unrelated three-band interpretation or new notification policy.

## 2. Concrete product example

For dwell time, `high: 300` means “five minutes.” For camera availability, `high: 75` means “75 percent.” For queue length, `high: 25` means “25 people.” A generic UI slider cannot know which unit it is editing. A normal API write of 300 can be rejected by the shared 0–100 rule; a direct seed can still store it.

## 3. What the customer sees

Settings can describe a five-minute dwell rule as if it were a percentage, reject a valid dwell value, or show the wrong units. Alert severity can be inconsistent after seeded/configured data bypasses gateway validation.

These are source-described current risks or required customer behavior, not a claim that this package changed the running application.

## 4. What is stored and what the fields mean

```json
{
  "key": "ai_rule_dwell_threshold",
  "thresholds": { "low": 0, "medium": 60, "high": 300 }
}
```

The three numbers have no stored `metric`, `unit`, comparison rule, or version. `thresholds` is persisted as a generic Object rather than a nested numeric schema.

Preserve the original field/record intent. Current shapes shown by the source are evidence of the starting point, not permission to reuse ambiguous structures as the target.

## 5. Exact source requirement and proof

The following is the complete original requirement section. For the Word source, paragraph/table-row text is preserved with source IDs; the unmodified original preserves formatting. For the Markdown source, the full original line range is included. These are source statements and proposed contracts, not newly verified code.

<details><summary>Read the complete original requirement</summary>

~~~~text
Source lines 412–473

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
~~~~

</details>

## 6. Source priority, responsibility and delivery boundary

**Pack reference:** D07. **Original requirement:** P1-7. Numbering follows the source organization, not execution order.

**Source priority:** P1 — source-defined enterprise/audit/migration safety risk.

**Responsible team:** Alerts and Topology/rule configuration owners; all seed/migration/internal-write paths must be enumerated.

**Status:** Execution instructions prepared. No implementation, runtime verification, deployment or vendor activation has been performed by preparing these packs.

**Before editing:** Inspect services/alerts/src/models/alert-type.model.ts generic Object thresholds, libs/shared/src/domain/enums.ts 0–100 validation, libs/shared/src/domain/alert-type.ts seeded crowd/queue/dwell/availability values. Enumerate gateway, domain, internal RPC, seed, migration and sanctioned direct-write paths.

## 7. Detailed implementation jobs

The jobs below are an author-derived operational breakdown of the source—not extra product requirements. The original requirements and assigned source clauses remain mandatory.

### D07-T01. Define the unit-tagged profile

- [ ] Use metric, unit, comparison, severity bands and contractVersion as the source proposes. Agree per-metric policy and valid ordering; preserve the source’s semantics rather than silently renaming fields.

### D07-T02. Validate in the owning domain

- [ ] Use the same validator in the service domain and gateway. All seed/migration/internal/direct-write tooling must call it; reject or eliminate bypasses. Raw database writes cannot be claimed safe merely because HTTP validation exists.

### D07-T03. Apply metric-specific bounds

- [ ] Percent is 0–100; counts are non-negative integers; durations are non-negative seconds. There is no universal100 cap. Reject wrong types/units, inverted bands and invalid values.

### D07-T04. Migrate known existing rows

- [ ] Map known current defaults to explicit units, including dwell high 300 seconds, queue high 25 people and availability high 75 percent. Preserve prior versions/audit and perform controlled data migration.

### D07-T05. Quarantine ambiguous custom rows

- [ ] Unknown custom thresholds go to operator review; do not guess units, coerce bad strings or enable an invalid row silently.

### D07-T06. Use one version end to end

- [ ] Evaluator, settings UI, API, seed jobs and audit refer to the same contract version. UI renders300 seconds as 5 minutes and meaningful unit-specific controls.

### D07-T07. Close sanctioned write paths

- [ ] After migration/audit, reject legacy direct writes. Coordinate supported legacy client window with E12 and delivery semantics with E08.

## 8. Verification cases and expected outcomes

Source acceptance wording remains in the original section and source annex. These executable cases operationalize it and make failure behavior testable; extra fixture details are labeled as test choices, not business defaults.

| Case | Test | Expected outcome |
| --- | --- | --- |
| D07-V01 | Dwell | 300 seconds is accepted and displayed as 5 minutes. |
| D07-V02 | Percent | Availability allows only 0–100 percent; invalid values fail. |
| D07-V03 | Direct/seed bypass | String, inverted bands, unknown unit and invalid value are rejected through domain validation even when submitted by seed/direct tooling. |
| D07-V04 | Count | Counts cannot contain negative or fractional people under the source’s integer bound. |
| D07-V05 | Custom ambiguity | Unknown custom row is quarantined for operator decision, not auto-assigned seconds or percent. |
| D07-V06 | End-to-end version | Evaluator, settings, API, seeds and audit show/use one agreed profile contract version. |
| D07-V07 | Migration compatibility | Known source defaults retain their intended business meaning after migration and old-write retirement happens only after audit. |


## 9. Decisions that must not be guessed

### DEC-10 — Severity metrics, comparison and custom-row migration

**Source gap/tension:** DATA provides unit bounds and an example versioned profile, but exact per-metric policies, migration mappings for custom rows and comparison/band semantics need agreement.

**Decision required:** Approve known-row maps and validator contract. Unknown custom rows are quarantined for operator review, never guessed.

**Source:** DATA P1-7

**Status:** Not decided by this package.

### DEC-27 — API transition, retention/rollback window and removal date

**Source gap/tension:** Both sources preserve old clients until audit. DATA requires an explicit versioning window/removal date and retirement only after reconciliation/retention/rollback conditions.

**Decision required:** Inventory clients and approve additive contract rollout and retirement date. Old readers/writers are removed only after their specific gates, not when a lane’s tests happen to pass.

**Source:** EDGE R12; DATA Delivery and Leadership5

**Status:** Not decided by this package.


## 10. Dependencies and safe parallel work

**Required for integrated completion or customer enablement, not an imposed work sequence:**

- Approved metric dictionary (D01) and profile definition
- E04/E08: rule/alert evaluation and delivery consumers
- E10: proper UI controls
- E12: row migration and client/write-path cutover

**Parallel work:** One shared-validator owner publishes the contract. Alerts/Topology/UI consumers can adapt in parallel with exclusive files; seed and schema migrations are coordinated, not competing edits.

## 11. Deliverables and handback

- [ ] Unit-tagged profile and common validator
- [ ] Complete write-path inventory
- [ ] Known-row migration and custom quarantine
- [ ] Unit-aware settings/evaluator/audit
- [ ] Gateway/domain/seed/internal/direct negative tests

Supply actual file paths/revision, source clauses addressed, migration effects, test command/environment/results, unrun cases, vendor dependencies and safe evidence. Document code completion separately from authorized runtime proof.

## 12. Compatibility, rollback and permission limits

Preserve versioned prior rows and migration outcome. Rollback must not permit invalid unitless writes or reinterpret durations as percentages; leave ambiguous rows disabled/pending approved review.

No deployment, cloud change, vendor activation, live notification, destructive data job or customer cutover is authorized by this pack. Follow the shared execution controls and owner approval.

## 13. Additional exact source clauses assigned to this pack

This annex carries the source’s cross-cutting input, screen, safety, failure, traceability, delivery and sign-off obligations into this pack; it is not a pointer that silently drops them.

<details><summary>Read the assigned source clauses</summary>

~~~~text
[DATA-L0631]
4. Migrate unitless threshold data; reject legacy direct writes once every known path uses the domain validator.
~~~~

</details>
