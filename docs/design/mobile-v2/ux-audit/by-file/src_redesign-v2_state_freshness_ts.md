# UX findings for src/redesign-v2/state/freshness.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] One instant is written six different ways, and "we don't know when" is written four different ways

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/state/freshness.ts:9-21 (plus home/attentionRanking.ts:79-90, alerts/alertProjection.ts:137-141 and :156-168, insights/lnprProjection.ts:82-86, more/recordingProjection.ts:69)
- what the owner experiences: The same event, opened three ways, is dated three ways. On Home it says '4 min ago'; tap it and the Alerts card says '4m'; open it and the detail screen says 'Last seen 4 minutes ago'; a plate or a recording from the same minute says '28/07/2026, 21:04:37'. Nothing on screen tells the owner these are the same moment, and the app never sounds like one product.
- suggested fix: Keep two forms and no more, in one module (state/freshness.ts): a compact `age()` — 'now', '4m', '2h', '3d' — for every list row and card, and a `whenExact()` — 'Today · 21:04', 'Yesterday · 21:04', '26 Jul · 21:04', never seconds — for detail headers and screen-reader labels. One missing-value word, 'Time unknown', for both. Then delete formatIncidentAge, formatAlertAge, formatOccurredAt, formatFreshness's phrasing, and the three `toLocaleString()` calls, and point all six call sites at the pair. Keep the words 'Last seen' ONLY where the subject is a camera's liveness.
