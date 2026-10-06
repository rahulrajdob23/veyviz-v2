# DA06 observed reconnect defect and bounded repair

DA06 remains open. Actual run 14 established a genuine signed human session, native ticket 201, real native Gateway WebSocket membership, delivery read 200, controlled disconnect and fresh ticket/socket reconnect. The native HTTP/raw owner contained three distinct detections in one incident. The retained list and selected history both continued displaying two. Selection and the history DOM node remained stable; one visible incident row remained. The run then stopped on a separate filter-helper visibility assertion. No full main/cold acceptance is claimed.

Actual receipts: `DA06-native-main-2026-10-05T21-41-05.571Z.json` preserves the initial one-detection read and real second-detection frame; `DA06-native-main-2026-10-05T21-52-37.986Z.json` preserves the offline third detection, empty disconnected native membership, second connection and owner-three/UI-two readback. All 27 cleanup callbacks in run 14 passed; native client deletion returned 204, Keycloak and owned Redis stopped, original/current A02 whole rows matched, and original IAM rows were restored. No graph remains alive.

## Exact causes and callers

1. `apps/web/store/alertsStream.ts`: socket `onopen` only sets `connected`. `apps/web/hooks/use-mock-data.ts:460` exposes `useAlerts` through `useDataLoader`, whose request effect depends on scope/query, with no socket reconnect subscription. `apps/web/app/[locale]/alerts/page.tsx:1144` and `apps/web/components/dashboard/hub-dashboard.tsx:1360` consume this shared hook. A reopened transport does not request authoritative missed data.
2. `apps/web/app/[locale]/alerts/page.tsx:2256` resolves the selected record using its latest detection `id`. The native incident projection legitimately changes that ID when a newer detection becomes the latest; the stable identity is `incidentId`. The fallback keeps the old selected object. The dashboard sheet at `apps/web/components/dashboard/hub-dashboard.tsx:2063` receives its originally selected object without resolving the updated grouped record either. Preserve exact detection selection for event/deep-link views.
3. `apps/web/components/alerts/incident-event-history.tsx:33` refuses another load once `events` exists. It subscribes to neither count changes nor reconnect. Both Alerts and Hub sheets use this component. Expanded history must revalidate through the native API while retaining the details element and selected incident; cancel stale requests.
4. `services/alerts/src/app.service.ts:3672` correctly publishes an envelope with outer `kind:'alert'` and an untyped inner payload. `services/api-gateway/src/ws/realtime-ws.service.ts:266` broadcasts only that inner payload. The browser store requires a top-level `kind:'alert'`, so it ignores the actual run-13 frame. Existing native Gateway tests put `kind` inside their synthetic payload, masking the real producer shape. Forward the validated outer discriminator along with payload fields while retaining tenant/camera/scope authorization.

## Smallest shared repair to review after the source lease

- Preserve the validated envelope kind in the native Gateway relay. Extend `services/api-gateway/src/ws/realtime-ws.service.spec.ts` with the actual producer shape (outer kind only), including wrong tenant/camera/scope denials.
- Add an observable connection revision to the existing Alerts store. The shared `useAlerts` hook should refetch its current authorized scope/query on a fresh connection; no new replay server or transport framework is needed.
- Resolve grouped selected records by `incidentId` in both sheet callers. Keep event/deep-link selection tied to its exact event ID.
- Revalidate expanded shared history on reconnect/count changes, preserving its incident key and DOM node and aborting stale requests.
- Expose stale/synchronizing/last-successful-update truth on Alerts. A reopened socket must not by itself claim the API data is synchronized. The timestamp must come from a successful native read, not from cached data or socket-open time. If new wording is needed, its existing message owners are `apps/web/i18n/messages/en.json` and `ar.json`.

## Failing checks and future runtime limit

`DA06-reconnect-behavior-check.cjs` is executable now. Its actual receipt assertions fail on owner-three versus list/history-two. Its separate, explicitly unit-only native `RealtimeWsService` probe uses the real run-13 producer payload and fails because the forwarded discriminator is absent. It performs no authentication, network/Redis startup or intake. Baseline: `DA06-reconnect-behavior-check-2026-10-05T22-00-18.024Z.json` (one prerequisite pass, three relevant failures).

These checks establish a failing baseline, not a family waiver. Product source and builds remain frozen during root A03/A07. The corrected actual runtime must retain the same three IDs and incident, use native signed APIs/tickets/publisher/consumer, verify stable selection/no duplicates/filter behavior and independent same-ID cold reads, and restore its bounded local effects. No fixture reset, timestamp rewrite, synthetic browser event or canned product response is permitted.
