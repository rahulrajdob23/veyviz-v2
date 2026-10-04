# Dashboard / Alerts / Analytics connected harness — prepared, not executed

Ownership: only this artifact directory. No product, source-test or original dirty files edited. No browser/test/build launched; no staging write executed by this lane. Root serializes execution.

Run from `E:/vw/veyviz-mobile-app-v2`, separately and serially:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.cjs --self-check
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File artifacts/workflow-recovery-20261001/execution/dashboard-alerts/run-staging-connected.ps1
```

The wrapper reuses the installed authenticated bootstrap and operator's private config in process memory; no credentials, cookies or socket tickets are logged or saved. It clears credential environment values after bootstrap and restores the inherited environment afterward. Existing installed Playwright is reused. Browser checks abort all business mutations; only authentication discovery and socket ticket issuance may POST. API-request mutations permit exactly one owned custom type and the two exact owned alert bodies/replay. No route fulfills product data. No global routing change, cleanup, deployment, IAM mutation or external send.

Fixture: completed `../owners/staging-machine-recording.json`, `workflow-owner-20261002-fde507d6`, tenant `gated-community`. Cold site/camera/floor owner reads must match the manifest before any alert write. The type key is `workflow-owner-20261002-fde507d6-alerts`; persisted notification policy must exactly equal `{whatsapp: [], email: [], notifyOnSeverities: []}` and scope exactly equal the owned site/camera. Cold type read runs before every alert write/replay. Missing, altered, remapped, duplicate, unscoped or nonempty policy holds writes; the harness never attempts a guessed fallback. No watchlist ID, nested watchlist input, evidence URL or shared built-in type is written.

Two stable public event IDs with timestamps 1,000 ms apart share ordinary legacy type/camera/site/zone identity. The runnable self-check rejects unowned routes, changed event bodies, nested watchlist input, missing policy and nonempty recipients. The persisted manifest is written before requests and reused on recovery; existing public event IDs are cold read before insertion. Replay uses the exact first public ID/body once. Manifest compatibility is checked; it is not rotated into new records after a failure.

Outputs when executed: `owned-alert-manifest.json`, `staging-connected.json`. Receipt records per-check Pass/Failed, owner status/path, owned IDs, source hashes, parsed owned socket events and material limits. It never prints full HTTP errors, customer lists, raw WebSocket frames, socket URLs/tickets or credentials. A failed read/check is retained; complete matrix families are not promoted from this narrower evidence.

## Source mute proof

1. Human BFF `apps/web/app/web-api/alert-types/route.ts:30` → Gateway `api/alert-types`, `alerts.types.configure`, shared AlertType definition accepts notification arrays. Owner `services/alerts/src/services/alert-types.service.ts:103` persists input and `:267` serializes notifications unchanged.
2. Human alert `services/api-gateway/src/api/alerts/alerts.controller.ts:170` → actual owner create. `services/alerts/src/app.service.ts:966` chooses `watchlistPolicy?.notifications ?? globalWatchlistPolicy?.notifications ?? alertType.notifications`; request-body `notifications` is not a mute policy. The harness supplies no watchlist input and no type remap. Owner persists the selected policy and `toAlertEvent` carries it to `handleAlert`.
3. `services/alerts/src/notification.service.ts:365` reads `notifyOnSeverities`; explicit empty array returns before even recipient-label lookup. Independently, WhatsApp sends require nonempty `alert.notifications.whatsapp`; email sends/enqueues require nonempty valid `alert.notifications.email`. Empty arrays create no tasks and return. `resolveRecipientLabels` at `:313` only creates a label map from routing recipients; it does not select recipients or send. No global sender setting or assumed provider dry-run is used as safety evidence.
4. Same-source Jev advisory selected custom cold-read empty arrays/no-watchlist invariant (probability 0.70; insufficient-evidence 0.22). Source trace and runtime cold-read remain required. This is not delivery proof or a substitute for checks. First attempt used an invalid model alias; routing docs supplied the correct `~typesafe/jev-latest`, successful actual model `typesafe/jev-1.13-20260917`.

Runtime staging source provenance remains the root's separately held release evidence; working-source hashes cannot prove deployment. The harness holds if the public cold-read contracts differ. The check of owned delivery rows after replay adds a runtime observation; lack of rows alone is never used to justify a send-capable write.

## Concrete scope and seams

- DA01/A01: source event member sets across actual event list, grouped incident, incident detail, Dashboard KPI/drilldown; two detections versus one incident kept distinct. Actual Alerts socket owns parsed public event IDs. Real replay must not inflate owner counts.
- DA02/DA03: explicit event-ID/window links after cold load override remembered Alerts state. Dashboard link is followed, visible KPI compared with the actual owner scoped response and exact incident members. Full sort/page/reset/back/forward variants remain unrun.
- DA08/B02/A10: cold detail/Escape at 1366 px, phone and Arabic RTL; real scopes preserved. Native phone, 200% zoom, complete focus/accessibility/navigation matrices remain unrun.
- A06: real inclusive millisecond endpoints (`from=to`, next millisecond, excluded empty interval). Browser timezone is Asia/Kolkata. No independent site-midnight/DST/arrival-time source event proof.
- Analytics infrastructure is actual Gateway→Analytics plus Alerts authoritative statistics. It exposes floor/zone detection aggregates. The harness compares the selected owned floor's operational detection count to the actual Alerts list and verifies browser rendered count. It does not assert grouped count equals detection count.
- **Hard seam:** `services/api-gateway/src/api/analytics/analytics.service.ts:560` forces queue-breaches `type: 'ai_rule_queue_threshold'`. Owned custom muted events cannot enter that panel. Changing or borrowing the shared type would violate scope/mute safety; no such mutation is attempted.
- **Hard seam:** Dashboard hub subscribes to site estimate/history measurement sockets, not Alerts event socket. Synthetic POST alert evidence proves Alerts socket and Dashboard REST/KPI/cold drilldown, not Dashboard measurement socket or AI inference.
- **Hard seam:** infrastructure accepts `agentId`, not an arbitrary exact interval/type/member list. Its time policy is server-default day; Dashboard uses browser day. The new fixture is current day in Asia/Kolkata and last completed browser minute. Resume on another day can fail Dashboard inclusion or scoped aggregate comparison; the helper does not rewrite times or invent equal periods. Root must report that failure. Event IDs are exposed only by original Alerts authority, not by Analytics aggregate response.
- Viewer/tenant-negative auth, outage/partial-data truth, all-sites data protection, measurement metrics, corrections/restart, complete family acceptance, inference, deployment and external delivery remain separate unproven work.

## Tool availability

Ponytail full installed/read; RTK callable. i-have-adhd installed/read and output preference applied without inferring a medical condition. Headroom callable but not needed for these bounded reads; automatic proxy compression not established. Archex callable but fast retrieval refused missing SPLADE rows; no index rebuilt, exact source reads used. QMD callable, embedded collections ready; repository context index last updated 2026-09-25, stale for current Oct02 task; original current context files read. Jev callable via OpenRouter after verified routing model alias. No additional coder/model delegation.
