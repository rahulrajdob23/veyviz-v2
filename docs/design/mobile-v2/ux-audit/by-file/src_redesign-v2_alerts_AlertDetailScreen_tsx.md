# UX findings for src/redesign-v2/alerts/AlertDetailScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 5

## [major] The alert detail dates the incident with camera-liveness wording

- area: alerts lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:297 (via state/freshness.ts:13,19)
- what the owner experiences: An alert detail reads "Last seen 4 hours ago". The owner cannot tell whether that means the incident happened four hours ago or the camera has been dark for four hours — two opposite conclusions. When the server omits the time it reads "Last seen — unknown", which sounds like an offline camera rather than a missing field.
- suggested fix: Replace `FreshnessLabel` here with a plain Text carrying the design's `Today · 34m` form; keep `FreshnessLabel` for camera liveness where its words are true.

## [major] The alert detail screen labels the time an alert happened as "Last seen"

- area: alerts lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:297
- what the owner experiences: Open a break-in alert and the line under the headline says "Last seen 4 minutes ago" — which sounds like the camera checked in four minutes ago, not that the intrusion happened four minutes ago. When the timestamp is missing it reads "Last seen — unknown" on a screen that is not about a camera at all.
- suggested fix: Replace FreshnessLabel here with the alert's own time. `formatOccurredAt` is already exported from alertProjection.ts:137 and already returns 'Time unknown' rather than a blank; render it in the same text3/caption style, or add a `Today · 4m` formatter matching dc.html:699.

## [major] On the alert detail the picture of what happened sits below four grey text lines instead of leading the screen

- area: alerts lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:284-323
- what the owner experiences: The owner taps an alert to see what happened. Instead they get a badge, a headline and three lines of small grey text, and the actual photograph starts around the middle of the phone — the one thing that answers the question is the last thing they reach.
- suggested fix: Move the `model.hasPreview` block (323-367) above the StatusPill at 284, render it edge-to-edge by taking the 16px `padding` off the ScrollView at 275 and applying it only to the text block below the image, and overlay the tone StatusPill on the image as the design does at dc.html:695.

## [minor] Five lines on the alert detail screen render in Roboto, not Inter

- area: alerts lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:304, :359, :376, :424, :429
- what the owner experiences: On the one screen where the owner decides whether an incident is real, the camera name and every success/failure message are drawn in the phone's default typeface while the headline, the location and the watchlist name beside them are in Inter. Two typefaces, different letterforms and different apparent weight, stacked six lines apart.
- suggested fix: Add `fontFamily: theme.fontFamily.regular` (or `.medium` for :304, matching the camera line on AlertCard.tsx:168) to each of the five style objects.

## [minor] The alert detail screen spaces all eight blocks identically, so nothing groups with anything

- area: alerts lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:275 and 283
- what the owner experiences: The detail screen reads as one evenly spaced list of unrelated lines. The time does not visibly belong to the headline, the camera does not visibly belong to the place, and the buttons are no more separated from the text than the text lines are from each other — so the eye has nowhere to land.
- suggested fix: Replace the single 16px gap at line 283 with explicit spacing: wrap title+time in a View with `gap: theme.spacing.xxs` (4), wrap location+camera in a View with `gap: theme.spacing.xs` (8), and keep `theme.spacing.md` only between those groups, the evidence block and the action row.

## [minor] Pushed screens cannot agree whether their title names the record or names the screen

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:274 (versus live/CameraDetailScreen.tsx:47, home/SiteOverviewScreen.tsx:103, insights/VehicleVisitDetailScreen.tsx:89)
- what the owner experiences: Arriving at a camera, the top of the screen says which camera. Arriving at an alert — often straight from a notification, with no memory of what was tapped — the top of the screen says 'Alert detail', and the owner has to read down the page to find out which alert they are looking at.
- suggested fix: Settle on naming the record. At AlertDetailScreen.tsx:274 pass the alert's own title (`model.title`, already humanised by alertProjection) and at VehicleVisitDetailScreen.tsx:89 pass the plate. The design's overlay header carries a small grey eyebrow above the title for the category (dc.html:1006, 'Vehicles · LNPR' over 'Plate activity') — add that as an optional `eyebrow` prop on the shared back-header from finding 4 so the kind and the record both fit.

## [minor] Alert detail is a flat 16px column, so the title, the time, the place and the camera read as four unrelated paragraphs

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:283-321
- what the owner experiences: Opening an alert, the six facts that together answer "what happened, where, when" are spread evenly down the screen instead of reading as one block. It takes longer to take in than it should, and the evidence image no longer reads as a separate thing.
- suggested fix: Wrap lines 284-321 in their own `<View style={{ gap: theme.spacing.xxs }}>` header group and keep `gap: theme.spacing.md` only between that group, the evidence, and the action row.

## [minor] The alert detail actions render as two unequal pills instead of the design's equal halves

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:381-419
- what the owner experiences: The two main actions on the most-used detail screen sit as mismatched pills bunched to the left with empty space beside them, and the acknowledge control drops onto a second row at an unpredictable width.
- suggested fix: Wrap each button in `<View style={{ flex: 1 }}>` inside the row at line 381 (the same wrapper trick LiveGridScreen.tsx:515 already uses for its tiles), or add an optional `stretch?: boolean` to the two button components.
