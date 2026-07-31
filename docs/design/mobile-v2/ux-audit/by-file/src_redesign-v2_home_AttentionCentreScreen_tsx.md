# UX findings for src/redesign-v2/home/AttentionCentreScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 0

## [major] Attention Centre renders every row in a plain ScrollView — no virtualisation anywhere in the Home area

- area: home lens: scroll-layout
- where: apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:26,52-54
- what the owner experiences: The one screen that exists to show everything wrong across the business builds all fifty cards before it draws a single pixel. The tap from "See everything needing attention" hangs, and the flick down it lands on judders instead of gliding.
- suggested fix: Swap the ScrollView + map for a FlatList, using the shape already proven in this repo at more/NotificationsScreen.tsx:81-99: `data={model.attention}`, `keyExtractor={(item) => item.id}`, `contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}`, and hoist renderItem out of the JSX so it is not rebuilt on every parent render. AttentionCard is fixed-height per tone, so `initialNumToRender={8}` is enough; skip getItemLayout until the detail line proves it wraps.

## [major] Pull-to-refresh exists on Portfolio Home and on none of the other three Home screens

- area: home lens: scroll-layout
- where: apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:26; SiteOverviewScreen.tsx:104; BusinessOverviewScreen.tsx:74
- what the owner experiences: Standing in front of a site, the owner opens that site's page and pulls down to see whether anything has changed. Nothing happens. The gesture that works on Home is dead on the three screens underneath it, which reads as the app being frozen rather than as a missing feature.
- suggested fix: Three one-line additions: change each screen's `state` prop type to `ResourceState<HomeModel> & { refreshing?: boolean }`, call `const refreshControl = useRefreshControl(state.refreshing, onRetry)`, and pass `refreshControl={refreshControl}` to the ScrollView — exactly what PortfolioHomeScreen.tsx:91,112 already does.

## [major] "See everything needing attention" opens a screen that silently shows 50 of 78, and a code comment claims otherwise

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:52-54
- what the owner experiences: The owner taps a link that promises everything, lands on a screen titled "Needs your attention", scrolls to the bottom of 50 cards and concludes they have seen the lot. Twenty-eight alerts are invisible with nothing on screen admitting it.
- suggested fix: When `capped.alerts` is true, render a footer line under the last card — "Showing the 50 most recent. Open Alerts for the full list." — as a Pressable that cross-navigates to the Alerts tab. `capped` is already computed in HomeNavigator.tsx:144-151; surface it on HomeModel.
