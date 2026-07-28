# UX findings for src/redesign-v2/live/CameraDetailScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 0

## [major] Camera detail has no pull-to-refresh, though it is the screen showing camera health and last-frame freshness

- area: live lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx:48
- what the owner experiences: Open a camera, see "Last frame — 4 minutes ago", and there is no way to ask for a newer answer except backing out of the screen and coming in again. Pulling down is the one gesture a person tries without being taught, and here it does nothing.
- suggested fix: In CameraDetailScreen add `const refreshControl = useRefreshControl(state.refreshing, state.reload);` and pass `refreshControl={refreshControl}` to the ScrollView at :48.

## [major] On Camera detail the card labels are larger and darker than the values they label

- area: live lens: legibility
- where: apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx:213-222
- what the owner experiences: On the two cards that answer "is this camera working" and "when did we last see a picture", the word "Status" and the words "Last frame" shout louder than the answers. The owner's eye lands on the question, not the fact.
- suggested fix: At CameraDetailScreen.tsx:213-221 drop the labels to `fontSize.caption` (11) `fontFamily.semibold`, and give FreshnessLabel an optional `emphasis` prop (or render `formatFreshness` inline here) at `fontSize.section` (17) `fontFamily.bold` `color: theme.color.text`. Do the same for the Status card's label at lines 191-199.
