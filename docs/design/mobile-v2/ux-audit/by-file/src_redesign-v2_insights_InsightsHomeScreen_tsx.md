# UX findings for src/redesign-v2/insights/InsightsHomeScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 7, minor 1

## [major] The Insights "Planned" panels print an internal service name and engineering vocabulary on screen

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:68-77,663-666
- what the owner experiences: The owner opens Insights and is shown two cards written for engineers, naming an internal service, talking about contracts, aggregates and what the phone may or may not compute. It is the exact thing the house rule against upstream service names exists to stop, and it is on a screen the owner reaches from a button on every tab.
- suggested fix: Either delete both panels (the design has neither), or rewrite the two bodies in the owner's words with no service name and no implementation talk — e.g. "Watchlist analytics are not available on the phone yet. Watchlist matches still appear in your Alerts." and "Comparing one site against another is not available on the phone yet."

## [major] The Insights headline card has no way out of it — the design's two actions are missing

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:421-433
- what the owner experiences: Insights tells the owner what changed and then leaves them there. The design's whole point is that the summary hands you straight to the thing that changed — Alerts or Plates. Today they have to close the overlay and go find the tab themselves.
- suggested fix: Add `onReviewAlerts?: () => void` and `onViewPlates?: () => void` to the props, render them as a `flexDirection: 'row', gap: sm` pair of buttons at the foot of the overview Card (line 432), and wire them in InsightsOverlay.tsx to the Alerts and Plates tabs.

## [major] The camera-availability ring is green whatever the number inside it says

- area: plates-insights lens: legibility
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:478-501
- what the owner experiences: If half the cameras are down, the owner still sees a green ring around "50%". The colour — the fastest thing the eye picks up, and the only signal that survives bright sunlight and colour-blindness at that size — is saying "all good" while the digits inside say the opposite. In a security app that is the wrong direction to be wrong in.
- suggested fix: Drive `borderColor` from the figure: `theme.color.healthy` at 100%, `theme.color.warning` when any camera is offline or paused, `theme.color.danger` below a threshold — or set it to `theme.color.border` and let the existing "N offline" line at 518-521 carry the meaning alone.

## [major] The card titled "What changed" never shows a change

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:58
- what the owner experiences: The first and largest card promises the answer to "what changed?" and delivers four current totals. The owner reads a heading that makes a claim the numbers underneath cannot support, so either they misread the totals as deltas or they lose trust in the heading.
- suggested fix: Retitle to what the card actually contains — "Right now" or "This period" — until a previous-window figure exists. Do not invent the delta.

## [major] The Insights overlay is a read-only dead end — the design's four ways out are all missing

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:608
- what the owner experiences: The owner opens Insights, sees that alerts spiked or that a site is down cameras, and the only thing they can do is close it and start navigating from scratch. Insights answers "is anything wrong?" and then refuses to take them to the thing that is wrong.
- suggested fix: Add `onReviewAlerts` / `onViewPlates` props, wire them in InsightsOverlay.tsx to the tab navigator (close the modal, then navigate), and render a SecondaryButton at the foot of the Alert analytics and Number plates cards. No server change needed — both destinations already exist as tabs.

## [major] The camera-availability ring is fully green whatever the percentage says

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:481
- what the owner experiences: On a security app, the biggest coloured shape on the camera card is a solid green ring — and it stays solid green at 20% availability. At a glance the card says "all fine" while the small text inside it says one camera in five is up. The decoration out-shouts the fact, and it out-shouts it in the wrong direction.
- suggested fix: Colour the ring from the value: healthy above ~90%, warning below, danger below ~60%; or draw the proportional arc the design specifies. A one-line `borderColor:` ternary on `cameras.percentage` removes the contradiction immediately.

## [major] The "Planned" panels name an internal service and speak engineering, and they render even when everything else failed

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:75
- what the owner experiences: "Mobile Experience" is the name of one of our own backend services and "a dedicated Watchlist mobile contract" is a ticket description. The owner reads an apology written for a developer. Worse, when analytics fails or the account has no site, the screen shows an error at the top and then two confident cards about features that do not exist — the failure is the smallest thing on screen.
- suggested fix: Rewrite both bodies in owner language with no service name and no "contract"/"aggregates"/"roll-ups" (e.g. "Comparing sites side by side is coming. Today each site is reported on its own."). Move the whole Planned block inside the success branch so it does not sit under an error. Note the design prototype carries the same developer copy (markup 670, 674) — this is a design bug the build inherited, not an invention.

## [minor] The Insights overlay draws its headings in Inter and every caption, label and note in the phone's default font

- area: plates-insights lens: legibility
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:416-417 (plus 120, 149, 196, 233, 300, 376, 519, 549, 555, 640)
- what the owner experiences: On the Insights panel the big figures are in one typeface and the words explaining them are in another. `8` is Inter, `total` under it is Roboto; `94%` is Inter, `12 offline` beside it is Roboto. It reads as two apps glued together, and the Roboto lines are the ones carrying the meaning.
- suggested fix: Add `fontFamily: theme.fontFamily.medium` to `caption` (416) and `theme.fontFamily.regular` to `note` (417), and add the matching family to the ten inline styles listed. Nothing else changes.
