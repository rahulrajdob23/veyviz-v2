# UX findings for src/redesign-v2/home/homeProjection.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] A site's "Open alerts" tile shows "—" for every site, always, because one null means both "none" and "we could not tell"

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/homeProjection.ts:192
- what the owner experiences: Open any site from Home and the "Open alerts" tile is a dash — permanently, on a business with 78 live alerts. A site that genuinely has none shows the same dash as a site whose count could not be established, so the owner cannot tell "clean" from "unknown" anywhere on the screen.
- suggested fix: Fetch the per-site figure instead of slicing the page: `getAlertAggregate` already takes `siteId` and `filters` (veyvizPorts.ts:315-319), so `getAlertAggregate(session, site.id, { status: 'new,ack' })` gives a real per-site total with no server change. Failing that, split the field into `openAlerts: number | null` plus an explicit `openAlertsKnown: boolean` so "0" can be rendered as zero.
