# SRH-01 — Late person/vehicle track enrichment and evidence index

**Release:** R4 | **Classification:** CORE / FIX

## Product problem and result
Base alert must arrive quickly; slower descriptions need safe searchable attachment without rewriting original evidence.

## Position in the product tree
```text
Operator-first programme
  -> R4: Structured track search, voice/text tools and complete event story
     -> SRH-01
        -> Fast base alert -> separate completed/updated track summary -> owner index -> optional full baseRefs -> search/evidence
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: R3.
Resource leases: forensics, contracts. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Extend existing Forensics PostgreSQL. Tenant+publisher+generation+trackSegmentId+revision unique; start/end provider method and per-attribute status/confidence/source retained. Parent baseRefs optional and validated by Alerts owner; track may exist without alert. Never join by camera/time alone. Nested accessories or child table keeps type/color correlation. Person wording not verified identity; sensitive optional demographics disabled unless approved capability. Incremental results with indexing watermark, earlier search may incomplete not no matches. Top1 snapshot default enabled forensics; provider tier capabilities/retention receipt. New revision does not mutate original source event.

## Data owners, storage and query/command consequences
Forensics track segments, typed attribute JSONB/child table, enrichment revisions, authorized evidence refs, ingestion receipts, search index watermark. Exact vehicle plate canonical owner link, not duplicate LPR visit authority.

## Existing UI, controls and image-to-code acceptance
Alert description pending/available, same alert timeline; track search matching explanations no raw match scores; link to original event and recording.

## Required automated tests
Description before base, after base, duplicate revision, conflicting revision, black handbag+red backpack not match black backpack, no picture/expired evidence, private face data leak, sequence recovery.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Observe alert immediately; later simulated track description updates detail; search returns candidate and correct recording; initial alert remains unchanged.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Disable enrichment ingest version; preserve indexed revisions and base path; safe queries hide expired/unauthorized data.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
