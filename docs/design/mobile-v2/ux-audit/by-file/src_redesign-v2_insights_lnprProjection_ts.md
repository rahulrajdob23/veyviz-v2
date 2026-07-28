# UX findings for src/redesign-v2/insights/lnprProjection.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 0

## [major] Plate and visit times print as a full machine date-and-time with seconds, at 11px

- area: plates-insights lens: legibility
- where: apps/mobile/src/redesign-v2/insights/lnprProjection.ts:82-86
- what the owner experiences: A plate row reads "Entry · 7/28/2026, 3:04:12 PM" squeezed into an 11px grey line, when every other screen in the app says "4 min ago". Seconds are noise, the date repeats on every row, and the one thing the owner scans for — how recent this is — takes the longest to read.
- suggested fix: Reuse `formatIncidentAge` from home/attentionRanking.ts (or lift it to a shared helper) instead of `parsed.toLocaleString()` at line 85, keeping the `'Time unknown'` fallback.

## [major] Every plate row ends in a full locale date-time instead of the compact age the rest of the app uses

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/lnprProjection.ts:85
- what the owner experiences: Every row's last line reads "Entry · 28/07/2026, 15:04:12". All five rows end in the same twenty-character string differing in two digits, so the owner cannot see which read is recent without reading each one — and the line wraps on a narrow phone. The Alerts tab shows `12m` for the same kind of fact, so the two tabs disagree about how time is written.
- suggested fix: Import `formatAlertAge` from alerts/alertProjection.ts for the list row and the history rows, and keep `formatLnprOccurredAt` for the detail screen's header and the screen-reader label — exactly the split alertProjection.ts:150-153 already describes.
