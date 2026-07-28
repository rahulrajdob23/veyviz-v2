# UX findings for src/redesign-v2/alerts/AlertsNavigator.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 1, major 1, minor 0

## [blocker] The Alerts screen shows a site picker in its header that does nothing to the alert list

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:52
- what the owner experiences: On the Alerts screen the owner sees "All sites ⌄" at the top, taps it, picks Reception — and the list of alerts does not change by a single row. Nothing tells them it was ignored. They now believe they are looking at Reception's alerts when they are looking at everything. There are also two different site pickers on this one screen (the header one and the one inside Filter) that disagree.
- suggested fix: Either feed the scope in — `useAlerts(toAlertQuery(filters), filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined))` — or stop drawing the control here. Given the design's Alerts header has no scope control at all, the cleaner fix is to make TopBar's ScopeSelector opt-in (a `scope?: boolean` prop on AppShell) and turn it off for Alerts.

## [major] Coming back from an alert detail collapses the list to page one and jumps the scroll position

- area: alerts lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:61-70
- what the owner experiences: Work down the queue, open the fiftieth alert, come back — and the app has thrown away everything past the newest fifty and dropped the owner somewhere else in the list. In a ScrollView the content shrinks under the viewport and the scroll offset is clamped, so the place they were reading is gone.
- suggested fix: Point the focus effect at the non-resetting retry (`state.retry`, once useAlerts exposes it) so returning re-reads the pages already loaded instead of discarding them.
