# SRH-02 — Typed text/voice search tools and complete story routing

**Release:** R4 | **Classification:** CORE / FIX

## Product problem and result
Natural requests span alerts/tracks/recordings/facts; one unrestricted model query would be unsafe and brittle.

## Position in the product tree
```text
Operator-first programme
  -> R4: Structured track search, voice/text tools and complete event story
     -> SRH-02
        -> User text/voice -> confirmed interpreted request -> allowlisted plan -> owner query -> authorized join by IDs -> results/story
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: SRH-01.
Resource leases: forensics, intelligence, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Tools search_tracks/search_events/search_recordings/get_event_story/get_metrics_and_findings; low-cardinality tools accept typed bounded and/or/not filters. Map fields to query compiler registered owner; no model table/SQL/tenant choices. Search provider model Needle2 after fixture benchmark; deterministic filter UI fallback. Time terms resolved against confirmed site zone, ambiguous multi-site/night range shown before search. Server security context applied to all owner calls and final result. SQL parameterization JSONB nested conditions; stable cursor order. Federate by permitted IDs within bounded candidate set, not every database scatter-gather. Optional language summary only after data retrieval and claim validation. Mic permission/transcription safe temporary storage, editable transcript.

## Data owners, storage and query/command consequences
Forensics request/compiledplan/audit/results review refs; Intelligence stored facts via internal ownerRPC, not foreign DB credentials. PWA no sensitive result offline cache.

## Existing UI, controls and image-to-code acceptance
ui/maps/search.json controls interpreted chips/time/sites edit/results partial coverage/evidence; related story original/review/actions. No free-form rule mutation via search.

## Required automated tests
100 numerical source questions exact; 0hits vs notIndexed, injection, denied camera hidden counts, unsupported filter, negation, voice error, late enrichment, ambiguous last night, provider timeout.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Search red backpack no camera; show exact site/time scope; correct image/recording; ask why alerted get base/rule/delivery/action chronology; viewer export denied.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Feature flag chat parser off still structured filters work; no data loss or alternative source truth.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
