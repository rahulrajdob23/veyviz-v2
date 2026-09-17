# ADV-01 — Approved camera graph and bounded possible journeys

**Release:** R7 | **Classification:** OPTIONAL / HELD

## Product problem and result
Investigators may later need likely next appearance without all-camera all-pairs compute.

## Position in the product tree
```text
Operator-first programme
  -> R7: Optional bounded graph/Re-ID/semantic/retail expansion; explicit activation only
     -> ADV-01
        -> Admin approved connection graph -> selected track -> reachable cameras/time windows -> bounded AI ReID -> possiblejourney cards
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: SRH-02, FEAT-01.
Resource leases: topology, forensics, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Node initially camera view or explicit scope/portal; edge from/to direction travelmode mintypicalmaxseconds source/approval. User connects two actual cameras/scopes, enters known travel window, confirms; no guessed distance/geolocation. No graph required initial search. Query hoplimit/candidate/time/cost budget; emptygraph says unavailable, never searches everycameraautomatically. AIservice owns embeddings/reID compute. No permanent identity/face matching assumption. Learnededges only approved confirmedjourneys.

## Data owners, storage and query/command consequences
Topology approvednodes/edges versions; Forensics queryjob/candidate refs+results; boundedprovider request under existing purposemodel.

## Existing UI, controls and image-to-code acceptance
Later Webfirst graph editor + PossibleJourney visible only entitled/authorized; candidates uncertain reason text not identityclaim/rawscore.

## Required automated tests
Impossible travel, camera moved, cross-site edge, graph cycle hop bound, cost limit, no graph, duplicated candidate, export permissions.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Admin connects frontgate->hallway 5..90sec; select track, see only plausible boundedcandidates; label Possible not confirmed.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Feature disabled no impact structured search; preserve graph audit.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
