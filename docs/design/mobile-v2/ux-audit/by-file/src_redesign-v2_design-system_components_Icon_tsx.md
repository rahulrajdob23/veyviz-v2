# UX findings for src/redesign-v2/design-system/components/Icon.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] The same status pill draws Veyviz's own shapes on one screen and Google's Material glyphs on the next

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/Icon.tsx:29-32
- what the owner experiences: Two different sets of drawings for the same things, sometimes in the same row. The camera pill on the site page and the camera pill on the camera page are different pictures of the same state, with different stroke weights and different fills, so they do not read as the same badge — and the marks the app was designed around are sitting in the repo unused.
- suggested fix: Do the swap at the source tables, not screen by screen: cameraDetailProjection.ts:134-137 → 'live'/'camera-unavailable'/'attention'/'help'; previewPolicy.ts:47-69 → 'camera-unavailable'/'play'/'attention'; ResourceBoundary.tsx:54 → 'check'; TopBar.tsx:44,53 → 'person'/'back'; routes.ts:51-57 → the five design names, and change AppTabs.tsx:47 to `<Icon>`. Every one of those keys already exists in icons.ts and react-native-svg is already imported by Icon.tsx:3, so no native rebuild is needed. Then delete the Material fallback at Icon.tsx:29-32 so the split cannot return.
