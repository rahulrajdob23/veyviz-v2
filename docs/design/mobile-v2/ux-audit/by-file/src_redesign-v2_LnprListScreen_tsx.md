# UX findings for src/redesign-v2/LnprListScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Search field sits in a scroller with no keyboard handling: the keyboard stays up over the results, and the first tap on a result is swallowed

- area: plates-insights lens: scroll-layout
- where: apps/mobile/src/redesign-v2/LnprListScreen.tsx:123-126, 158-163
- what the owner experiences: The owner types a plate, the keyboard covers the bottom half of the matches, and dragging the list up does not put the keyboard away. When they tap the row they wanted, nothing opens — the tap only closed the keyboard — so they have to tap it a second time. It reads as the app ignoring them.
- suggested fix: Add `keyboardDismissMode="on-drag"` and `keyboardShouldPersistTaps="handled"` to the scroller (carry both over when it becomes a FlatList).
