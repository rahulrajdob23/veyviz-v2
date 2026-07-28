# UX audit — alerts

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 0, major 15, minor 4

## [major] The 78-alert queue is a ScrollView full of mapped children, not a virtualised list

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:105-108, 163-165
- what the owner experiences: Opening Alerts builds all seventy-eight cards before it will draw anything, and every one stays in memory. On the F22 that is a visible freeze when the tab opens and a list that judders instead of gliding — on the screen the owner scrolls more than any other.
- fix: Replace the ScrollView with a FlatList: `data={filtered}`, `keyExtractor={(a) => a.id}`, `renderItem` hoisted to a module-level component (not an inline arrow), `initialNumToRender={8}`, `windowSize={7}`, `removeClippedSubviews`, `ItemSeparatorComponent` for the 8px gap. Move the subtitle, the search/Insights/Filter row and both AlertChipRails into `ListHeaderComponent` and the 'Show older' button into `ListFooterComponent` — exactly the shape NotificationsScreen.tsx:81-117 already uses — so nothing ends up nested inside another vertical scroller.

## [major] Pull-to-refresh and 'Try again' both throw away every page the owner loaded with 'Show older'

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:90, 159 and useAlerts.ts:106-116
- what the owner experiences: Load the older alerts, scroll down, then pull to refresh or hit 'Try again' after a hiccup — the list snaps back to the newest fifty and the reading position is lost. The twenty-eight older alerts have to be fetched again by hand.
- fix: Return `retry: state.reload` from `useAlerts` alongside the page-resetting `reload` (useAlerts.ts:116, copying useNotifications.ts:124), and give AlertsListScreen two props: pass `retry` to ResourceBoundary's `onRetry`, keep the page-1 `reload` only on the RefreshControl.

## [major] Coming back from an alert detail collapses the list to page one and jumps the scroll position

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:61-70
- what the owner experiences: Work down the queue, open the fiftieth alert, come back — and the app has thrown away everything past the newest fifty and dropped the owner somewhere else in the list. In a ScrollView the content shrinks under the viewport and the scroll offset is clamped, so the place they were reading is gone.
- fix: Point the focus effect at the non-resetting retry (`state.retry`, once useAlerts exposes it) so returning re-reads the pages already loaded instead of discarding them.

## [major] With the keyboard up, the first tap on an alert card does nothing but close the keyboard

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:105-108, 136
- what the owner experiences: After typing a search, the owner taps the alert they were looking for and nothing opens — the keyboard just closes. They have to tap it a second time. And scrolling the results keeps the keyboard covering the bottom half of the list.
- fix: Add `keyboardShouldPersistTaps="handled"` and `keyboardDismissMode="on-drag"` to the list (or to the FlatList that replaces it).

## [major] The evidence viewer has no scroll container, so rotating the phone cuts off the media and its buttons

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:128, 164, 280
- what the owner experiences: Turning the phone sideways to get a better look at the evidence — the natural thing to do — clips the picture and hides the buttons that switch between the still and the video, with no scroll to get them back.
- fix: Either lock this route to portrait, or wrap the body in a ScrollView, or size the media frame from the available height (`flex: 1` on the body with the frame constrained by `maxHeight`) instead of from width alone.

## [major] The Alerts summary line — the first sentence on the tab — renders in Roboto

- lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:112-120
- what the owner experiences: "Operational & Suspicious · 0 critical now" is the line the owner reads before anything else on the tab, and it is the only line on the header in a different typeface from the title above it.
- fix: Add `fontFamily: theme.fontFamily.medium` and `fontWeight: theme.fontWeight.medium` to the style object.

## [major] The location line over evidence media fails contrast against a bright still

- lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:308-332 (via design-system/components/HumanLocationLabel.tsx:22)
- what the owner experiences: On a daylight camera — a loading bay, a forecourt, a gate — the site and zone printed over the evidence photo grey out and become unreadable in exactly the sunlight where a security app gets used. The token contrast checker cannot catch it because it only compares flat colour pairs, never text over a photo.
- fix: Inside the media scrim use `theme.color.text` for the location line too (the scrim already guarantees a dark backdrop), or raise the scrim under the caption strip to a solid `rgba(0,0,0,0.8)` band.

## [major] The alert detail dates the incident with camera-liveness wording

- lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:297 (via state/freshness.ts:13,19)
- what the owner experiences: An alert detail reads "Last seen 4 hours ago". The owner cannot tell whether that means the incident happened four hours ago or the camera has been dark for four hours — two opposite conclusions. When the server omits the time it reads "Last seen — unknown", which sounds like an offline camera rather than a missing field.
- fix: Replace `FreshnessLabel` here with a plain Text carrying the design's `Today · 34m` form; keep `FreshnessLabel` for camera liveness where its words are true.

## [major] Critical and High are drawn in one identical red while the header counts only Critical

- lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/alertFilters.ts:58-64, components/AlertCard.tsx:19-20, AlertsNavigator.tsx:92-94
- what the owner experiences: This tenant has 77 high and 0 critical. The header therefore reads "0 critical now" above a screen of 77 identically red pills with the identical warning glyph. The one number the owner is meant to triage on contradicts the colour of everything under it, and the two severities cannot be told apart by anything except reading the word.
- fix: Add the design's distinct high-severity orange as a palette token (`#E4632B`, prototype line 1267) and give `high` its own tone; or, at minimum, give high a different `icon` in SEVERITY_PRESENTATION so shape separates it from critical.

## [major] Nothing caps text scaling; the evidence caption swallows the evidence

- lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:278-286 and :308-332, :420-455
- what the owner experiences: An owner who has enlarged their phone's text — the owner most likely to have set it, and the one who most needs to see the picture — gets an evidence photo more than half covered by its own caption, and the "no evidence" message cut off mid-sentence.
- fix: Set `maxFontSizeMultiplier={1.4}` on the two caption Texts (:320, and inside HumanLocationLabel) and on MediaPlaceholder's label at :443, and let the frame grow with `minHeight` instead of a hard `aspectRatio` when the caption exceeds a third of it.

