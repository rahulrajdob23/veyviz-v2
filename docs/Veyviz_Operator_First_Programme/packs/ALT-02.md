# ALT-02 — Registered recipients, severity gating and coherent channel delivery

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
Taxonomy recipients already exist; duplicate address books or split push rules create inconsistent delivery.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> ALT-02
        -> Settings contacts -> Taxonomy recipient picks -> eligible severity -> person preferences -> durable delivery -> receipt
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: ALT-01.
Resource leases: alerts, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Reuse registered contact identifiers; migrate legacy email/WhatsApp arrays with reviewed mapping, no auto-contact inference. Group selection optional projection over same contact owner, not parallel contact service. Empty severity list means nobody. One policy decision applied to email/WhatsApp/push. Existing push queue may remain adapter with same eligibility envelope; no unnecessary queue replacement. Separate armed hours from delivery quiet hours; quiet never deletes incident. Respect existing one approved WhatsApp template slots; no unapproved template explosion. Idempotent opening/escalation/repeat, delivery state provider-accepted not received unless actual receipt. Sensitive contact view scoped; snapshot routing audit.

## Data owners, storage and query/command consequences
Existing alert type notification config, recipient references, resolved recipient policy snapshot, existing delivery outbox/attempts. Customer case remains saved even delivery disabled.

## Existing UI, controls and image-to-code acceptance
Taxonomy Recipients section source contacts from Settings; toggles severity checkboxes, channel preferences, warning for unreachable enabled recipients; test-sends only approved test mode.

## Required automated tests
No contact, unconfigured list silence, wrong camera, channel disabled, unsubscribe/revocation, retry provider duplicate, receipt late, quiet hours DST, suspension suppress, no sending on Picture Review update.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Admin chooses existing two contacts with different channels; same alert eligible one policy; viewer no contact edit; notification deep-link opens saved alert.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Policy revision revert; pending sends recheck revocation, not blindly replay removed recipients.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
