# ADV-02 — Optional semantic and temporal provider search

**Release:** R7 | **Classification:** OPTIONAL / HELD

## Product problem and result
Structured tags cannot answer every future appearance or orderedactivity request.

## Position in the product tree
```text
Operator-first programme
  -> R7: Optional bounded graph/Re-ID/semantic/retail expansion; explicit activation only
     -> ADV-02
        -> Approved semantic intent -> tenant/time scope -> provider shared text/image or clipencoder -> candidates -> ownermetadata/evidence
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: ADV-01.
Resource leases: forensics, contracts. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Only after measured search quality gap and entitlement. Provider owns compute/index by default; common compatible image/text encoder versions; Needle2 planner not embedding generator. Staticappearance vs temporalclip distinct recipes. No mandatory pgvector; choose app-owned index only separate decision. Bound candidate queries, runtime cost+retention. Semantic falsematch warning; no image claim from text only; no automatic identity. Retail shelf interaction separate qualified recipe not dummy tag.

## Data owners, storage and query/command consequences
Forensics job/provenance/artifact IDs, provider vector ownership/tenantpurge receipts; no rawvideo every query.

## Existing UI, controls and image-to-code acceptance
Imagegeneration gate per new panel, semanticsearch mode explicit and fallback to structured; unavailable no fake results.

## Required automated tests
Incompatible embeddings, provider filter leak, cost exceeded, privacy hold/deletion, indexed period coverage, wrong temporal/static match.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Operator enables trial and compares known query results against structured baseline; records benefit/cost before offering.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Disable optionalprovider route, initial structured search unaffected.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
