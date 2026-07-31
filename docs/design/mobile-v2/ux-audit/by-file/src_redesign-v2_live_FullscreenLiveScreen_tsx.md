# UX findings for src/redesign-v2/live/FullscreenLiveScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 0

## [major] The fullscreen viewer's Recordings / Alerts / Details bar has no bottom safe-area inset either

- area: live lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:305
- what the owner experiences: Watching a camera fullscreen, the three actions along the bottom are crowded into the gesture area, so reaching for "Recordings" competes with the system's own swipe-up.
- suggested fix: Read `useSafeAreaInsets()` in FullscreenLiveScreen and apply `paddingBottom: 16 + insets.bottom` to the action bar, and `top: 14 + insets.top` to `topRow` (:265-273) so the exit control is not under the status bar when the overlay goes edge to edge.

## [major] The fullscreen player's location line and clock fail AA over the video

- area: live lens: legibility
- where: apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:129-138, 162-174
- what the owner experiences: Fullscreen on a camera pointed at a bright doorway, the owner can read the camera name but the line telling them which site and zone it is, and the running clock in the corner, both wash out.
- suggested fix: At lines 132 and 167 replace `chrome.color.text2` with the design's literal values — `rgba(255,255,255,0.85)` for the clock (markup line 722) and `rgba(255,255,255,0.75)` for the location (line 719) — and raise the clock from `fontSize.caption` (11) to `fontSize.label` (13); the design specifies 12px, and 11px is the smallest type anywhere in the app sitting on the least predictable backdrop.

## [major] The fullscreen player draws its status pill from the light theme onto a black player

- area: live lens: legibility
- where: apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:158
- what the owner experiences: When the feed is not live — which today is every time, since tiles read "Connecting" — the one badge telling the owner what is wrong appears as a bright cream or pink chip glaring out of an otherwise black fullscreen player. It reads as a rendering glitch rather than a status.
- suggested fix: Wrap the returned tree at line 96 in `<ThemeProvider scheme="dark">` so every shared component this screen mounts resolves the same pinned dark palette `chrome` already uses, and drop the local `buildTheme('dark')` in favour of `useTheme()` inside that provider.
