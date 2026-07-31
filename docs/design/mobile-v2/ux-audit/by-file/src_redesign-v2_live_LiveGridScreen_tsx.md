# UX findings for src/redesign-v2/live/LiveGridScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 9, minor 1

## [major] Live states its scope twice, in two different words, and the second one contradicts the first

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:405,417-424
- what the owner experiences: The owner reads, one line apart: "All sites ⌄" then "Mehta Group · All businesses · 5 of 5 online". Two names for one setting, one tappable and one not, and the second says "all businesses" right after naming a single business. It is not possible to tell what this screen is actually showing.
- suggested fix: Drop the `'All businesses'` override at line 419 so both read "All sites", and hide TopBar's ScopeSelector on Live (the subtitle already carries the scope, and the design gives Live no separate control). The design's header here is title-then-subtitle only.

## [major] No viewabilityConfig: a row one pixel on screen counts as visible, so a fling starts and kills a video session for every row it flashes past

- area: live lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:470
- what the owner experiences: Flicking down through a site's zones fires off a live-video connection for every tile that barely peeks over the edge and then cancels it milliseconds later. The six-session pool is spent on tiles nobody is looking at, so the tiles the owner actually stops on are the ones that fail to connect.
- suggested fix: Add a ref-held `viewabilityConfig={{ itemVisiblePercentThreshold: 60, minimumViewTime: 250 }}` alongside `onViewableItemsChanged` at :470, so only a row that is genuinely more than half on screen for a quarter of a second claims a session.

## [major] With the keyboard up, the first tap on a search result is swallowed instead of opening it

- area: live lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:461-470
- what the owner experiences: Type "gate", see the matching site, tap it — nothing happens; the keyboard just closes and you have to tap again. And because the keyboard cannot be dismissed by dragging the list, it covers the bottom half of the results the whole time you are scanning them.
- suggested fix: Add `keyboardShouldPersistTaps="handled"` and `keyboardDismissMode="on-drag"` to the FlatList at :461.

## [major] An expanded site's floors, zones and tiles fall outside the site's card, so you cannot see where one site's contents end and the next site begins

- area: live lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:242-252 and :462-466
- what the owner experiences: Open two sites and the screen becomes an undifferentiated column of rows. There is no visible boundary saying "these four cameras belong to Apex Warehouse" — the owner has to scroll back up and count carets to work out which site they are looking at. That is exactly the at-a-glance separability the owner named as a priority.
- suggested fix: Give the non-site rows the site's container edges: on floor/zone/tiles rows add `backgroundColor: theme.color.surface`, `borderLeftWidth: 1`, `borderRightWidth: 1` with `theme.color.border`, drop the inter-row gap to 0 inside a site, and emit a closing row carrying the bottom radius. Then keep the 10px gap only between one `kind:'site'` row and the next by moving it to `marginTop` on the site row instead of `contentContainerStyle.gap` at :463.

## [major] The Live screen title renders at 17px where the design says 22px, and the camera detail page has no name heading at all

- area: live lens: legibility
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:405; live/CameraDetailScreen.tsx:47; design-system/components/TopBar.tsx:57-66
- what the owner experiences: "Live" and the camera's own name look like section labels rather than the title of the screen you are on. On camera detail the first thing under the video frame is a small grey line of place names, so nothing on the page says loudly which camera this is.
- suggested fix: Raise the TopBar title to `theme.fontSize.title` (22) with `letterSpacing: -0.44` (the design's -.02em at 22px), and add a `fontSize.title`-sized name heading to CameraDetailBody immediately under `<CameraHero>` at line 168, above the existing location line.

## [major] The tree has no containment: the gap inside a site equals the gap between sites

- area: live lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:462-466 (and flattenTree, :110-150)
- what the owner experiences: Scrolling a site's cameras, there is nothing that says where one place stops and the next starts. Every heading, every camera row and the next site's heading are all the same 8px apart, so the screen reads as one grey column instead of separate buildings.
- suggested fix: Render a site and its whole expanded subtree as one FlatList item wrapped in the design's card View (surface fill, 1px border, radius.lg, overflow hidden), so children are visually inside it; drop the uniform 8px gap and use the design's ratios — 10px between site cards, 4px between floors, 6px between zones, 4px around the tile grid.

## [major] Camera tiles and floor headings sit at the same left edge as the site header, so nesting is invisible

- area: live lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:513 and :248
- what the owner experiences: A camera tile starts at exactly the same left edge as the site card above it, which is the strongest possible signal for 'this is a new top-level thing'. Scrolling, the owner loses track of which site a camera belongs to.
- suggested fix: Indent by depth the way the design nests: floor rows inset 8, zone rows inset 16, tile rows inset 20. One `marginLeft` derived from the row's level on the tiles branch and on the floor branch of TreeRowButton.

## [major] Floor and zone headings are drawn as the same chip, and the zone's blue dot is missing

- area: live lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:242, :254, :274
- what the owner experiences: Two different levels of the tree look like the same thing. The owner cannot tell a floor from a zone without reading the words, which is exactly the glance the screen exists to serve.
- suggested fix: Give the zone row `backgroundColor: 'transparent'`, `fontSize: theme.fontSize.caption` (11), and a 6px `theme.color.primary` dot before the label; leave the floor row as the surface2 chip at 13px in `theme.color.text`.

## [major] A filter can be active with nothing on screen saying so

- area: live lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:435-441
- what the owner experiences: The owner filters to one zone, scrolls, comes back later and sees a short tree with no marker explaining why cameras are missing. They will read it as cameras having disappeared.
- suggested fix: Add the design's active dot — an 8px `theme.color.primary` circle with a 2px surface ring, positioned top-right inside the filter button — and ideally a row of removable chips naming the active site/floor/zone under the search row.

## [minor] renderItem is an inline arrow and the screen calls setState on every viewability change, so every mounted row re-renders on every scroll tick

- area: live lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:471 and :396-402
- what the owner experiences: Scrolling the tree feels heavier than it should: every heading and every camera tile is rebuilt many times a second while the thumb is moving, including when the tree is fully collapsed and the viewport change concerns nothing but headings. This is the classic cause of a list that judders instead of gliding.
- suggested fix: Wrap `TreeRowButton` and `LiveTile` in `React.memo`, make `toggle` and the open-camera handlers stable per row (pass `item.key`/`camera` into memoised child components and call the handler from there), and hoist `renderItem` into a `useCallback`. Also set `initialNumToRender={8}` and `windowSize={5}` on the FlatList at :461 — a tile row is a full square, so the default window of 21 keeps roughly ten screens of tiles mounted.
