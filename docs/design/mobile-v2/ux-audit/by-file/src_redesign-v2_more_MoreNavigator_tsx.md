# UX findings for src/redesign-v2/more/MoreNavigator.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 0

## [major] The app ships three different page headers, and the one shape the design uses on every pushed screen is implemented nowhere

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/more/MoreNavigator.tsx:42-47 (plus design-system/components/TopBar.tsx:32-54 and home/components/HomeHeader.tsx:61-72)
- what the owner experiences: Going from Alerts into an alert, then to More and into Settings, the top of the screen changes shape, colour, height and back-button style twice. Two of the three headers carry a business/site switcher and an account button; the third carries neither, so on the whole More tab there is no way to see or change which site you are looking at. It reads as three apps stitched together.
- suggested fix: Build the design's one overlay header as a variant of TopBar — when `onBack` is supplied, render only the 40x40 filled back tile, a 16-17px bold title and an optional trailing text action, and skip the scope/account row entirely (TopBar.tsx:32-48). Then set `headerShown: false` in MoreNavigator.tsx:43 and wrap its seven screens in AppShell so they get the same shape. Leave HomeHeader as it is — it matches the design's Home.

## [major] The More tab wears a completely different header from the rest of the app

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/more/MoreNavigator.tsx:42-76
- what the owner experiences: Tap More and the title bar changes height, the typeface changes to the phone's system font, the back arrow becomes the platform's rather than the app's, and the scope picker vanishes. Recordings, Reports, Notifications, Settings and Help all sit behind that seam. It reads as a different app bolted on.
- suggested fix: Set `screenOptions={{ headerShown: false }}` on MoreNavigator.tsx:43 and wrap each of the six screens in `<AppShell title=… onBack=…>` the way Alerts and Live already do. MoreHubScreen.tsx:78 then needs `<AppShell title="More">` around its ScrollView.

## [major] The stack header title on all seven More screens has no fontFamily either, so the largest word on each screen is Roboto

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/MoreNavigator.tsx:46
- what the owner experiences: The one word that tells the owner which screen they are on is in a different typeface from the content underneath it, on every screen in this tab.
- suggested fix: `headerTitleStyle: { color: theme.color.text, fontFamily: theme.fontFamily.bold, fontSize: theme.fontSize.section }` — the design's overlay headers are `font:700 16px Inter` (prototype 917, 936, 958), and `fontSize.section` is 17, the nearest token.
