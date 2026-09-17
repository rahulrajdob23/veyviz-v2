# PAY-01 — Deferred self-service checkout and subscription migration

**Release:** R8 | **Classification:** OPTIONAL / HELD

## Product problem and result
Later customers may need to buy directly, but payment must not delay core product.

## Position in the product tree
```text
Operator-first programme
  -> R8: HELD: self-service payments and subscriptions after core product completion
     -> PAY-01
        -> Existing operator-grant domain -> later customer checkout -> approved billing -> same grants/readiness
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: INT-02.
Resource leases: platform, web. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
HELD_OWNER_ORDER. Preserve current console grants and lifecycle. No provider charge or onboardingcheckout now. Future released scope must reuse existing plan version/entitlement owner and review Razorpay/PhonePe decisions, idempotency/invoices/grace/refund without reimplementingproductsetup. Tenant activation approval distinct camera activation. No automatic merchant account integrations in thispackage.

## Data owners, storage and query/command consequences
No new money writes now. Future financial design separately approved.

## Existing UI, controls and image-to-code acceptance
Checkout screens in inventory HELD; operator-grant screens active R2.

## Required automated tests
No billing calls in currentreleases; held pack schedulernegative.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Owner releases hold explicitly only after wholecore product accepted.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
No implementation to rollback under presenthold.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
