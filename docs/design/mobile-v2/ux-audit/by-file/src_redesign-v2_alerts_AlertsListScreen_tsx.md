# UX findings for src/redesign-v2/alerts/AlertsListScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 1, major 4, minor 1

## [blocker] Alerts renders all 78 cards inside a plain ScrollView — no virtualization, and "Show older" makes it worse

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:105-165
- what the owner experiences: This tenant has 78 alerts. Every one of those cards — icon box, two pills, four lines of text — is built and kept in memory the moment the tab opens, and pressing "Show older" adds more on top. The list stutters on the first flick and gets worse the further down you go. Scrolling feel is the owner's stated number one priority and this is the single biggest thing working against it.
- suggested fix: Replace the ScrollView with a FlatList: `data={filtered}`, `renderItem` returning `<AlertCard/>`, `keyExtractor={(a) => a.id}`, the subtitle/search/chip rails moved into `ListHeaderComponent`, and the "Show older" button into `ListFooterComponent`. AttentionCentreScreen.tsx:26-54 has the identical defect over the same alert population and needs the same change.

## [major] The 78-alert queue is a ScrollView full of mapped children, not a virtualised list

- area: alerts lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:105-108, 163-165
- what the owner experiences: Opening Alerts builds all seventy-eight cards before it will draw anything, and every one stays in memory. On the F22 that is a visible freeze when the tab opens and a list that judders instead of gliding — on the screen the owner scrolls more than any other.
- suggested fix: Replace the ScrollView with a FlatList: `data={filtered}`, `keyExtractor={(a) => a.id}`, `renderItem` hoisted to a module-level component (not an inline arrow), `initialNumToRender={8}`, `windowSize={7}`, `removeClippedSubviews`, `ItemSeparatorComponent` for the 8px gap. Move the subtitle, the search/Insights/Filter row and both AlertChipRails into `ListHeaderComponent` and the 'Show older' button into `ListFooterComponent` — exactly the shape NotificationsScreen.tsx:81-117 already uses — so nothing ends up nested inside another vertical scroller.

## [major] Pull-to-refresh and 'Try again' both throw away every page the owner loaded with 'Show older'

- area: alerts lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:90, 159 and useAlerts.ts:106-116
- what the owner experiences: Load the older alerts, scroll down, then pull to refresh or hit 'Try again' after a hiccup — the list snaps back to the newest fifty and the reading position is lost. The twenty-eight older alerts have to be fetched again by hand.
- suggested fix: Return `retry: state.reload` from `useAlerts` alongside the page-resetting `reload` (useAlerts.ts:116, copying useNotifications.ts:124), and give AlertsListScreen two props: pass `retry` to ResourceBoundary's `onRetry`, keep the page-1 `reload` only on the RefreshControl.

## [major] With the keyboard up, the first tap on an alert card does nothing but close the keyboard

- area: alerts lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:105-108, 136
- what the owner experiences: After typing a search, the owner taps the alert they were looking for and nothing opens — the keyboard just closes. They have to tap it a second time. And scrolling the results keeps the keyboard covering the bottom half of the list.
- suggested fix: Add `keyboardShouldPersistTaps="handled"` and `keyboardDismissMode="on-drag"` to the list (or to the FlatList that replaces it).

## [major] The Alerts summary line — the first sentence on the tab — renders in Roboto

- area: alerts lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:112-120
- what the owner experiences: "Operational & Suspicious · 0 critical now" is the line the owner reads before anything else on the tab, and it is the only line on the header in a different typeface from the title above it.
- suggested fix: Add `fontFamily: theme.fontFamily.medium` and `fontWeight: theme.fontWeight.medium` to the style object.

## [minor] Every keystroke in the search box re-renders all 78 cards

- area: alerts lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:91, 98-101, 163-165
- what the owner experiences: Typing in the search box lags a character or two behind the thumb, because each letter re-draws every alert card on the screen and every one below it.
- suggested fix: Wrap the row in `React.memo` (`export const AlertCard = React.memo(function AlertCard(...))`) and, once the list is a FlatList, pass a stable `renderItem` so only the mounted window re-renders. `onOpenAlert` is already a stable useCallback in AlertsNavigator.tsx:96, so memo will actually hold.
