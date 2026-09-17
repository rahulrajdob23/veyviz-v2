# ALT-03 — Incident case, assignment, acknowledgement and resolution UI

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
AI saying cleared and staff saying handled are not the same fact; concurrent staff actions can overwrite.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> ALT-03
        -> Existing alert detail -> original finding/review/evidence -> assigned team member -> acknowledge/investigate/resolve -> audit
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: RUL-01, ALT-01.
Resource leases: alerts, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Extend source E04 case/action model, do not create second independent cases system. ConditionState and WorkflowState stored separately. Allowed transition and assignment permissions per action. Command carries actionId/expectedVersion/reason/note; sameID samebody safe, conflict stable error; append events+current summary same transaction. Source/review text uneditable by staff. Reject arbitrary attachments; evidence access rechecked. Reopen audit without deleting prior resolution. Notify only configured escalation/reopen policy, not every note.

## Data owners, storage and query/command consequences
Alerts incident_cases (or verified equivalent), staff_actions, transitions, original source events/reviews, delivery references; immutable history purge/hold rules.

## Existing UI, controls and image-to-code acceptance
ui/maps/alert-detail.json: original finding top, Picture Review separate, Evidence, Team activity; buttons hidden by permission; source timestamps labelled site zone.

## Required automated tests
Two staff race, duplicate acknowledge, resolved while condition active, source clear workflow unchanged, note text sanitized, attachments wrong tenant, review arrives after staff close.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Ravi acknowledges, Anita assigns, Ravi resolves with reason; reload chronological immutable actions; viewer can read allowed but cannot mutate.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
No destructive action migration rollback; disable new commands while existing read projection remains.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
