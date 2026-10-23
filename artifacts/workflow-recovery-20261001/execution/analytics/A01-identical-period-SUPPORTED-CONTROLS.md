# Existing identical-period capability

The saved matrix A01 requires Alerts/Analytics/Dashboard at identical filters and selected detection-event interval. DA01 asks the literal O1 full-window Dashboard and its explicit incident drilldown. Prior native14 and actual consumer20 remain partial evidence for this exact shared-period requirement.

Read-only source evidence:

| Consumer/path | Supported period inputs |
|---|---|
| Dashboard Hub1319–1370 | Computes current browser minute and local midnight; passes those constants to incident stats/list/link. No incoming URL from/to parser or user-selected incident interval. |
| Analytics page124–134,617,716–725 | Day localmidnight→Date.now, Week rolling7days, Month rolling30days. State initializesDay. No incoming URL from/to parser. Its explicit Alerts link carries this independently computed interval. |
| Global filters store | Site ID/options only; no period state. |
| Dashboard alert-count helper43–83 | Active filter and incident link builders accept explicit from/to/site; existing hook useAlertsStats453+ also forwards from/to. These utilities do not supply a visible Dashboard period selector by themselves. |
| Alerts page / native Alerts API | Supported explicit URL/API from/to with incident view and detection-event time basis; actual literal selected/full native membership is already verified. |
| Analytics queue-breaches API | Accepts explicit from/to/site/floor/camera/rule filters and returns native grouped incident/detection/new/continuing facts. Browser queue query currently uses the page's preset period. |
| Dashboard stats stream fixed-history mode | Accepts fixed history interval for measured-area/site-estimate history. It does not feed the System Incidents count or incident drilldown; using it as a period override would be a false proof. |

The actual boundary receipt confirms why independent current-time computations cannot stand in for identical filters: same start but Dashboard rounded-end3 vs Analytics later-end4 with a source in the gap. A shared frozen browser Date would change the input seam, while Dashboard rounding still cannot express arbitrary O1 endpoints; moving original T/timestamps would violate the golden. None of those are acceptance substitutes.

No currently supported consumer control or URL combination expresses the same literal35second selected interval across all three screens. A separately reviewed additive fixed-period URL input could reuse the existing from/to-capable builders/hooks, with explicit visible interval and strict validation, without a custom date picker or general period framework. This is a capability finding, not an approved implementation or a chosen default timezone/current-period policy. No source edit was made for it.
