# UX findings for src/redesign-v2/InsightsHomeScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 0

## [major] The Insights window control and the freshness line scroll away; the design pins them

- area: plates-insights lens: scroll-layout
- where: apps/mobile/src/redesign-v2/InsightsHomeScreen.tsx:638, 649-650
- what the owner experiences: Insights is five cards plus two "Planned" panels — a long scroll. Once the owner has scrolled down to Occupancy and wants the same picture over 30 days instead of 7, they have to scroll all the way back to the top to find the switch, and they lose their place. They also cannot see how fresh the numbers are while they are reading them.
- suggested fix: Lift `<WindowControl>` and `<FreshnessLine>` out of the ScrollView so they sit between AppShell's TopBar and the scroller (or give the ScrollView `stickyHeaderIndices={[0]}` with those two wrapped in a single header View).

## [major] The Insights overlay has no pull-to-refresh, so the only way to re-read the numbers is to close it and open it again

- area: plates-insights lens: scroll-layout
- where: apps/mobile/src/redesign-v2/InsightsHomeScreen.tsx:638 (state wired at InsightsOverlay.tsx:79-90)
- what the owner experiences: The overlay prints "Updated 4 min ago" right at the top, which invites a pull-down. Pulling does nothing. The owner watching a busy morning has to dismiss the whole overlay and re-open it to get a newer figure.
- suggested fix: Widen the `state` prop the way LnprListScreen.tsx:91 already does (`& { refreshing?: boolean }`), call `useRefreshControl(state.refreshing, onRetry)` and pass it to the ScrollView. `useAnalytics` already returns `refreshing`.
