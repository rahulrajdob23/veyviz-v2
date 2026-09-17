# INT-02 — Validated LLM reports with approved memory only

**Release:** R6 | **Classification:** CORE / FIX

## Product problem and result
Fluent report can invent facts or amplify previous summaries instead of recalculating.

## Position in the product tree
```text
Operator-first programme
  -> R6: Business Meaning, daily/optional six-hour analysis, advisory findings and reports
     -> INT-02
        -> Frozen ownerfact bundle -> async model -> seal+claim checks -> deterministic fallback/approved narrative -> report/user response
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: INT-01.
Resource leases: intelligence, reports, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Implement source E09/D05/D09 obligations before expanding. Bundle facts/findings/baselines/comparisons/coverage/incidents/evidence/unresolvedfindings/approved summary/recommendationstate/customeractions/forbiddenclaims with current authorization. The model receives no database credentials/media bulk. Echoedseal only association; claims carry IDs/numeric values/units and bounded text, validate semantic allowedclauses/no causation. Unknown null cannot render0/perfectuptime. One bounded retry then deterministic report. Reports render from frozenbundle not raw scans. Approvedsummarymemory only; fresh totals recalculate; user edits tracked not overwrite sourcefacts. Per-tenant/job tokenbudgets/limits/no alert latency dependency.

## Data owners, storage and query/command consequences
Intelligence frozenbundles/jobs/summaryrevisions/claimpolicy; Reports runs/artifactrefs/deliveryjobs existing owner; immutable provenance and later redaction/purge.

## Existing UI, controls and image-to-code acceptance
Fact cards first, narrative pending/failed states, claim evidence deep links, approval history; report no-data readable.

## Required automated tests
Wrong fact seal, same-seal unsupported claim, missing coverage, model timeout, rejected summary not retrieved, cross-tenant bundle, partial narrative policy, report view accesschanged.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Generate report with the model disabled gives realfacts; a model-invented number refused; approved report links evidence; previoussummary cannot override this week's numbers.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
LLM flag off deterministic path active; retain audit/modelversions; failed jobs no customer delivery.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
