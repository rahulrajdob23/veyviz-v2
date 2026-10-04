# Bounded fixed incident-period proposal

This is read-only preparation. No period source edit or new UI control is implemented. Original O1 receipts and grouped-count repair remain frozen.

Use the existing numeric epoch `from`/`to` URL shape and existing Dashboard incident filter/link builders and Alerts stats hook. A small pure Web reader shared by Dashboard and Analytics distinguishes no explicit period, one valid fixed period, and invalid explicit period. It reads all values so duplicates cannot silently choose one. Missing counterpart, blank/non-integer/non-finite/out-of-Date-range timestamps and reversed ordering are invalid; unknown unrelated query parameters retain existing behavior. The timestamp contract remains the current owner contract, with no endpoint-inclusivity rewrite.

A small outer URL gate on each consumer can render a localized accessible invalid-range state before mounting its current metric-hook content. This avoids modifying shared useDataLoader/useAlertsStats or silently issuing today's query for malformed explicit input. Existing MenuRouteGate/auth boundaries must remain intact.

Scope comes from the existing native site selector/global site state, not invented caller authority. A valid fixed request uses that explicitly visible site and its server-resolved camera permissions. The fixed incident card/module displays the actual selected site and localized formatted interval; no hidden global period override. A future URL-site addition, if desired, must receive separate precise validation against existing owner scope and cannot become an All-sites fallback.

Dashboard changes only its System Incidents grouped request and explicit incident link. Today's current-risk detection/attention summaries and measurement history retain their established current semantics; the fixed-period annotation sits at the affected incident card. Analytics gets a distinct incidentRange used by grouped infrastructure/queue queries and explicit Alerts link; its existing lprRangeFilter and other Day/Week/Month measurement presets retain their behavior. This avoids changing LPR/report/current physical readings merely to prove incident consistency.

Gateway's existing infrastructure route receives optional validated from/to/site for the fixed incident query and forwards them to the newly corrected existing grouped statistics path, preserving inventory configuration fields and no-URL server-day defaults. No AppService/schema/migration/public status change is needed. Site/range may affect Alert groups without relabeling independent inventory values as period measurements.

Candidate exact lease:

- NEW Web lib/incident-period.ts and meaningful focused parser spec.
- Web components/dashboard/hub-dashboard.tsx and its existing adjacent spec.
- Web app/[locale]/analytics/page.tsx; current native fixed-range browser extension supplies runtime regression without expanding unrelated mock suites.
- Web i18n/messages/dashboard.ts and analytics.ts for existing English/Arabic catalogs.
- Gateway api/analytics/analytics.controller.ts/spec and analytics.service.ts/spec.

Existing builder callers are only Hub's active filters and System Incidents href. Existing Alerts page parses its own from/to with fallback, so it is not proposed as a validation helper: that behavior would violate the new invalid-range no-fallback requirement. No change to Alerts page/history/filter memory is needed.

Focused tests should cover pure URL validation/defaults and actual Gateway forwarding/400-before-RPC; runtime must prove original literal full6detections/3newincidents and selected3detections/2continuing across actual Dashboard/Analytics/Alerts, exact IDs and identical from/to/site, detail/Back, clear invalid partial/duplicate ranges without a default-period metric request, and unchanged current default controls. No mock owner success, clock freeze, timestamp movement or custom date picker is permitted.
