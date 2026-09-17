# DSH-01 — Permission-safe Dashboard composition API

**Release:** R2 | **Classification:** CORE / FIX

## Product problem and result
Home users see mall-only modules or cards whose numbers come from unavailable/unauthorized sources.

## Position in the product tree
```text
Operator-first programme
  -> R2: Capability-adaptive dashboard on corrected facts; operator grants remain authoritative
     -> DSH-01
        -> User/site -> effective grants + camera access -> module eligibility -> owner snapshots -> Dashboard DTO
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: R1D.
Resource leases: contracts, analytics. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Extend existing Dashboard owner/read projection, not direct foreign collection reads. Registry contains moduleKey, required capabilities/actions/signals and empty-state policy. Filter authorized camera set before aggregating. Distinguish hidden, setup-required, unavailable and actual measured zero. Fetch active cases/health/evidence via approved owner ports; cap top items, paginate, expose asOf/coverage. No full-history query on load and no expensive visual model. Test grant revocation invalidates cache. Use stable moduleVersion and site context in cache keys.

## Data owners, storage and query/command consequences
Dashboard preferences owner store keyed tenant+principal+site; read projection not duplicate authority. GET endpoint reused if compatible; additive DTO revision mapped by gateway; no unregistered route invented.

## Existing UI, controls and image-to-code acceptance
DB01 module cards and safe deep links from ui/maps/dashboard.json. Entire ungranted module absent including hidden payloads. At most approved visible preview count; start/stop streams on visibility/navigation.

## Required automated tests
Home camera-only, home+LPR, retail, no cameras, missing data, denied site, revoked permission/cache, provider down, no chart fallback, owner latency.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Login as home viewer and admin; toggle operator grant; refresh; verify only eligible modules; click each card; no customer checkout required.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Feature-flag composition off; reuse verified existing owner snapshot without restoring fabricated values.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
