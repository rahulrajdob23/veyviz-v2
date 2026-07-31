# UX audit — live

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 0, major 18, minor 2

## [major] No viewabilityConfig: a row one pixel on screen counts as visible, so a fling starts and kills a video session for every row it flashes past

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:470
- what the owner experiences: Flicking down through a site's zones fires off a live-video connection for every tile that barely peeks over the edge and then cancels it milliseconds later. The six-session pool is spent on tiles nobody is looking at, so the tiles the owner actually stops on are the ones that fail to connect.
- fix: Add a ref-held `viewabilityConfig={{ itemVisiblePercentThreshold: 60, minimumViewTime: 250 }}` alongside `onViewableItemsChanged` at :470, so only a row that is genuinely more than half on screen for a quarter of a second claims a session.

## [major] With the keyboard up, the first tap on a search result is swallowed instead of opening it

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:461-470
- what the owner experiences: Type "gate", see the matching site, tap it — nothing happens; the keyboard just closes and you have to tap again. And because the keyboard cannot be dismissed by dragging the list, it covers the bottom half of the results the whole time you are scanning them.
- fix: Add `keyboardShouldPersistTaps="handled"` and `keyboardDismissMode="on-drag"` to the FlatList at :461.

## [major] An expanded site's floors, zones and tiles fall outside the site's card, so you cannot see where one site's contents end and the next site begins

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:242-252 and :462-466
- what the owner experiences: Open two sites and the screen becomes an undifferentiated column of rows. There is no visible boundary saying "these four cameras belong to Apex Warehouse" — the owner has to scroll back up and count carets to work out which site they are looking at. That is exactly the at-a-glance separability the owner named as a priority.
- fix: Give the non-site rows the site's container edges: on floor/zone/tiles rows add `backgroundColor: theme.color.surface`, `borderLeftWidth: 1`, `borderRightWidth: 1` with `theme.color.border`, drop the inter-row gap to 0 inside a site, and emit a closing row carrying the bottom radius. Then keep the 10px gap only between one `kind:'site'` row and the next by moving it to `marginTop` on the site row instead of `contentContainerStyle.gap` at :463.

## [major] The filter sheet's Apply button sits flush on the bottom edge, under the gesture bar — the design reserves a safe-area inset there

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:75-83
- what the owner experiences: "Apply filters" — a 48px target — ends up partly under the phone's home indicator/gesture strip, so pressing it can swipe the app away instead. On a device with a chin, the button is hard to hit at all.
- fix: Take `useSafeAreaInsets()` in LiveFilterSheet and set the sheet's padding as `paddingBottom: theme.spacing.md + insets.bottom` at :82, keeping 16px on the other three sides.

## [major] The fullscreen viewer's Recordings / Alerts / Details bar has no bottom safe-area inset either

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:305
- what the owner experiences: Watching a camera fullscreen, the three actions along the bottom are crowded into the gesture area, so reaching for "Recordings" competes with the system's own swipe-up.
- fix: Read `useSafeAreaInsets()` in FullscreenLiveScreen and apply `paddingBottom: 16 + insets.bottom` to the action bar, and `top: 14 + insets.top` to `topRow` (:265-273) so the exit control is not under the status bar when the overlay goes edge to edge.

## [major] Camera detail has no pull-to-refresh, though it is the screen showing camera health and last-frame freshness

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx:48
- what the owner experiences: Open a camera, see "Last frame — 4 minutes ago", and there is no way to ask for a newer answer except backing out of the screen and coming in again. Pulling down is the one gesture a person tries without being taught, and here it does nothing.
- fix: In CameraDetailScreen add `const refreshControl = useRefreshControl(state.refreshing, state.reload);` and pass `refreshControl={refreshControl}` to the ScrollView at :48.

## [major] The camera name and location on a live tile fail AA over the video they sit on

- lens: legibility
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:128-141, 147-164
- what the owner experiences: On a sunlit or pale camera view, the label that says which camera you are looking at goes soft-grey-on-grey, and the site/zone line under it effectively disappears. In a car park or a white-walled corridor the owner cannot tell one tile from another without tapping it.
- fix: Use the design's treatment at CameraPreviewCard.tsx:132: replace the flat `theme.color.scrim` fill with the prototype's gradient `linear-gradient(transparent, rgba(0,0,0,.72))` (expo-linear-gradient, already a transitive Expo dep) and draw both lines in `#FFFFFF` / `rgba(255,255,255,0.85)` rather than dark-theme `text`/`text2`. That is the prototype's own spec at markup line 358 and clears 9:1.

