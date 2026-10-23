# Operator-facing labels audit — 20 October 2026

## Result and evidence boundary

The reported notification exposes a transformed machine alert key rather than the configured taxonomy label. `ai_rule_restricted_presence` is **Restricted zone presence** (`libs/shared/src/domain/alert-type.ts:145`). The screenshot's taxonomy entry is the matching type.

Read-only staging inspection at approximately 14:25 IST found the matching 14:11:41 incident with **High / Suspicious / Restricted zone presence**, rule `core3-20261020-probe-R1198-restricted_zone`, geometry `n100-edge-parking-and-vehicle-area`, and WhatsApp delivery marked **Submitted to messaging service**. The technical panel showed message ID `alert-message-f83b6e4f02c080cf52f53014`, source system `veyviz-n100-product-alerts`, contract `veyviz-alert-message.v1`, lifecycle `started`, occupancy 1, and payload title `TEST REPLAY - Person in restricted area - Recorded validation R1198`.

The visible incident identifies the camera as **TEST REPLAY - Parking and Vehicle**, location as **N100 Replay Lab · Parking and Vehicle Area**, and summary as **TEST REPLAY — 1 person seen in the restricted area at Recorded lower-half diagnostic area.** Its recording/live links scope to site `aluva-ekm`. This strongly correlates the supplied message with this incident by minute, R1198, geometry and delivery channel. The provider receipt and stored outbound body were not retrieved, so this is not a provider-message-ID join.

Current source inspected at HEAD `f693569c42502ed2402ebd0ce8d94ba7d9574e1c`. No claim that every source finding was exercised in deployed UI, or that this checkout exactly matches each deployed image. Audit covered web, mobile v2, notification owner, analytics producer and report renderers with repository-wide searches and selected call-site reads. It does not certify every reachable UI state as exhaustively inspected.

## Reported template fields

| Field | Actual message | Evidence and interpretation |
|---|---|---|
| Alert type | ai rule restricted presence | `notification.service.ts:1105` replaces separators in `alert.type`; does not resolve taxonomy label. Confirmed defect. |
| Camera | Camera Recorded validation R1198 | Formatter accepts event camera name before falling back to device ID (`:1112`, `:1435`). Live dashboard uses a different inventory-facing name. Exact producer-versus-registry provenance of this stored outbound value remains unverified. |
| Zone | n100-edge-parking-and-vehicle-area | Technical geometry token in matching live incident. It is not the visible location label. Alert creation permits IDs as `zoneName`/`floorName` fallbacks (`app.service.ts:1064`). |
| Site | Veyviz site | Exact hardcoded fallback (`notification.service.ts:1131`), used if payload site/tenant name and tenant name are absent. This string alone does not prove whether a supplied value happened to equal the fallback. |
| Time | Tuesday, 20 October 2026 at 14:11 | Human-formatted timestamp. Formatter defaults to Asia/Kolkata; message omits timezone. Matching UI event is 14:11:41. |
| Test context | Absent | Matching live UI and payload explicitly say TEST REPLAY. Template body parameters contain only type, camera, location, site, timestamp (`:922`); no dedicated test-context parameter. Material risk of mistaking a replay for a live security event. |

## Producer versus presentation

`services/analytics/src/services/analytics.service.ts:1864` maps a restricted-zone measurement meeting occupancy/dwell criteria to `ai_rule_restricted_presence`. At `:1703`, an explicitly configured `criteria.alertTypeKey` takes precedence; `:1713` sends the type to `alerts.create`. The alert owner resolves tenant taxonomy (`services/alerts/src/app.service.ts:1079`) and derives category/severity. Stable machine keys are appropriate for routing, persistence and policy matching.

The defect is the missing consistent display projection: configured taxonomy label, authorized inventory names, localized status/category, test context and actionable incident reference. Changing producer type to a display string would break the distinction between identity and presentation and would not repair the other surfaces.

## Confirmed source findings and live observations

Paths below are repository-relative. Line numbers refer to the inspected source.

