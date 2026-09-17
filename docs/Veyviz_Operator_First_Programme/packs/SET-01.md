# SET-01 — Reconcile branch, import source coverage and reserve lanes

**Release:** R1A | **Classification:** CORE / FIX

## Product problem and result
Previous programmes can restart closed P0, duplicate in-flight code or lose supplier obligations.

## Position in the product tree
```text
Operator-first programme
  -> R1A: ZIP: correct metric meaning, time boundaries, exact crossings and data ownership
     -> SET-01
        -> Latest owner order -> current source/deploy inventory -> source IDs -> leases -> scoped work
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: Owner order and verified repository baseline.
Resource leases: integration, contracts, qa. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Read current AGENTS and branch; record deployed SHA separately. Preserve all 21 source packs/169 jobs/149 tests. Run original preservation verifier. Compare existing code to each job, attach exact file/line/test; not just a status word. Register 28 decision dispositions and current contact/role/retention policies. Generate execution graph and phase gates. Pair API fixtures with each source event family. Do not implement product semantics before source contract questions are explicit.

## Data owners, storage and query/command consequences
Programme state and audit records in docs, no runtime DB. Tables named here are target names pending owner reconciliation.

## Existing UI, controls and image-to-code acceptance
No customer screen. Design owner may read existing screens and inventory available generation/image-to-code skills without editing product code.

## Required automated tests
Original preservation verifier; all job/test IDs mapped exactly once; graph cycle check; resource collision negative; no old coordinator started.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Operator reviews release order, source obligations and genuine supplier blockers, not asked to restate requirements.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Docs-only revert; no source/runtime mutation.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