## [major] The fullscreen player's location line and clock fail AA over the video

- lens: legibility
- where: apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:129-138, 162-174
- what the owner experiences: Fullscreen on a camera pointed at a bright doorway, the owner can read the camera name but the line telling them which site and zone it is, and the running clock in the corner, both wash out.
- fix: At lines 132 and 167 replace `chrome.color.text2` with the design's literal values — `rgba(255,255,255,0.85)` for the clock (markup line 722) and `rgba(255,255,255,0.75)` for the location (line 719) — and raise the clock from `fontSize.caption` (11) to `fontSize.label` (13); the design specifies 12px, and 11px is the smallest type anywhere in the app sitting on the least predictable backdrop.

## [major] The fullscreen player draws its status pill from the light theme onto a black player

- lens: legibility
- where: apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:158
- what the owner experiences: When the feed is not live — which today is every time, since tiles read "Connecting" — the one badge telling the owner what is wrong appears as a bright cream or pink chip glaring out of an otherwise black fullscreen player. It reads as a rendering glitch rather than a status.
- fix: Wrap the returned tree at line 96 in `<ThemeProvider scheme="dark">` so every shared component this screen mounts resolves the same pinned dark palette `chrome` already uses, and drop the local `buildTheme('dark')` in favour of `useTheme()` inside that provider.

## [major] The Live screen title renders at 17px where the design says 22px, and the camera detail page has no name heading at all

