# ALT-01 — Typed seriousness profiles inside existing Alert Taxonomy

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
Generic low/medium/high numbers confuse counts/seconds/percent/confidence; direct labels may have no confidence.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> ALT-01
        -> Existing Taxonomy -> custom Operational/Suspicious type -> profile mode -> rule selection -> validated incident grade
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: CFG-01, R1D.
Resource leases: alerts, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Reuse current Taxonomy editor rather than duplicate. Four modes: fixed grade, numeric metric bands, confidence bands with required explicit fixed fallback or unsupported refusal, classified-state map. Profile unit/method compatible with rule signal. Store version snapshots on incident. Convert display percent confidence to0–1 only with explicit unit, never heuristic <=1 multiplier. Validate ordered nonoverlap boundaries and coverage/fallback; operators preview exact10/11/15/16/25/26 outcomes. Customer can reuse/fork profiles; edits indicate affected rules. Migrate source D07 known rows; ambiguous custom rows held for operator; Camera Offline consumer replacement first.

## Data owners, storage and query/command consequences
Existing alert_types extended profile ref/defaults; severity_profiles revisions; policy resolution records. Trigger data stays rule not profile.

## Existing UI, controls and image-to-code acceptance
ui/maps/taxonomy.json: tabs General/Seriousness/Recipients; category2 choices retained, allowed modes feature-aware; fixedWrong Entry / High no confidence slider.

## Required automated tests
Counts integer/duration/percent/fraction; edge equality; no confidence fallback; disabled type; unknown migration; wrong unit; profile editing concurrent; original alert grading unchanged.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Create custom Wrong Entry suspicious fixedHigh; event no confidence succeeds. Queue numeric bands grade differently. No prompts typed by admin.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Profile version rollback; retain migration map; no silent hardcoded defaults replacing customer policy.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
