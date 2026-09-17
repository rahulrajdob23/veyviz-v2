# ADM-01 — Operator-controlled feature grants and confirmed site time

**Release:** R2 | **Classification:** CORE / FIX

## Product problem and result
Customers need usable enabled features now without a checkout system; site schedules cannot follow an overseas viewer clock.

## Position in the product tree
```text
Operator-first programme
  -> R2: Capability-adaptive dashboard on corrected facts; operator grants remain authoritative
     -> ADM-01
        -> Existing platform tenant details -> Plan/Features -> customer/camera grants -> readiness view -> site-time confirmation
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: R1D.
Resource leases: platform, topology. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Reuse plan-features-section, tenant-inventory and current catalogue revision application. Add exact feature assignment projection with actor/reason/version, limit checks and apply progress. No money transaction/new subscription surface. Separate tenant operator activation from feature assignment; no automatic tenant approval. Browser Intl IANA proposal only; site admin confirms time zone and business-day start. Effective time revision stored; changes show affected schedule/report preview and audit. Read models fail closed if policy unknown; history retains old zone/version.

## Data owners, storage and query/command consequences
Tenancy authoritative grants; Topology authoritative site time/assignment. Existing runtime catalogue per-service identity/ack sequence preserved, no shared-token impersonation. No distributed ACID claim.

## Existing UI, controls and image-to-code acceptance
Existing operator console grant matrix, site settings panel, customer camera feature chooser. New access keys require registry mapping.

## Required automated tests
No-payment grant, over-limit rejection, customer admin cannot grant own entitlement, viewer cannot edit timezone, source multi-tenant grants, DST and overnight preview.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Operator enables package for test tenant and cameras; tenant admin configures; unrelated tenant cannot view. Site admin confirms proposed timezone and sees schedule readback.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Revert grant through audited version; revoke new sessions appropriately; no delete of retained evidence/data from a toggle.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