| ID | Surface | Finding | Evidence |
|---|---|---|---|
| L01 | WhatsApp | Alert key prettified instead of tenant taxonomy label. | `services/alerts/src/notification.service.ts:1105` |
| L02 | Email / plain-text WhatsApp | Raw type and category inserted into body, email title and subject. | Same file `:1367`, `:1409`, `:1451` |
| L03 | Notification locations | Device ID fallback; fabricated-looking generic site identity; no authoritative site-name lookup in this formatter. | Same file `:1112`, `:1125`, `:1435` |
| L04 | Alert ingestion | Camera, floor and zone IDs can be persisted as names. Producer-supplied cameraName wins over registry name. Fixing only the final string cannot establish correct resource identity. | `services/alerts/src/app.service.ts:1060–1078` |
| L05 | Replay notification | Reported message loses explicit TEST REPLAY context visible on matching incident. | Supplied message + live incident; template parameters `notification.service.ts:922` |
| L06 | Notification navigation | Reported text says review dashboard without an incident reference/link. Current Meta body parameters do not include an incident locator. Operator must manually correlate time and names. | Supplied message + same file `:922` |
| L07 | WhatsApp language | Meta template language fixed to `en`, regardless of UI language. | Same file `:911` |
| L08 | Web Alerts | Raw system tags visible as primary badges and filters: `restricted_zone`, `dwell_zone`, `lpr_gate`, `edge-ai`. Keep user-authored tags intact; resolve system tags separately. | Live staging + `apps/web/app/[locale]/alerts/page.tsx:159`, `:759` |
| L09 | Web Dashboard | Built-in types translated, unknown/custom types separator-replaced without tenant label lookup in formatter. | `apps/web/components/dashboard/hub-dashboard.tsx:253–266` |
| L10 | Mobile notification inbox | Owner converts even known alert keys into words, builds English title/message, and client passes them through. This bypasses the stronger alert-screen title catalogue. | `services/mobile-experience/src/services/mobile-notification-inbox.service.ts:255–307`; `apps/mobile/src/redesign-v2/more/notificationProjection.ts:70–71` |
| L11 | Mobile alert fallback | Known built-ins mapped correctly, but unknown/custom machine keys become sentence case rather than configured labels. | `apps/mobile/src/redesign-v2/alerts/alertProjection.ts:113–134` |
| L12 | Mobile Analytics | Known terms use translations, but unknown/custom bucket and metric keys fall back to mechanical humanization rather than configured labels. | `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:59`, `:189`, `:272`, `:352` |
| L13 | Forensics | Recording choice starts with raw recording ID; camera, zone and floor IDs used as visible fallbacks. | `apps/web/components/forensics/forensics-workspace.tsx:502–515` |
| L14 | Camera cards | Camera ID always shown as badge; floor falls back to agent ID. Zone label/ID reduced to last hyphen/underscore segment, potentially destroying meaningful names. | `apps/web/components/atoms/camera-card.tsx:192–207` |
| L15 | People-counting setup | Unnamed camera selector displays camera ID. | `apps/web/components/inventory/site-people-counting-setup.tsx:68` |
| L16 | Camera Analytics | Header falls back to camera ID. | `apps/web/components/analytics/camera-analytics-panel.tsx:237` |
| L17 | Analytics | Camera option names fall back to IDs; rule intent and status separator-replaced. | `apps/web/app/[locale]/analytics/page.tsx:795`, `:1978`, `:1998` |
| L18 | LPR | Camera label helper returns camera ID/resource ID when name absent. | `apps/web/app/[locale]/lnpr/page.tsx:322` |
| L19 | Reports screens | Selected site and saved artifact labels can show site ID. | `apps/web/app/[locale]/reports/page.tsx:566`, `:685`; `reports/template/page.tsx:367` |
| L20 | Report email | Alert types prettified from keys; camera IDs can become location labels. | `services/reports/src/services/report-email-renderer.ts:462`, `:489`, `:1028`, `:1048` |
| L21 | Report HTML/PDF | Type table renders `human(entry.type)` rather than resolved taxonomy label. Report template builder also transforms location/category strings. | `services/reports/src/services/report-enterprise-html.renderer.ts:769`; `report-template.builder.ts:230`, `:251`, `:444`, `:585` |
| L22 | Operations Ledger | Status, financial basis, evidence health, area type, role, rule pack, deployability and review decisions use one underscore-replacement helper; rule IDs can masquerade as labels. | `apps/web/components/operations-ledger/operations-ledger-workspace.tsx:133`; callers `:747`, `:752`, `:837`, `:1090`, `:1141`, `:1237`, `:1309–1317`, `:1863–1865`, `:1896`, `:2006` |
| L23 | Redis publisher administration | Runtime reason codes converted to words, with no explanation/action mapping in those paths. | `apps/web/components/redis-publishers/redis-publisher-ops.tsx:130`, `:431`, `:1165` |
| L24 | Drawing rule editor | Validation messages include dotted schema paths, not user-facing field names. | `apps/web/components/drawing/DrawingRuleSetEditor.tsx:194–200` |
| L25 | Error presentation | UI directly accepts `Error.message` in several workflows. Backend codes/schema text can become operator copy; exact emitted errors need runtime case-by-case verification. | Settings `apps/web/app/[locale]/settings/page.tsx:619`, `:1034`, `:1394`; Inventory `inventory/page.tsx:611`, `:1897`; LPR `lnpr/page.tsx:1493`, `:1524`; IAM `apps/web/components/iam/iam-page.tsx:647`, `:736`, `:775`, `:810`, `:878`; Dashboard `hub-dashboard.tsx:1854`; Operations Ledger `:380` |
| L26 | Live alert copy | Matching single detection reads “1 detections”; repeated in list/detail. | Live staging 14:11:41 row and detail |

