# CFG-01 — Feature/measurement/rule/profile contracts and Camera Role registry

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
Backend/frontend/provider disagree on meanings or generic fields accept seconds as people.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> CFG-01
        -> Operator-approved recipe -> allowed scopes and outputs -> form controls -> typed save -> provider configuration
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: R2.
Resource leases: contracts. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Lock discriminated rules and typed severity profile unions from contracts/core-contracts.json. Seed explicit Camera Roles registry with recommended scopes/features and check templates; customer custom roles reuse schema, do not auto-enable features. Keep platform key immutable and display labels translated. Registry defines provider/connector/Hub processing owner, method/unit/cadence/quality/retention and no-calibration behavior. Source metrics remain separate direct/count/estimate. All required fields real semantics not generic metadata. Optional confidence explicitly unavailable branch. Full identity and source event/ref typed.

## Data owners, storage and query/command consequences
JSON Schema/TypeScript definitions + fixtures generated once; add exports/internal command catalog in integration steward. Recipe version immutable; incompatible updates qualified.

## Existing UI, controls and image-to-code acceptance
Recipe drives Select/NumberInput/TimePicker, not a natural-language parser. Generated human readback only.

## Required automated tests
Invalid0–100 confidence,300sec valid duration, fixed wrong-way no confidence, unknown enums/units, capability mismatch, missing required observations, source schema versions.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Admin selects each template and sees only valid fields/units; changes never expose internal IDs.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Additive contract version then consumer migration; no global required-field break during rolling deployment.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
