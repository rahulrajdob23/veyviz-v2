# DAT-01 — Compact history with exact discrete-event preservation

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
Previous plans either kept every heartbeat or risked discarding events required for exact counts.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> DAT-01
        -> Canonical observation -> validate/durable receipt -> per-kind persistence -> current state/rules -> reproducible facts
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: R1D, CFG-01.
Resource leases: analytics, contracts. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Explicit per-signal policies: exact immutable crossings/LPR/base alerts; change segments for stable state; bounded raw/technical buckets only when accepted method allows. Stable batch retry identity and per-frame identity across rebatch; accepted record stores canonical digest within approved replay period. Cursor contiguous not maximum, holes and producer generation explicit. Keep receipt until replay policy, query expiry independent TTL. Open segment checkpoint durable before upstream ack; cache optional derivative, missing cache cannot lose counts. Gaps terminate confirmed duration. Time-weighted average and declared sketch/exact quantiles, no averaging averages or reconstructing arbitrary future backtests from minmaxmean. Derive batch benefits from measured bytes + tenant fragmentation not max100 assumption.

## Data owners, storage and query/command consequences
Analytics exact event owner, per-source delivery journal/cursors, state segments/buckets/current/checkpoints; existing Postgres Forensics later. No default database engine addition.

## Existing UI, controls and image-to-code acceptance
Coverage/precision/retention indicators in existing metric screens, audit only for operator; no internal receipt books in customer menus.

## Required automated tests
Original1000/50 duplicates=950; rebatch duplicates; gap101/103 missing102; restart sequence reset; stale worker; sparse heartbeat weighted duration; TTL race; all pending Redis buffer cannot trim.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Replay fixture and query cards/chart/report/export identical totals; stop one consumer, UI warning then recovery no duplicate; no real notifications.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Versioned history reader and cutover watermark, no claim pre-sampler history exact; preserve backup approved by operator.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
