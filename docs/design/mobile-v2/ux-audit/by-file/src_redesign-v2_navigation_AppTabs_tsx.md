# UX findings for src/redesign-v2/navigation/AppTabs.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 0, minor 3

## [minor] The five tab labels are the only text in the app that is not Inter — they render Roboto Medium at 10px

- area: design-system lens: legibility
- where: apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:36-49 (and navigation/RootNavigator.tsx:36)
- what the owner experiences: The one strip of text that is on screen no matter which tab the owner is in — Home, Live, Alerts, Plates, More — is set in a different typeface and a size smaller than anything else in the app. It reads as chrome borrowed from another product sitting under a Veyviz screen.
- suggested fix: Add `tabBarLabelStyle: { fontFamily: theme.fontFamily.semibold, fontSize: theme.fontSize.caption, lineHeight: theme.lineHeight.caption }` to the screenOptions object in AppTabs.tsx. That single line gives 11px Inter SemiBold, exactly the design's value.

## [minor] Plates shows a car icon; the design draws a number plate — and its own shape is already in the repo, unused

- area: design-system lens: legibility
- where: apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:46-48 and navigation/routes.ts:51-57
- what the owner experiences: The Plates tab is labelled with a car. The feature is number-plate reading, not vehicles — a car icon points the owner at the wrong noun, and at a glance in sunlight the icon is what is read first, not the 10px word under it.
- suggested fix: Replace the MaterialIcons element in AppTabs.tsx:47 with `<Icon color={color} name={route.name.toLowerCase()} size={size} />` (importing Icon from design-system/components) and delete the TAB_ICONS table at routes.ts:51-57. The five names already match icons.ts keys one-for-one.

## [minor] The tab bar — the one piece of chrome on every screen — uses Material Icons glyphs and the phone's system font while the rest of the app is Inter, and the design's own five tab shapes already sit unused in this repo

- area: design-system lens: hierarchy
- where: apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:46-48
- what the owner experiences: The strip along the bottom of every screen is drawn in a different icon style and a different typeface from everything above it — filled Material glyphs and Roboto text under thin outlined icons and Inter. It reads as a different app's navigation bolted on.
- suggested fix: Replace the MaterialIcons element at AppTabs.tsx:47 with `<Icon name={TAB_ICONS[route.name]} size={size} color={color} />` and change routes.ts:51-57 to the design names (`home`, `live`, `alerts`, `plates`, `more`). Add `tabBarLabelStyle: { fontFamily: theme.fontFamily.semibold, fontSize: 11 }` to screenOptions. No native rebuild is needed — react-native-svg is already imported by Icon.tsx:3.
