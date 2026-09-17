# BEN-01 — Conditional bounded storage evaluation

**Release:** R7 | **Classification:** OPTIONAL / HELD

## Product problem and result
Only measured inability of existing stores justifies operating another engine.

## Position in the product tree
```text
Operator-first programme
  -> R7: Optional bounded graph/Re-ID/semantic/retail expansion; explicit activation only
     -> BEN-01
        -> Approved observed problem -> fixed dataset/SLO/cost cap -> temporary sequential tests -> report -> explicitdecision
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: INT-02.
Resource leases: qa, deploy. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Status HELD_NO_TRIGGER by default. No createBigQuery/ClickHouse now. Require measured ingest/query/retention failure and owner budget. Same approved dataset/querybattery, one temporary engine at a time cleanup verified; three-year TCO computed not actualrun. Tenant deletion/exact counts/late updates/recovery first. Keep current if it passes; recommend an engine only with measured total benefit. No runtime route coupling/camera AI load changes.

## Data owners, storage and query/command consequences
Benchmark artifacts/cost limits only; no new runtime DB without separateapproval.

## Existing UI, controls and image-to-code acceptance
Operator report, no customerUI.

## Required automated tests
Dataexactness, resourcecurve, querytiming, deletion, cleanupallresources, costrecord; never label estimates measurements.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Operator reviews short results and measured need before any newstoreplan.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Delete approved temporaryresources throughownerIaC; main product never switched.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
