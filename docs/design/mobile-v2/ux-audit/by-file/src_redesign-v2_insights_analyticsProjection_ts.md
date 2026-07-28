# UX findings for src/redesign-v2/insights/analyticsProjection.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 0

## [major] "still open" counts acknowledged alerts as open — reads 78 where the truth is 77

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:258
- what the owner experiences: The one number on the whole Insights screen that says "how many still need me" is inflated by every alert the owner already acknowledged. On this account (new 77, ack 1) the card claims 78 still open when 77 is true — and it will drift further the more the owner acknowledges, so the figure gets less trustworthy exactly as they work through the list.
- suggested fix: Add `'ack'` to RESOLVED_STATUSES (and drop `'acknowledged'`, which no endpoint sends). Better: derive the set from the shared alert status enum rather than a hand-written string list, so a vocabulary change cannot silently reopen this.

## [major] The same occupancy number is printed twice on one scroll under two different names

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:446
- what the owner experiences: Scrolling Insights the owner meets "142 / current occupancy" near the top and "142 / people here now" a card later. Two identical numbers under two different words reads as two different measurements that happen to agree — or as a bug. Meanwhile `avgDwellMinutes` and `activeZones`, which genuinely belong in the Occupancy card, are stranded in Overview.
- suggested fix: Exclude the three occupancy keys from the Overview card (filter OVERVIEW_METRIC_LABELS' fallback to the overview-only keys) and add `avgDwellMinutes` / `activeZones` to `projectOccupancy` so all occupancy facts live in the Occupancy card and nowhere else.
