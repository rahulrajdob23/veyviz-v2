# UX findings for src/redesign-v2/more/useRecordings.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 0

## [major] Recordings has no way past the first page, and says so without offering one

- area: more lens: scroll-layout
- where: apps/mobile/src/redesign-v2/more/useRecordings.ts:17,26
- what the owner experiences: The owner is told there are more recordings than are shown and given no gesture, button or scroll that reaches them. The list simply ends at fifty and the banner sits there as a dead statement.
- suggested fix: Give `useRecordings` a page cursor exactly as `useNotifications.loadMore` does, and add the same `ListFooterComponent` "Show older" SecondaryButton to RecordingsScreen.tsx:33's FlatList. The API already takes the page argument that line 17 hardcodes.

## [major] Recordings tells the owner more exists and gives no way to reach it

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/useRecordings.ts:26 and more/RecordingsScreen.tsx:33-45
- what the owner experiences: The owner reads "Showing 50 · more not loaded" and there is no button, no gesture and no filter that gets to recording 51. The banner is a statement that the screen is incomplete.
- suggested fix: Add the same footer the sibling screens already use — `state.hasMore ? <SecondaryButton label="Show older" onPress={state.loadMore} disabled={state.refreshing} disabledHint="Still loading" />` (copy the shape from NotificationsScreen.tsx:87-98) and give useRecordings the page counter it needs. Until that exists, suppress the banner rather than print a dead end.