## Findings requiring further runtime confirmation

- Device status fallback prettifies reason tokens (`apps/web/app/[locale]/devices/page.tsx:170`).
- Service-client permission-model fallback title-cases unknown enum values (`apps/web/lib/service-clients.ts:430–455`); known options already have translations.
- Platform plan title falls back to plan ID (`apps/web/components/platform/plan-features-section.tsx:281`); assess whether each configured plan lacks a display name.
- Error-message passthrough is a proven boundary weakness, not proof that every listed workflow currently shows a machine error.
- Report renderer reachability varies by actual rendering mode; verify each active output path rather than awarding a whole PDF audit from source.
- Exact raw N100 ingress envelope, resolved tenant taxonomy record and outbound provider body remain to be joined by message/alert ID. Live UI proves classification and incident context, not the unobserved original network payload.

## Correct patterns to preserve

- Main web Alerts rendered this known taxonomy type correctly.
- Mobile built-in alert title catalogue maps restricted presence correctly in English and Arabic.
- Mobile camera projection rejects IDs masquerading as names (`alertProjection.ts:141–148`).
- Mobile notification location resolver uses name maps and omits unresolved levels instead of showing IDs (`notificationProjection.ts:43`).
- Technical details intentionally contain rule/message IDs and hashes. Those are useful secondary support details, not defects merely because technical.
- Platform tenant internal ID, operation ID and failure code are explicitly labelled support fields. React keys, routes, logs and machine API contracts are not user-facing label leaks.

## Repair contract and acceptance

1. Keep machine type/resource keys unchanged. Resolve tenant-configured alert label and authorized resource names once at a clear presentation boundary, reused by notifications and UI.
2. Prefer current authoritative inventory identity for current action context; distinguish any retained event-time name explicitly. Never silently substitute a slug into a name field.
3. Preserve explicit test/replay status in every human notification. Do not infer test status from arbitrary name substrings when an authoritative flag exists.
4. Use truthful, localized unavailable-name text when identity cannot resolve. Put technical references behind details/copy-reference controls.
5. Known system status/reason codes need localized meaning and next action. Preserve custom human-authored text. Unknown codes need a safe explanation plus support reference, not invented semantics.
6. Show the same alert label across taxonomy configuration, alert list/detail, dashboard, WhatsApp, email, mobile inbox and reports. Test a tenant-renamed built-in and a custom type, not only defaults.
7. Verify English/Arabic, missing/deleted resources, replay/live context, event-time/current-name distinction, and role/site/tenant scope. Technical identifiers may remain in explicitly technical exports or support details.
8. Run relevant server checks in Cloud Build and affected product journeys against staging. No local product stack or server tests. Provider sends need their existing authorized destination/scope; this audit sent none.

## Work performed

Read-only source inspection and a separate staging browser tab. No product code, taxonomy, camera names, routing, provider settings or runtime changed. No deployment or notification sent. Only this audit document was added.

Tool status: Ponytail full loaded; RTK 0.43.0 callable; QMD status callable but context collection last indexed 4 October; lexical retrieval and corrected Archex lookup failed to return in bounded work and were abandoned. Existing Archex index dated 20 October was not rebuilt. Headroom discovered but unused. Jev evaluator returned 401 expired API key; no judgment claimed. Configured i-have-adhd skill path absent; concise output guidance applied directly.
