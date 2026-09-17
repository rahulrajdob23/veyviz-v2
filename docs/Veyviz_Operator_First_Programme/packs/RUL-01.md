# RUL-01 — Durable ongoing-condition state machine

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
Repeated readings can create alert storms; silence or a different person can falsely complete a duration.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> RUL-01
        -> Fresh validated source -> assignment authority -> rule+subject partition -> hold/clear/quality state -> episode transition -> Alerts owner
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: CFG-01, CFG-02.
Resource leases: analytics. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Implement transition reducer specified in reference_code; deterministic observation-time semantics and complete-through. Key tenant+rule+subject and producer generation. Use partition lease/fencing and CAS; no in-memory-only correctness. Persist opened/closed/evidence-lost/severity transitions/outbox atomically within Analytics owner. Timers require contiguous healthy evidence; new samples refresh not reopen. Individual dwell uses local track identity; per-zone presence can include changing people. Direct provider events require sourceEpisodeId and lifecycle for continuing state; one shot stays occurrence-only. Handle late old config as historical not current and audit contradictions. Never notify from reducer.

## Data owners, storage and query/command consequences
Analytics episode/checkpoint/transition store+durable outbox; Alerts idempotently maps occurrence to case. Prior source E04 staff records remain Alerts authority.

## Existing UI, controls and image-to-code acceptance
Rule test playback timeline pending/open/evidence-lost/clear, source evidence visible in incident detail without internal scores. Whole site aggregate explicitly approved to avoid duplicate counting.

## Required automated tests
60 min continuous->1 episode, two people swap per-track dwell reset, missing heartbeat hold fail, unknown never clear, duplicate/outoforder, restart midhold, old worker fencing, multi-camera separate vs declared aggregate.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Run known timeline; UI one alert; disconnect AI while stream continues: evidence unavailable, not resolved; return with fresh state and defined rearm.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Pause affected rule runtime via versioned flag; never silently run old/new engines together; recover from durable transition/outbox.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.

## Stable identity on rule edits
One active condition uses tenant + stable rule ID + subject scope/track. Store triggering rule revision on the episode. A new rule revision cannot create a parallel open condition or repeat the initial notification by itself. Record a configuration-change transition and evaluate new covered evidence. Rule disablement terminates automated evaluation with an explicit reason; it does not resolve the human investigation.
