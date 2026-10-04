# A06 half-open boundary cause

The immutable native baseline is `A06-adjacent-window-native-2026-10-03T01-21-18.654Z-7d07b593-53bf-4409-9699-53fac53143b8.json`. The 25-hour New York day expects four independent incidents; the adjacent day expects one. Native Alerts returns five and two respectively because the event exactly at the shared end belongs to both. Whole source and incident rows remain unchanged through independent cold reads.

The minimum proposed production repair is three end predicates in `services/alerts/src/app.service.ts`: `incidentAnalytics` source `ts` at line2860, its `newTotal` first-seen predicate at line3056, and `listIncidents`' explicit `detection_event_time` range at line2302. Replace inclusive end with exclusive end. Preserve raw-alert list/statistics, default `last_seen`, quiet matching, severity/completeness facets, and UTC Analytics bucket policy.

Existing authoritative Reports reads already use half-open periods: native projection query `report-incident-projection.service.ts:388`, facts selection `report-incident-facts.ts:337`, identity evidence at189, and Alerts owner report-summary query `domains/alerts/alerts.service.ts:834`. Gateway forwards the literal period to `alerts.stats` incident view and incident-list scope; no new range contract or timezone field is needed.

Exact before sources are retained in `A06-source-before/`: AppService SHA256 `b54a5bc1a2e939d2836f073b17640bc23c85b25c2e419ccf1e4ca2f3e8784dcc`; adjacent incident analytics spec `f24037d4d563837a53245e0b142004727d7a366602190b2b4d8f572fa9149793`. The root-approved two-file source lease remains held until the active DA04 guards close.

`A06-adjacent-window-after-native.cjs` currently preserves the exact baseline driver bytes. After the reviewed owner build, it will add native list membership and new/ongoing checks while retaining every original literal timestamp and whole-record oracle. This first driver proves boundaries only, using declared isolated initial native-schema input records. It does not prove event ingress, timezone policy selection, or report rendering.

The complete companion uses supported authenticated owner ingress with explicitly different real arrival and declared event times, native Alerts change projection, native Reports frozen snapshots and rendered values in America/New_York. The existing immutable site-policy DST proof supplies actual native policy write/restart and six static timezone window checks; it is not event/report proof. Arrival is observed at the call boundary, never invented as a required persisted timestamp. No manual correction/backfill, fabricated owner response, completeness watermark, external notification or global clock change is permitted.

Actual historical companion baseline: `A06-event-time-reports-2026-10-03T01-33-22.845Z-0816ce65-4544-4a11-b486-5b3967942cd0.json`,10/12 checks pass. Eight sources entered through actual authenticated native open/observe commands. Native grouped counts/list fail both windows, while native Reports projection independently returns4incidents/5detections for the25hour historical day and1/1 for its neighbor. HTML shows New York GMT-04/GMT-05 labels; actual2026arrival-day stats are0. Independent fresh-process cold verification `A06-reports-independent-cold-2026-10-03T01-35-29.183Z.json` passes whole five collections plus original frozen HTML reconstruction. Exact baseline driver preserved at `A06-event-time-reports-before-repair.cjs`,SHA256 `d4b157bc0fc0f1da5e2edf054a36be5b120424ff15f7f325587e79a6f5b04061`.

Production source lease released only after DA04 closure. Source now frozen SHA256 `55fa47fc429e8243c9994f7fd22c6d32e35c3ecdf03d970418c8533ce47f92ef`,spec `4002db42b14c16b6ea3df6c1871353fe4f70ebe318d60e4a48fd0744f17975ec`. Actual focused15/15 pass; before-relative patches retained. Canonical owner build remains parent-controlled.

After the approved build, exact commands (repo root, authorized loopback runtime):

1. `rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/A06-adjacent-window-after-native.cjs`
2. `rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/A06-event-time-reports-after-native.cjs`
3. `rtk proxy node artifacts/workflow-recovery-20261001/execution/analytics/A06-reports-independent-cold.cjs <new immutable companion receipt>`

After companion retains original inputs/checks, adds literal HTML4/5+1/1 rows and two1AMoffset rows, and strengthens the whole-source comparison to span every query. Its16checks use dynamic ports, UUID database under63characters,100second watchdog, strict loaded source/dist freshness plus byte stability, bounded local leaves and retained failures. Full public report-generation/storage/delivery, real OIDC/mTLS, other metric families and physical inputs are explicitly outside this fixture.