- lens: legibility
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:405; live/CameraDetailScreen.tsx:47; design-system/components/TopBar.tsx:57-66
- what the owner experiences: "Live" and the camera's own name look like section labels rather than the title of the screen you are on. On camera detail the first thing under the video frame is a small grey line of place names, so nothing on the page says loudly which camera this is.
- fix: Raise the TopBar title to `theme.fontSize.title` (22) with `letterSpacing: -0.44` (the design's -.02em at 22px), and add a `fontSize.title`-sized name heading to CameraDetailBody immediately under `<CameraHero>` at line 168, above the existing location line.

## [major] On Camera detail the card labels are larger and darker than the values they label

- lens: legibility
- where: apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx:213-222
- what the owner experiences: On the two cards that answer "is this camera working" and "when did we last see a picture", the word "Status" and the words "Last frame" shout louder than the answers. The owner's eye lands on the question, not the fact.
- fix: At CameraDetailScreen.tsx:213-221 drop the labels to `fontSize.caption` (11) `fontFamily.semibold`, and give FreshnessLabel an optional `emphasis` prop (or render `formatFreshness` inline here) at `fontSize.section` (17) `fontFamily.bold` `color: theme.color.text`. Do the same for the Status card's label at lines 191-199.

## [major] A camera's name is truncated to one line at 15px on a tile the design sizes at 12px

- lens: legibility
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:151-160
- what the owner experiences: Cameras named for where they point — "Gate Entrance North", "Reception Desk Front" — cut off at exactly the word that tells them apart, so two tiles in the same zone read identically. This is the primary place an owner identifies a camera.
- fix: Drop the name to `theme.fontSize.label` (13) at line 155 — still one step above the design's 12px — or set `adjustsFontSizeToFit` with `minimumFontScale={0.85}` so a long name shrinks rather than losing its tail.

## [major] The tree has no containment: the gap inside a site equals the gap between sites

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:462-466 (and flattenTree, :110-150)
- what the owner experiences: Scrolling a site's cameras, there is nothing that says where one place stops and the next starts. Every heading, every camera row and the next site's heading are all the same 8px apart, so the screen reads as one grey column instead of separate buildings.
- fix: Render a site and its whole expanded subtree as one FlatList item wrapped in the design's card View (surface fill, 1px border, radius.lg, overflow hidden), so children are visually inside it; drop the uniform 8px gap and use the design's ratios — 10px between site cards, 4px between floors, 6px between zones, 4px around the tile grid.

## [major] Camera tiles and floor headings sit at the same left edge as the site header, so nesting is invisible

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:513 and :248
- what the owner experiences: A camera tile starts at exactly the same left edge as the site card above it, which is the strongest possible signal for 'this is a new top-level thing'. Scrolling, the owner loses track of which site a camera belongs to.
- fix: Indent by depth the way the design nests: floor rows inset 8, zone rows inset 16, tile rows inset 20. One `marginLeft` derived from the row's level on the tiles branch and on the floor branch of TreeRowButton.

## [major] Floor and zone headings are drawn as the same chip, and the zone's blue dot is missing

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:242, :254, :274
- what the owner experiences: Two different levels of the tree look like the same thing. The owner cannot tell a floor from a zone without reading the words, which is exactly the glance the screen exists to serve.
- fix: Give the zone row `backgroundColor: 'transparent'`, `fontSize: theme.fontSize.caption` (11), and a 6px `theme.color.primary` dot before the label; leave the floor row as the surface2 chip at 13px in `theme.color.text`.

## [major] A filter can be active with nothing on screen saying so

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:435-441
- what the owner experiences: The owner filters to one zone, scrolls, comes back later and sees a short tree with no marker explaining why cameras are missing. They will read it as cameras having disappeared.
- fix: Add the design's active dot — an 8px `theme.color.primary` circle with a 2px surface ring, positioned top-right inside the filter button — and ideally a row of removable chips naming the active site/floor/zone under the search row.

## [major] On every tile without video the location caption is 2.35:1 — well under AA

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:83, :128-140; design-system/components/HumanLocationLabel.tsx:23
- what the owner experiences: The scrim is designed to sit over dark video. No tile currently has video, so it sits over a pale grey card and the place line under each camera name is near-invisible in the light theme — which is the app's default.
- fix: Only force the dark scheme when a media surface is actually mounted (`showsMedia`). When it is not, drop the scrim and render the name and location in the ambient theme's `text` / `text2` over surface2.

## [major] Camera detail says 'Status —' for every camera in this tenant while Live says the same camera is online

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:129 and records.ts:45-49; rendered at CameraDetailScreen.tsx:200
- what the owner experiences: Open a camera from the Live tree, where it just said online, and its Status card is a single dash in a grey pill. Two screens describe the same camera in flatly contradictory ways, and the more detailed one says nothing.
- fix: When health is null, render an honest sentence in the Status card — 'Status not reported' — rather than a bare em dash; and prefer the health already resolved from the live row (which is passed in as `liveCamera`) when the detail endpoint has none.

## [minor] renderItem is an inline arrow and the screen calls setState on every viewability change, so every mounted row re-renders on every scroll tick

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:471 and :396-402
- what the owner experiences: Scrolling the tree feels heavier than it should: every heading and every camera tile is rebuilt many times a second while the thumb is moving, including when the tree is fully collapsed and the viewport change concerns nothing but headings. This is the classic cause of a list that judders instead of gliding.
- fix: Wrap `TreeRowButton` and `LiveTile` in `React.memo`, make `toggle` and the open-camera handlers stable per row (pass `item.key`/`camera` into memoised child components and call the handler from there), and hoist `renderItem` into a `useCallback`. Also set `initialNumToRender={8}` and `windowSize={5}` on the FlatList at :461 — a tile row is a full square, so the default window of 21 keeps roughly ten screens of tiles mounted.

## [minor] Every icon in the Live tab is a Material glyph, though the design ships its own shapes for each one

- lens: legibility
- where: apps/mobile/src/redesign-v2/live/components/CameraPreviewCard.tsx:11,104; FullscreenLiveScreen.tsx:4,115,187,205,211,217,247; CameraDetailScreen.tsx:264
- what the owner experiences: The Live tab is drawn in a different icon language from the rest of the app — heavier, filled Material shapes next to the design's thin outlined ones. Two of the substitutions also mean the wrong thing: `hourglass-empty` for "Connecting" reads as a timer running out, and `fiber-manual-record` for "Live" is a record button, which in a security app means "we are saving this", not "this is happening now".
- fix: Swap the design names in at the source: previewPolicy.ts `'videocam-off'`→`'camera-unavailable'`, `'pause-circle-outline'`→`'play'`, `'sync'`/`'sync-problem'`→`'attention'`; cameraDetailProjection.ts `'videocam'`→`'live'`, `'videocam-off'`→`'camera-unavailable'`, `'warning'`→`'attention'`, `'help-outline'`→`'help'`; CameraDetailScreen.tsx:264 `'error-outline'`→`'attention'`; FullscreenLiveScreen `'arrow-back'`→`'back'`, `'play-arrow'`→`'play'`, `'notifications-none'`→`'alerts'`, `'info-outline'`→`'help'`. Then replace both raw `<MaterialIcons>` call sites with `<Icon>` and delete the two `@expo/vector-icons` imports from this directory. `'refresh'` has no design shape — reuse `'expand'` rotated or add one glyph to icons.ts.