## [major] Critical and High are the identical red in the chips and on every card, so the top severity cannot be told from the second

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/alertFilters.ts:58-64 and components/AlertCard.tsx:19-20
- what the owner experiences: Two chips sitting side by side in the severity rail are the same shade of red with the same border, and on this tenant 77 of 78 alerts are High — so the whole queue is one flat red. Nothing on the screen would look different if a genuine Critical arrived tomorrow.
- fix: Add a `dangerHigh` / `dangerHighSoft` pair to the palette in design-system/tokens.ts (the design's #E4632B, darkened the same way the other light accents already were per the note at tokens.ts:72-79), extend ChipTone and StatusTone with it, and map `high` to it in both alertFilters.ts:61 and AlertCard.tsx:20 — also swapping High's icon off 'error' so the two differ even in greyscale.

## [major] The alert detail screen labels the time an alert happened as "Last seen"

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:297
- what the owner experiences: Open a break-in alert and the line under the headline says "Last seen 4 minutes ago" — which sounds like the camera checked in four minutes ago, not that the intrusion happened four minutes ago. When the timestamp is missing it reads "Last seen — unknown" on a screen that is not about a camera at all.
- fix: Replace FreshnessLabel here with the alert's own time. `formatOccurredAt` is already exported from alertProjection.ts:137 and already returns 'Time unknown' rather than a blank; render it in the same text3/caption style, or add a `Today · 4m` formatter matching dc.html:699.

## [major] On the alert detail the picture of what happened sits below four grey text lines instead of leading the screen

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:284-323
- what the owner experiences: The owner taps an alert to see what happened. Instead they get a badge, a headline and three lines of small grey text, and the actual photograph starts around the middle of the phone — the one thing that answers the question is the last thing they reach.
- fix: Move the `model.hasPreview` block (323-367) above the StatusPill at 284, render it edge-to-edge by taking the 16px `padding` off the ScrollView at 275 and applying it only to the text block below the image, and overlay the tone StatusPill on the image as the design does at dc.html:695.

## [major] "Showing 50 · more not loaded" — the server sent the denominator and the app threw it away

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/useAlerts.ts:79,92 and design-system/components/ResourceBoundary.tsx:123
- what the owner experiences: The banner above the queue says "Showing 50 · more not loaded" when the server has already told the phone there are 78. The owner cannot tell whether "more" is three alerts or three hundred, so they cannot judge whether pressing "Show older" is worth it.
- fix: Add `total?: number | null` to the truncation shape in resourceState.ts:19 and 31, pass `total` through at useAlerts.ts:92, and in ResourceBoundary.tsx:113-125 render `Showing 50 of 78` when the total is known, falling back to the current wording when it is not.

## [major] The card's watchlist match is drawn on screen but left out of what a screen reader says

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx:76-85 vs 151-162
- what the owner experiences: A sighted owner sees which person was matched at the gate. An owner using TalkBack hears the severity, the headline, the camera, the place, the time and the status, and never hears the name — the single most important thing on that card.
- fix: Insert the matched-person string into the label array at AlertCard.tsx:79, e.g. `alert.isWatchlistMatch && alert.watchlistPersonName ? `Matched: ${alert.watchlistPersonName}` : null`, before the camera name so the spoken order matches the visual order. (The match score stays withheld, as it already is.)

## [minor] Every keystroke in the search box re-renders all 78 cards

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:91, 98-101, 163-165
- what the owner experiences: Typing in the search box lags a character or two behind the thumb, because each letter re-draws every alert card on the screen and every one below it.
- fix: Wrap the row in `React.memo` (`export const AlertCard = React.memo(function AlertCard(...))`) and, once the list is a FlatList, pass a stable `renderItem` so only the mounted window re-renders. `onOpenAlert` is already a stable useCallback in AlertsNavigator.tsx:96, so memo will actually hold.

## [minor] Five lines on the alert detail screen render in Roboto, not Inter

- lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:304, :359, :376, :424, :429
- what the owner experiences: On the one screen where the owner decides whether an incident is real, the camera name and every success/failure message are drawn in the phone's default typeface while the headline, the location and the watchlist name beside them are in Inter. Two typefaces, different letterforms and different apparent weight, stacked six lines apart.
- fix: Add `fontFamily: theme.fontFamily.regular` (or `.medium` for :304, matching the camera line on AlertCard.tsx:168) to each of the five style objects.

## [minor] The screen title and every card title are the same size and weight, so nothing is the top of the page

- lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:61 and apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx:145
- what the owner experiences: Scrolling a queue of 78 alerts, the page heading is indistinguishable from row 1's headline. There is no typographic anchor — the eye has nothing to return to when the list moves, which is exactly the "tell one thing from another at a glance" the owner named.
- fix: Draw the Alerts title at `theme.fontSize.title` (22) per the design, and drop AlertCard's title to `theme.fontSize.body` (15) so title > summary > card headline is a real three-step ladder.

## [minor] The alert detail screen spaces all eight blocks identically, so nothing groups with anything

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:275 and 283
- what the owner experiences: The detail screen reads as one evenly spaced list of unrelated lines. The time does not visibly belong to the headline, the camera does not visibly belong to the place, and the buttons are no more separated from the text than the text lines are from each other — so the eye has nowhere to land.
- fix: Replace the single 16px gap at line 283 with explicit spacing: wrap title+time in a View with `gap: theme.spacing.xxs` (4), wrap location+camera in a View with `gap: theme.spacing.xs` (8), and keep `theme.spacing.md` only between those groups, the evidence block and the action row.
