# UX findings for src/redesign-v2/live/components/CameraPreviewCard.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 1

## [major] The camera name and location on a live tile fail AA over the video they sit on

- area: live lens: legibility
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:128-141, 147-164
- what the owner experiences: On a sunlit or pale camera view, the label that says which camera you are looking at goes soft-grey-on-grey, and the site/zone line under it effectively disappears. In a car park or a white-walled corridor the owner cannot tell one tile from another without tapping it.
- suggested fix: Use the design's treatment at CameraPreviewCard.tsx:132: replace the flat `theme.color.scrim` fill with the prototype's gradient `linear-gradient(transparent, rgba(0,0,0,.72))` (expo-linear-gradient, already a transitive Expo dep) and draw both lines in `#FFFFFF` / `rgba(255,255,255,0.85)` rather than dark-theme `text`/`text2`. That is the prototype's own spec at markup line 358 and clears 9:1.

## [major] A camera's name is truncated to one line at 15px on a tile the design sizes at 12px

- area: live lens: legibility
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:151-160
- what the owner experiences: Cameras named for where they point — "Gate Entrance North", "Reception Desk Front" — cut off at exactly the word that tells them apart, so two tiles in the same zone read identically. This is the primary place an owner identifies a camera.
- suggested fix: Drop the name to `theme.fontSize.label` (13) at line 155 — still one step above the design's 12px — or set `adjustsFontSizeToFit` with `minimumFontScale={0.85}` so a long name shrinks rather than losing its tail.

## [major] On every tile without video the location caption is 2.35:1 — well under AA

- area: live lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:83, :128-140; design-system/components/HumanLocationLabel.tsx:23
- what the owner experiences: The scrim is designed to sit over dark video. No tile currently has video, so it sits over a pale grey card and the place line under each camera name is near-invisible in the light theme — which is the app's default.
- suggested fix: Only force the dark scheme when a media surface is actually mounted (`showsMedia`). When it is not, drop the scrim and render the name and location in the ambient theme's `text` / `text2` over surface2.

## [minor] Every icon in the Live tab is a Material glyph, though the design ships its own shapes for each one

- area: live lens: legibility
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:11,104; FullscreenLiveScreen.tsx:4,115,187,205,211,217,247; CameraDetailScreen.tsx:264
- what the owner experiences: The Live tab is drawn in a different icon language from the rest of the app — heavier, filled Material shapes next to the design's thin outlined ones. Two of the substitutions also mean the wrong thing: `hourglass-empty` for "Connecting" reads as a timer running out, and `fiber-manual-record` for "Live" is a record button, which in a security app means "we are saving this", not "this is happening now".
- suggested fix: Swap the design names in at the source: previewPolicy.ts `'videocam-off'`→`'camera-unavailable'`, `'pause-circle-outline'`→`'play'`, `'sync'`/`'sync-problem'`→`'attention'`; cameraDetailProjection.ts `'videocam'`→`'live'`, `'videocam-off'`→`'camera-unavailable'`, `'warning'`→`'attention'`, `'help-outline'`→`'help'`; CameraDetailScreen.tsx:264 `'error-outline'`→`'attention'`; FullscreenLiveScreen `'arrow-back'`→`'back'`, `'play-arrow'`→`'play'`, `'notifications-none'`→`'alerts'`, `'info-outline'`→`'help'`. Then replace both raw `<MaterialIcons>` call sites with `<Icon>` and delete the two `@expo/vector-icons` imports from this directory. `'refresh'` has no design shape — reuse `'expand'` rotated or add one glyph to icons.ts.
