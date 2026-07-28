# UX findings for src/redesign-v2/design-system/components/ResourceBoundary.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 2, major 3, minor 0

## [blocker] Notifications, Recordings and Reports lists have no bounded height, so they cannot scroll and virtualisation never engages

- area: more lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:96 (with NotificationsScreen.tsx:46,71,81 / RecordingsScreen.tsx:25,26,33 / ReportsScreen.tsx:43,44,81)
- what the owner experiences: On the Notifications, Recordings and Reports screens the owner sees the rows that fit on the first screenful and cannot swipe to reach anything below them. The bottom of the list is drawn off the edge of the phone. Because the list also believes it is as tall as its content, every single row is built up front, which is exactly the stutter the owner complained about.
- suggested fix: Add an optional `containerStyle?: StyleProp<ViewStyle>` prop to ResourceBoundary and spread it onto the ready-state View at ResourceBoundary.tsx:96, then pass `containerStyle={{ flex: 1 }}` from NotificationsScreen.tsx:71, RecordingsScreen.tsx:26 and ReportsScreen.tsx:44. Do NOT change the View's default: AlertDetailScreen.tsx:276 and InsightsHomeScreen.tsx:651 render the same boundary inside a ScrollView, where auto height is correct.

## [blocker] Notifications, Recordings and Reports put a FlatList inside an unflexed View, so the list has no bounded height

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:96 (consumed by more/NotificationsScreen.tsx:81, more/RecordingsScreen.tsx:33, more/ReportsScreen.tsx:81)
- what the owner experiences: The owner opens Notifications, Recordings or Reports, sees the first screenful, and cannot get to anything below it. The 'Show older' button at the foot of Notifications is off the bottom of the screen and unreachable.
- suggested fix: Add `flex: 1` to the wrapper View at ResourceBoundary.tsx:96 (or, narrower and safer for the other 11 call sites, accept a `style` prop and pass `{ flex: 1 }` from the three More list screens). Note AlertsListScreen is unaffected only because its boundary sits inside a ScrollView (AlertsListScreen.tsx:105) — these three do not.

## [major] Every empty state in the app wears a green tick, including the ones that are failures

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:54 (with design-system/components/EmptyState.tsx:21)
- what the owner experiences: For this account there are five cameras and 78 alerts, so 'No cameras yet' is a fault — and the app draws a green tick over it, the same mark it draws over 'Everything looks normal.' A screen that has failed and a screen that is genuinely calm are indistinguishable at a glance, in a product whose whole job is telling those two apart.
- suggested fix: Give ResourceBoundary an `emptyIcon`/`emptyTone` pair defaulting to the green `check` (icons.ts:146 — the design shape, not Material's check-circle) and pass a neutral shape and `theme.color.text3` from the callers where nothing being there is not good news: LiveGridScreen.tsx:455, RecordingsScreen.tsx:28, LnprListScreen.tsx:203, AlertDetailScreen.tsx:278. Reserve the green tick for the true all-clear (AttentionCentreScreen.tsx:29, AlertsListScreen.tsx:157). While there, settle one grammar for the titles: noun phrase, no full stop.

## [major] Every list says "there is more" the same way, but only three of six offer a way to reach it

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:113-125
- what the owner experiences: The app tells the owner, in identical words, that it is holding something back — and on half the screens that sentence is a dead end with no button under it. Learning that 'more not loaded' means 'press Show older' on Alerts makes it worse on Recordings, where the same sentence means 'you cannot get there'.
- suggested fix: Move the button next to the sentence that raises it: give ResourceBoundary optional `hasMore`/`onLoadMore`/`loadingMore` props and render the 'Show older' SecondaryButton immediately under the banner at ResourceBoundary.tsx:125. Then delete the three hand-rolled footers, and give useRecordings.ts and the Attention Centre the page cursor useNotifications.ts:69 already implements. One shape, one place, and a screen physically cannot ship the sentence without the button again.

## [major] ResourceBoundary hands its children a zero-flex box, so any FlatList inside it loses its scroll viewport and mounts every row

- area: design-system lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:96
- what the owner experiences: The camera tree only behaves because this tenant has five cameras and four zones. Add a second site and the rows past the bottom of the screen become unreachable — the list will not scroll, because as far as the app is concerned it is already showing everything. Every row is also built up front, so the first paint gets slower with every camera added.
- suggested fix: Give ResourceBoundary an opt-in fill: add a `fill?: boolean` (or a `style` passthrough) prop and render `<View style={{ flex: fill ? 1 : undefined, gap: theme.spacing.xs }}>`. Pass `fill` from LiveGridScreen.tsx:453. Do not make `flex: 1` unconditional — Home and Alerts render the boundary inside a ScrollView content container, where `flex: 1` would collapse it to zero height.
