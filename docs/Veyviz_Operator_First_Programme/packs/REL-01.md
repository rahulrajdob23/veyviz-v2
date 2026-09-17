# REL-01 — Single-owner staging release and rollback procedure

**Release:** R1A | **Classification:** CORE / FIX

## Product problem and result
Parallel teams must not deploy different commits/config over each other.

## Position in the product tree
```text
Operator-first programme
  -> R1A: ZIP: correct metric meaning, time boundaries, exact crossings and data ownership
     -> REL-01
        -> Acceptedphase -> frozenmergeSHA -> affectedimages/plan -> canonicalstaging deploy -> automation -> manual -> verdict
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: SET-01.
Resource leases: deploy. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Read current staging wrapper; discover actual flags, no fabricated commands. Acquire deployment lease; only frozen pushed SHA; exact image digests, schema/index applied order, provider contract version flags and prior revision. Review plan for unrelated resources; no P0/DNS/quota changes. Build only affected first-party images via approved Cloud Build. Run required wider auth/API tests and actual AI producer canary. Force proven notification dry-run/testrecipients. Manual browser flows per phase before promotion. Native binary separate build/test not delivered by Helm.

## Data owners, storage and query/command consequences
Release record deployids/sourceSHA/image/schema/providerflags/testdata/rollback; no secret bodies or logged credentials.

## Existing UI, controls and image-to-code acceptance
Actual browser manual record and screenshots not mock proof; PWA cache migration no sensitivecache.

## Required automated tests
Configuration render/drift, readiness, actual protected route, before/after smoke, wrong tenant, failure backout. Model test cannot replace integration.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Named tester completes phase script; timestamp+site+persona+observed results; operator sees progress remains.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Recorded previous digests/Helm revision; data forward-compatible migrations; stop new writes before rollbacks risking contract mismatch.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
