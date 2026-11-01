# Watchlist activity design brief — 25 October 2026

Preserved from [Specify watchlist tab UI and UX](codex://threads/01a17380-edcb-7de1-8cbf-ab70f0606c70) during 1 November consolidation. Original assignment was read-only: this is a mobile design brief, not an implemented screen or a new navigation decision. Existing watchlist-management and biometric security boundaries remain unchanged. No sample content becomes real data.

Design a complete mobile UI/UX screen for Veyviz called “Watchlist”.

PRODUCT CONTEXT
Veyviz is a mobile video-surveillance product used by authorized staff to monitor one business workspace, its sites, and its security cameras. Cameras and AI can generate alerts when someone on a people watchlist is detected.

In this screen, “Watchlist” means a feed of those detection alerts. It is an operational activity feed: help the user understand who was reportedly seen, where and when, and open the related alert. It is NOT a directory of people and NOT a screen for adding, editing, searching, or deleting watchlist profiles.

TARGET
Design a native mobile screen for a narrow Android phone, around 384dp wide. Support light and dark themes, safe areas, large system text, screen readers, and one-handed use. Use responsive spacing and scrolling; do not assume a large phone.

Design this as a dedicated Watchlist destination, but keep the screen independent of the app’s global navigation. Do not redesign or replace the existing navigation.

VISUAL DIRECTION
Use a polished, calm, operational interface suited to security staff working quickly:
- Clear hierarchy, restrained color, readable contrast, and comfortable touch targets.
- Reuse Veyviz’s established mobile visual language: theme-based colors, rounded cards, clear status pills, familiar iconography, and consistent typography.
- Use color as a secondary signal. Pair status and severity colors with words and icons.
- Avoid alarmist decoration, excessive gradients, dense dashboards, decorative charts, and unsupported brand colors.
- Keep the screen compact enough to scan while preserving readable text and accessible controls.

SCREEN STRUCTURE

1. Header
- Screen title: “Watchlist”.
- Brief subtitle explaining the feed, such as “People detected by your cameras”.
- Show the active site/workspace scope when available. Support “All sites” and a selected site.
- Include a filter button with a visible active-filter indicator.
- If the design includes a refresh affordance, make it clear and accessible.

2. Summary
- A compact summary may show the number of matching alerts currently represented by the loaded data, but only when that count is known.
- Never show a guessed count or imply a loaded page is the total number of matches.
- Do not add severity charts or fabricated statistics.

3. Search and filters
- Search by human-readable person name, camera name, or location in the data already loaded.
- Do not imply that search scans every camera, all history, or an entire watchlist registry.
- Provide a filter sheet or panel with practical controls:
  - Site
  - Date/time range
  - Alert status, if available
  - Severity, if available
  - Camera, if available
- Show applied filters as removable chips or another clear summary.
- Provide “Clear filters”.
- Make filter state and the resulting narrowed feed understandable.

4. Match activity feed
Show only genuine watchlist-match alert records. Each card should be quickly scannable and tappable. When available, show:
- Person’s display name, clearly introduced as a reported match (for example, “Matched: Jordan Casey”).
- Alert severity and status using text plus a visual indicator.
- Camera’s human-readable name.
- Site and location, such as zone or floor, when available.
- Relative time for quick scanning; show exact time in the alert detail.
- An evidence-availability indicator when a preview or clip exists.
- A clear affordance that opens the related alert.

Do not show:
- Reference face/profile photos or face thumbnails.
- Similarity/confidence scores, match thresholds, biometric identifiers, or inferred match certainty.
- Raw IDs, machine keys, internal field names, or direct storage/CDN/media URLs.
- Made-up names, locations, counts, camera records, or evidence.
- A claim that a match is confirmed identity. Use neutral wording such as “Watchlist match alert” or “Matched: [display name]”.

If no person name, camera name, or location is available, omit it or use a clear unavailable label. Never substitute a raw identifier.

5. Alert detail behavior
Tapping a card opens the existing alert-detail experience, or a visually consistent detail screen if a standalone prototype is required. Include only data that the alert can actually supply:
- Person display name, when available.
- Severity, status, and exact event time.
- Camera and human-readable site/location.
- Preview or clip only when available and authorized.
- Acknowledge action only when the user has permission; otherwise show the status without a disabled-looking or misleading action.
- If evidence is unavailable, say so plainly.

Do not create profile-management actions from the alert detail. Do not imply that opening or acknowledging an alert edits the watchlist registry.

STATES TO DESIGN
Provide a coherent design for each state:

- Initial loading: restrained skeleton cards and header placeholders.
- Loaded feed: realistic sample match alerts, clearly marked as sample content if this is a prototype.
- Empty feed: explain that no watchlist matches are available for the current scope/time. Do not make it look like the feature is unbuilt.
- No filter results: say no matches fit the selected filters and offer a clear reset action.
- Refreshing: preserve visible rows while indicating refresh progress.
- Stale data: keep existing rows visible and show that they may be out of date.
- Offline: explain that current data cannot be refreshed; preserve cached rows if present.
- Error: plain-language explanation with a retry action.
- Permission denied: explain that access is unavailable. Do not show profile data or offer a retry that cannot resolve a permission refusal.
- Session expired / sign-in required: provide a clear route back to sign-in.
- Partial or capped results: say more results may exist or that only part of the feed is loaded. Never label a page count as a total.

INTERACTION AND ACCESSIBILITY
- Use large, clear tap targets and visible focus/pressed states.
- Ensure cards, filters, chips, close controls, and actions have accessible names.
- Screen-reader order should match visual order: severity/status, person, camera, location, time, evidence.
- Do not rely on color alone.
- Support large text without clipping essential names, labels, or controls.
- Keep the filter sheet dismissible and easy to reset.
- Keep the user’s active site scope visible so a narrow feed is not mistaken for a broken feed.
- Make loading, refreshing, errors, and permission states understandable without relying on animation.

DATA AND TRUST RULES
Treat every displayed value as server-provided or explicitly labeled sample content. Unknown values remain unknown; do not turn them into zero or invent substitutes. Use only human-readable names and locations. The feed is scoped to the signed-in user’s active Veyviz workspace and permitted sites.

DELIVERABLE
Produce:
1. The complete Watchlist mobile screen design.
2. The filter interaction.
3. The alert-detail destination or a detail-state mock.
4. The required loading, empty, filtered-empty, stale, offline, denied, error, and partial-data states.
5. A short interaction walkthrough covering: open Watchlist, change site, apply a date filter, open a match alert, and return to the feed.

Keep the design focused on trustworthy watchlist-match triage. Do not add a people registry, face gallery, forensic search, analytics dashboard, or new backend capabilities.

