# CFG-02 — Reuse Drawing canvas and save form-based rules

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
Existing drawing canvas exists but customer rule/feature meaning and active setup are still mixed.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> CFG-02
        -> Camera shortcut -> existing admin/tools/drawing -> scope -> Measurements/Features -> Rules -> Taxonomy link -> save/apply
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: CFG-01.
Resource leases: topology, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
One lane leases both paths or splits sequentially; never two TSX writers. Reuse VideoCanvasOverlay/published-calibration geometry snapshots and DrawingRevisionsService. Add controlled tabs and camera-deep-link selection, explicit Whole scene binding without fake polygon. Structured rule controls, draft/dirty/discard UX, inline unit validation, operator conflicts 409. Save geometry where changed, binding and rule desired revision transaction in actual Topology owner; preserve previous applied setup until valid replacement. Do not submit a rival independent polygon to bypass calibration authority. Taxonomy resolved same tenant enabled; threshold-only change remains Hub-owned. Rules read/save history displayed. Remove V1 writes after staging cutover, not before dependency deploy.

## Data owners, storage and query/command consequences
Existing geometry/binding/rule revision collections, desired/applied operation record, transactional configuration outbox; owner commands mapped in contract lock. No geometry thresholds/recipients.

## Existing UI, controls and image-to-code acceptance
ui/maps/rule-editor.json; exact widgets in master §5. Error on duplicate active revision; show edited by another user. No free-text rules. All new states generated as images first.

## Required automated tests
Whole scene; polygon many rules; changed geometry; transaction fail old active survives; concurrent editors; invalid AlertType; unsupported camera; camera switch unsaved; RTL drawing coordinate transforms stable.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Admin draws Checkout Queue, chooses count>10, hold2 min, profile, existing contacts, saves; reload same values; applied revision test observation opens one incident.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Disable new writes and keep last known applied revision; migrations reversible/retain audit; do not re-enable stale duplicate detector automatically.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
