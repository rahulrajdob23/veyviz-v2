# DSH-02 — Image-led adaptive Dashboard and timezone experience

**Release:** R2 | **Classification:** CORE / FIX

## Product problem and result
A dashboard is not useful if it hides priority alerts or users must interpret engineering counters.

## Position in the product tree
```text
Operator-first programme
  -> R2: Capability-adaptive dashboard on corrected facts; operator grants remain authoritative
     -> DSH-02
        -> Generated home/business/empty-state images -> element map -> existing dashboard components -> real module DTO -> actions
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: DSH-01.
Resource leases: web, design. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Capture current hub-dashboard and component styles. Generate actual separate desktop/home/mobile/Arabic/empty/degraded images before editing TSX; safe correct logo only from approved source. Map every element to DTO/permission/interaction/test. Discover Product Design/image-to-code skill installed in Codex; record exact name/version; never assert availability from a plan. Implement with existing Card/Sheet/playback/next-intl. Browser timezone suggestion prompts site admin only if site zone absent; normal viewer cannot change site schedule. Existing site policy shown beside dates. Add configurable favourites, page visibility subscription cleanup and install/offline-safe PWA states.

## Data owners, storage and query/command consequences
Preferences and confirmed site timezone via existing domain owner; no browser-local value as authoritative schedule. Context on every query. Sensitive API/media responses excluded from service-worker cache.

## Existing UI, controls and image-to-code acceptance
ui/maps/dashboard.json + briefs S04; controls/accessibility spacing baseline reviewed in real app. Home no mandatory floor map/capacity/queue. Business adds granted metrics only.

## Required automated tests
Playwright desktop390/RTL responsive matrix, keyboard, no console errors, image comparison state-by-state, timezone mismatch, cross-site grant leakage.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Homeowner spots top incident, opens clip, finds offline camera, sees no mall KPI. Retail admin gets queue only after enablement. Arabic never clips time/labels.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Dashboard UI flag with source-compatible projection; clear only scoped stale PWA shell cache; never erase customer preferences.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
