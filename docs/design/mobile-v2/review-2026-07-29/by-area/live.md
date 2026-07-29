# live — 24 findings (pre-verification)

## [major] Fullscreen live view puts the only Exit button under the notch and the action bar under the gesture bar

**Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:262-273, 305`

**Owner sees:** On a phone with a notch or a punch-hole, the back arrow that leaves fullscreen — and the camera name next to it — sit behind the status bar and the cutout. The Recordings / Alerts / Details row along the bottom sits in the home-indicator / gesture-swipe strip, so the bottom third of those buttons is either covered by the indicator or eats the swipe. The owner's only visible way out of a live feed is the hardest thing on the screen to hit.

The screen's root is a bare `root: { flex: 1 }` and its chrome is positioned against raw screen edges: `topRow: { position: 'absolute', top: 14, left: 14, right: 14 }` and `actionBar: { flexDirection: 'row', gap: 10, padding: 16 }`. It is mounted in a plain `<Modal animationType="fade">` (LiveNavigator.tsx:284) which covers the whole display including the status bar / notch region on iOS and the gesture area on both platforms. No inset is subtracted anywhere. I checked the whole of `apps/mobile/src/redesign-v2` at this commit for `useSafeAreaInsets`, `SafeAreaView`, or `useScreenInsets` — there are zero hits, and `design-system/safeArea.ts` does not exist yet, so nothing upstream supplies the padding either. `AppShell` (design-system/components/AppShell.tsx:21) is also a bare `View flex:1`, so even the screens that use it get no inset.

**Suggested fix:** Take the insets once at the top of FullscreenLiveScreen and add them: `top: 14 + insets.top` on topRow and badgeRow, `paddingBottom: 16 + insets.bottom` on actionBar. Since no inset helper exists in redesign-v2 at this commit, add one (the later `design-system/safeArea.ts` / `useScreenInsets`) rather than reaching for react-native-safe-area-context's raw hook, whose EdgeInsets type resolves to {} under this tsconfig.

---

## [major] The camera name in the fullscreen live view is drawn underneath the centred LIVE badge

**Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:265-283`

**Owner sees:** Open a camera fullscreen and the camera's own name has a grey LIVE badge sitting on top of the middle of it. The owner cannot read which camera they are watching — which is the one thing that overlay has to get right.

`topRow` and `badgeRow` are two absolutely-positioned siblings both anchored at `top: 14`. `topRow` gives the name box `identity: { flex: 1, alignItems: 'flex-end' }`, so the camera name is right-aligned across everything from x = 68 to the right margin. `badgeRow: { position: 'absolute', top: 14, left: 0, right: 0, alignItems: 'center' }` centres the LIVE pill (or the StatusPill when not live) in the middle of that same band, and because it comes later in the tree it paints on top. `numberOfLines={1}` truncates at the identity box's own edge, not at the badge, so nothing stops the name running under it. On a 360dp phone the pill occupies roughly x=142..218; any name wider than ~128dp at `fontSize.section` (17, bold) — about fourteen characters, e.g. "Loading Bay Camera 2" — crosses into it. At the phone's largest text setting the name is ~34dp tall and even "Front Door" collides. The location line underneath sits at the same height as the pill's lower half and collides too.

**Suggested fix:** Put the badge in the same flex row as the name instead of a second absolute layer, or give `identity` a right-hand column that stops short of the badge (`maxWidth` / `marginLeft` past the centred pill) so `numberOfLines={1}` truncates before the collision rather than after it.

---

## [major] At large system text the fullscreen Recordings / Alerts / Details labels are cut off

**Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:305-314`

**Owner sees:** An owner who has turned the phone's text size up sees three buttons at the bottom of the live view with their words spilling out of them or sliced in half — they can no longer tell which one opens recordings and which one opens alerts.

`action: { flex: 1, height: 48, flexDirection: 'row', gap: 8 }` — a fixed height, not a minimum — holding an 18dp icon plus a `Text` at `fontSize.label` (13) with no `numberOfLines` and no `maxFontSizeMultiplier`. Three of these share a 360dp width minus `padding: 16` and two `gap: 10`, so each button is ~104dp wide and the label has ~78dp after the icon and gap. "Recordings" fits at 13dp. At the phone's 200% text setting the glyphs are ~26dp, the word needs roughly 136dp, so it wraps to two lines of ~31dp = 62dp inside a box pinned to 48dp.

**Suggested fix:** `minHeight: 48` instead of `height: 48`, and let the row grow; or drop to `flexDirection: 'column'` and `numberOfLines={1}` with a shortened label when `useWindowDimensions().fontScale` is high, the same trick CameraPreviewCard already uses at 1.3.

---

## [major] A live filter can now be switched on with nothing on the grid saying the list is narrowed

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:525-531`

**Owner sees:** The owner picks one site in the filter sheet, taps Apply, comes back the next day and sees most of their cameras missing while the header still says "12 of 14 online". Nothing anywhere on the screen tells them a filter is on. A screen-reader user is told, a sighted user is not — which is the inversion of the usual bug.

The filter icon is `IconButton`, which takes only `icon`, `accessibilityLabel` and `onPress` (design-system/components/IconButton.tsx:8-16) and renders one fixed appearance — `<Icon color={theme.color.text2} name={icon} size={22} />`. The active state exists only inside the accessibility label string (`filterActive ? 'Filter cameras. Filter is active' : 'Filter cameras'`). Before this commit `filterActive` was always false because no sheet existed to set it; this commit ships LiveFilterSheet and makes the state reachable. Meanwhile the header line above still reads `${online} of ${total} online` computed from all cameras (lines 442-443, 510) and each site heading still reports its full camera count by design (comment at line 462), so the numbers on screen describe a list the owner is no longer being shown.

**Suggested fix:** Give IconButton an `active` prop that swaps the fill to `primarySoft`/`primary` (both already tokens), and/or render a small "Filtered — clear" row under the search field when `filterActive`, carrying the word as well as the colour.

---

## [major] A filter can hide most of the owner's cameras with nothing on screen saying a filter is on

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:458-460, 525-530`

**Owner sees:** An owner narrows Live to one zone, switches to Alerts, comes back a day later, and sees one camera where they have five. The card above it still says five. Nothing on the screen says a filter is applied, so the honest reading is "four of my cameras have vanished".

The new filter state lives in `LiveGridScreen` (`const [filter, setFilter] = useState<LiveFilter>(NO_LIVE_FILTER)`), and the only thing that changes when it is set is the accessibility label on the control: `accessibilityLabel={filterActive ? 'Filter cameras. Filter is active' : 'Filter cameras'}`. `IconButton` (design-system/components/IconButton.tsx:29) always draws `Icon color={theme.color.text2}` — there is no selected/active styling, no chip, no count. Meanwhile the site cards keep counting every camera on purpose (`sites = useMemo(() => buildLiveTree(cameras), [cameras])`, LiveGridScreen.tsx:456), so a site card reads "5 cameras · 1 offline" while exactly one tile is drawn beneath it. `LiveGrid` is the first screen of the Live stack and stays mounted, so the filter survives leaving and re-entering the tab. The search box does not have this problem — the typed text is visible in the TextField.

**Suggested fix:** Give the filter control a visible on state (filled/primary tint, or a small count badge), and/or show a dismissable "Showing 1 of 5 cameras · Clear filter" line under the search row. Sighted users need the same signal the screen reader already gets.

---

## [major] Healthy cameras beyond the sixth visible tile are labelled as a failed connection, and the label never clears

**Where:** `apps/mobile/src/redesign-v2/live/useLiveVideoSession.ts:78`

**Owner sees:** Opening a zone with eight cameras shows six pictures and two tiles reading "Unable to connect right now" — about cameras that are online and were never dialled. The owner scrolls, comes back, and they still say it.

`NativeLiveGridPlaybackPool` is constructed with `maxSessions: 6` (RedesignV2App.tsx:98-102) and returns `gridError('The visible live preview budget is full.')` once six sessions are active. `useLiveVideoSession` maps that to `if (!started.ok) setSession({ status: 'unavailable' })`, and with `cameraKnownOffline` false `previewStatusLabel` (previewPolicy.ts:66-69) renders "Unable to connect right now" in the warning tone. Two square tiles per phone row at ~160dp puts roughly eight tiles inside FlatList's default viewability window, and a tablet's four columns guarantees more. Nothing retries: the effect deps are `[active, agentId, attempt, cameraId, livePool, resourceId]`, none of which change when a slot frees, so a losing tile keeps the failure copy for as long as it stays on screen. The commit's own `ponytail:` note at LiveGridScreen.tsx:236-241 acknowledges the race but the shipped state still makes a false claim about the camera.

**Suggested fix:** Either raise `maxSessions` to at least the largest visible tile count, or have `LiveGridScreen` hand the first N visible tiles in reading order the `active` flag and leave the rest reading "Live view paused" (a state the app chose) instead of a connection failure. A budget refusal is our decision, not the camera's fault, so it must not reuse the transport-failure copy.

---

## [major] Pressing play on a camera the live list does not know does nothing at all — no spinner, no message

**Where:** `apps/mobile/src/redesign-v2/live/LiveNavigator.tsx:202-230`

**Owner sees:** Tapping the play button on a camera reached from a notification or a deep link can sit dead for several seconds and then simply do nothing — no error, no "could not open". The owner presses it again, and again.

`openLive` now does two sequential network round-trips (`getLiveGroups`, then `getCameraDetail`) with no pending state anywhere. The final line is `if (result.ok) setFullscreen(projectLiveCameras([result.data], services.names)[0] ?? null);`. Three outcomes end in no state change and no feedback: `!live.ok` followed by `!result.ok`; `result.ok` but `projectLiveCameras` returning `[]` because the detail row carries no `cameraId`/`id` (`?? null` then sets fullscreen to null, i.e. nothing opens); and the whole path while the two requests are in flight. The Camera Detail hero's play button (CameraDetailScreen.tsx, `accessibilityLabel="Play live view"`) is the entry point, so the owner presses a large primary control and the screen does not react.

**Suggested fix:** Track a pending flag around `openLive` and disable/spin the play control while it runs; on both failure branches surface the same honest copy the overlay already has ("Live view not available") rather than returning silently.

---

## [major] Opening a site on the Live tab leaves the card with a chopped-off, unclosed bottom edge

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:116`

**Owner sees:** Tapping a site on the Live tab makes its card look broken: the box loses its bottom line and its rounded bottom corners, and the floors, zones and camera tiles spill out below it with no box around them at all. Collapsed sites still look right, so it only goes wrong at the moment the owner opens one.

This commit rewrote the site card to be drawn in two halves. `TreeRowButton` now strips the site header's bottom border and bottom radius the moment it is open (`:320  borderBottomWidth: site ? (open ? 0 : 1) : 0`, and the matching `borderBottomLeftRadius/RightRadius: site ? (open ? 0 : theme.radius.lg) : ...` at :318-319), on the stated assumption that the rows underneath re-draw the card's left/right edges and close its bottom. The function that does that, `childBoxStyle(theme, indent, topGap, last)` at :116-131, is never called. Neither are the seven constants written for it — `INDENT_FLOOR`, `INDENT_ZONE`, `INDENT_TILES`, `SITE_GAP`, `FLOOR_TOP_GAP`, `ZONE_TOP_GAP`, `TILES_TOP_GAP` (:48-58) — nor the `last` flag that `flattenTree` computes and mutates onto the closing row at :196. `renderItem` returns the floor row (:577-590), the zone row (:591-604) and the tile run (:605-628) as bare, unwrapped elements; none of them reads `item.last` and none applies a border. Grep over the committed file finds `childBoxStyle` only at its own definition and inside a comment. The parent revision had no open/closed distinction at all (`borderRadius: site ? theme.radius.lg : theme.radius.md, borderWidth: site ? 1 : 0`), so this is a regression introduced here, not a pre-existing gap.

**Suggested fix:** Wrap the floor, zone and tiles branches of `renderItem` in a `View` whose style is `childBoxStyle(theme, INDENT_FLOOR|INDENT_ZONE|INDENT_TILES, FLOOR_TOP_GAP|ZONE_TOP_GAP|TILES_TOP_GAP, item.last)` — the row types already carry `last`. If the layered card is not wanted, delete `childBoxStyle`, the seven constants and the `last` field, and restore the unconditional site radius/border.

---

## [major] Searching or filtering the Live tab shows site headings and no cameras at all

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:177`

**Owner sees:** An owner types a camera name into the Live search box and the screen answers by deleting sites, not by finding the camera. The camera they searched for is not on screen; they still have to guess which of the remaining site cards to open, then the floor, then the zone. Picking a zone chip in the new filter sheet behaves the same way — the sheet closes onto a list of collapsed headings.

`shown` (:465-472) is the set of cameras that survived the search box and the filter sheet, and `flattenTree` uses it only to decide which sites are worth listing (`if (floors.length === 0) continue;` at :175). Immediately after pushing the site row it does `if (!expanded.has(site.key)) continue;` (:177) — so nothing below a collapsed site is emitted, matches included. `expanded` starts empty (`:447  useState(() => new Set())`) and the only thing that ever writes it is the `toggle` callback bound to a heading tap (:448-454); no code path expands a site because a search or a filter matched inside it. Every camera in the tenant is therefore hidden behind at least one manual tap, and behind two or three where floor and zone headings resolve to names.

**Suggested fix:** When `shown !== null`, treat every site/floor/zone that has a surviving camera as expanded — e.g. pass an `expandAll` flag into `flattenTree` and short-circuit the three `expanded.has(...)` checks at :177, :185 and :189 while a search or filter is narrowing.

---

## [major] More than six live tiles on screen makes healthy cameras read "Unable to connect right now", and they never recover

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:245`

**Owner sees:** Open a zone with eight cameras and the bottom two tiles say "Unable to connect right now" even though those cameras are perfectly healthy and the server never refused anything. Scrolling slightly does not clear it. In a product whose job is telling the owner what they cannot see, this is a false alarm about their own equipment.

Every visible tile calls `useLiveVideoSession({ camera, active: decision.active && !offline && measured })` (:245-248). The pool is built with `maxSessions: 6` (RedesignV2App.tsx:101) and `start()` refuses beyond that: `if (this.active.size >= maxSessions) return gridError('The visible live preview budget is full.')` (nativeLiveGridPlaybackPool.ts:46-47). The hook turns any non-ok start into a hard failure — `if (!started.ok) setSession({ status: 'unavailable' })` (useLiveVideoSession.ts:78) — and `previewStatusLabel` renders an `unavailable` session on a camera that is not itself offline as `'Unable to connect right now'` (previewPolicy.ts:69). Two columns of square tiles put roughly eight rows-worth of cameras inside the viewport on a normal phone, and the `FlatList` sets no `viewabilityConfig` (:551-560), so RN's default counts a row as viewable the moment any part of it enters the viewport. The losers of that race are the bottom tiles. Worse, nothing retries: the hook's effect deps are `[active, agentId, attempt, cameraId, livePool, resourceId]` (:91) and the grid passes no `attempt`, so once slots free up (the owner scrolls the top tiles away without moving the failed ones off screen) the failed tiles keep their failure state until they leave the viewport entirely. The commit's own `ponytail:` note at :238-241 acknowledges the race but describes it as a tablet-only problem; on a two-column phone it is reachable in any zone with more than six cameras.

**Suggested fix:** Pick the sessions deterministically instead of letting the tiles race: give `flattenTree`/`LiveTile` the tile's index among currently-viewable tiles and only set `active` for the first six in reading order, so the rest read "Live view paused" (a pause the app chose, which is the truth) rather than a connection failure.

---

## [major] Press play on a camera's detail screen and nothing happens at all, with no message

**Where:** `apps/mobile/src/redesign-v2/live/LiveNavigator.tsx:202`

**Owner sees:** An owner opens a camera from an alert or a notification, presses the big play button, and the phone does nothing — no picture, no spinner, no "couldn't connect". Pressing it again does nothing again. They cannot tell whether the app is working, the network is down, or the camera is broken.

`openLive` (:202-231) has three paths. If the camera is not already in the loaded list it awaits `services.api.getLiveGroups(...)` (:215) and then `services.api.getCameraDetail(...)` (:227), and the last line is `if (result.ok) setFullscreen(...)` (:228) with no `else`. When both calls fail — offline, 401, a 5xx — the function returns having changed no state: no modal, no error, no toast, no spinner. It is also invoked as a floating promise: `CameraDetailScreen`'s new play control does `onPress={() => onOpenLive(model.cameraId)}` against a prop typed `(cameraId: string) => void`, so a rejection anywhere in the two awaits is an unhandled rejection rather than anything the screen shows. The same silence covers the whole latency window: on a notification or deep-link arrival `cameras` is empty, so the happy path is still two sequential network round-trips during which the button gives no feedback at all.

**Suggested fix:** Track a pending/failed state around `openLive` and surface it on `CameraHero`: disable the control and show progress while the lookups run, and on failure open the overlay anyway (its status copy is already honest) or show an inline "Couldn't open live view" with a retry. Add a `.catch` so a thrown request cannot vanish.

---

## [major] Camera-detail health fallback test proves a code path the running app never executes

**Where:** `apps/mobile/src/redesign-v2/live/cameraDetailProjection.contract.test.mjs:33-48`

**Owner sees:** Opening a camera's detail screen when the detail endpoint's own row has no status still shows 'Status not reported', the exact contradiction with the Live tree (which already knows the camera's health) that the commit message and the code's own comments claim to have fixed. The two tests pass and look like proof the fix works end to end, but they only prove the fallback arithmetic inside the pure function is correct when someone remembers to pass `liveHealth` — which nothing in the app currently does.

The two new tests 'projectCameraDetail falls back to the live row health when the detail row has none' and '...prefers the detail row health over the live row when both are present' call `m.projectCameraDetail(baseInput({ liveHealth: 'online' }))` directly. But `liveHealth` is never populated by production code: `apps/mobile/src/redesign-v2/live/useCameraDetail.ts` (unchanged by this commit) invokes `projectCameraDetail({ cameraId, camera, names, business, alerts, alertsCapped, recordings, recordingsCapped, unavailable })` with no `liveHealth` field, and neither `LiveNavigator.tsx` nor `CameraDetailScreen.tsx` threads a live-tree health value through. A repo-wide `git grep liveHealth` at this commit shows the identifier appears only inside `cameraDetailProjection.ts` and this new test file — no real caller ever supplies it.

**Suggested fix:** Have useCameraDetail.ts read the camera's health from the already-fetched live-groups data (or accept it as a param from the navigator/route) and pass it as liveHealth, then add a test at the useCameraDetail/screen level (not just the pure projection) that fails if the wiring is ever removed.

---

## [major] The camera detail screen still says "Status not reported" while the Live tree says the camera is online — the fix added here is never fed any data

**Where:** `apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:93,115 (caller: apps/mobile/src/redesign-v2/live/useCameraDetail.ts:52-69)`

**Owner sees:** Open a camera from the Live tree where the tile says it is online, and the detail screen underneath says "Status not reported". Two screens about the same camera, one minute apart, disagreeing — which is the exact complaint this commit's comment claims to have closed.

The projection gained a new optional input and a fallback:

liveHealth?: CameraHealth | null;
...
health: readCameraHealth(camera) ?? liveHealth ?? null,

with a comment saying it "stops the detail screen from contradicting the tree it was opened from". `useCameraDetail` is the only caller of `projectCameraDetail` in the app (grep over the whole tree at bb85d09b finds exactly one call site, useCameraDetail.ts:52) and its argument object does not include `liveHealth` — it passes cameraId, camera, names, business, alerts, alertsCapped, recordings, recordingsCapped, unavailable and nothing else. So `liveHealth` is always `undefined` and `health` still resolves to `null` exactly as before. The only place `liveHealth` is ever set is the new contract test (cameraDetailProjection.contract.test.mjs:35,45), which calls the projection directly — so the test is green while the app behaves identically to its parent commit. The change from `'—'` to `'Status not reported'` did land; the fallback that would have made that string rare did not. The session's own captured wire truth says `/cameras` comes back flat with status "unknown" for every row on kgf-studio, so this is the normal case, not an edge one.

**Suggested fix:** Pass the health the Live list already resolved into `projectCameraDetail` from `useCameraDetail`, or drop the parameter and the test until a caller exists.

---

## [major] Camera detail still contradicts the Live tree: the health fallback this commit added is never passed in

**Where:** `apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:115 (caller: apps/mobile/src/redesign-v2/live/useCameraDetail.ts:52-64)`

**Owner sees:** The owner sees a camera marked as working in the Live list, taps it, and the detail screen says "Status not reported" for the same camera. The commit claims that contradiction is fixed; on the phone it is unchanged.

The commit adds `liveHealth` to `projectCameraDetail`'s input and reads it at line 115: `health: readCameraHealth(camera) ?? liveHealth ?? null,`. The comment above it says this stops the detail screen "from contradicting the tree it was opened from - see the ux-audit finding for this file". But `useCameraDetail` is the only caller, and its `projectCameraDetail({...})` call at lines 52-64 passes `cameraId, camera, names, business, alerts, alertsCapped, recordings, recordingsCapped, unavailable` — and no `liveHealth`. The parameter is optional, so it silently stays `undefined` and the expression collapses back to `readCameraHealth(camera) ?? null`, exactly what it was before. The three new tests in `cameraDetailProjection.contract.test.mjs:34-56` all hand-build `baseInput({ liveHealth: 'online' })`, so they pass against a shape the app never constructs — the fixture trap this repo has hit repeatedly. Concretely for kgf-studio: the captured wire has `/cameras` flat with `status: "unknown"` ×5, and `readCameraHealth({status:'unknown'})` returns null (proved by `home/records.contract.test.mjs:29`), while the Live tree reads the nested `sourceStatus` and shows a real state.

**Suggested fix:** Pass the already-resolved live-row health into the call in `useCameraDetail.ts` (or delete the parameter and the three tests rather than leave a fix that only exists in the test file).

---

## [major] "Last frame" is really the record's last-edited time, and this commit promotes it to the biggest number on the screen

**Where:** `apps/mobile/src/redesign-v2/live/CameraDetailScreen.tsx:229-243 (value source: apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:116-119)`

**Owner sees:** Under a heading that says "Last frame", the owner reads a bold "Last seen 4 minutes ago" and concludes the camera was producing pictures four minutes ago. It may have been dark for a day and someone merely renamed it four minutes ago. This is the one number on the screen a person would act on.

`cameraDetailProjection.ts:116-119` is explicit: "updatedAt is the only timestamp projectedCameraSchema carries - there is no lastSeenAt/observedAt on this row", then `lastFrameAt: readString(camera, 'updatedAt')`. `updatedAt` is when the camera _record_ changed (rename, re-zone, config edit), not when a video frame arrived. Before this commit the screen drew it through the small shared `FreshnessLabel`. The commit replaces that with an inline `Text` at `theme.fontSize.section` / `fontFamily.bold` (lines 233-243) and justifies it in its own comment: "here it is the answer to 'when did we last see a picture'". It is not that answer, and the field the projection reads cannot become that answer. Two secondary mismatches ride along: `formatFreshness` renders "Last seen 22 minutes ago" under a label that reads "Last frame", and "Last seen — unknown" when the field is absent.

**Suggested fix:** Either relabel the row to what the field is ("Last updated") or drop the row until the detail endpoint carries a real frame timestamp. Do not raise the emphasis on a value the endpoint cannot back.

---

## [major] The LIVE badge covers most of the Exit-fullscreen button, so tapping back out of a camera often does nothing

**Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:202`

**Owner sees:** An owner watching a camera full screen taps the back arrow and nothing happens; only a press on the bottom quarter of the arrow registers. On a longer camera name the LIVE badge is drawn straight over the name, so the two words run together.

`styles.badgeRow` (line 358) is `{ position: 'absolute', top: 14, left: 0, right: 0, alignItems: 'center' }` — a full-width overlay — and it is rendered after `styles.topRow` at the identical `top: 14 + insets.top` (line 159 vs 202), so it paints and hit-tests on top. It carries no `pointerEvents="none"`. Its height is the pill's (paddingVertical 6 + a 13px label ≈ 30dp), which covers the top ~30dp of the 42x42 "Exit fullscreen" Pressable underneath (`styles.iconButton`, line 348). React Native does not fall through to an underlapping sibling: the topmost view at the touch point wins, and with no responder on it the touch is dropped. The same file already uses the correct pattern one block above — the scrim at line 155 is `pointerEvents="none"` — and LiveGridScreen.tsx:656 does the same for its filter dot. The overlay also sits on top of the right-aligned camera name (`identity: { flex: 1, alignItems: 'flex-end' }`), so a medium-length name renders under the centred pill.

**Suggested fix:** Add `pointerEvents="none"` to the badgeRow View, and give the identity block a right margin (or move the badge below the top row) so the name and the pill do not share the same band.

---

## [minor] The filter sheet's Apply button sits on the gesture bar

**Where:** `apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:75-84, 179-227`

**Owner sees:** Pressing Apply on the filter sheet risks sending the owner to the home screen instead, and the home indicator is drawn across the bottom of the button.

The sheet body is `<View style={{ ... borderTopLeftRadius, maxHeight: '80%', padding: theme.spacing.md }}>` inside a `<Modal transparent>`, with the Clear / Apply filters row as its last child. `padding: theme.spacing.md` is 16dp on all four sides and no bottom inset is added — same absence as the fullscreen overlay, and there is no inset helper in redesign-v2 at this commit to add one from. On a gesture-nav Android phone or any iPhone since the X, the bottom ~34dp of the screen is the home-indicator strip, so the 48dp "Apply filters" button ends 16dp from the physical bottom edge and half of it lands inside it.

**Suggested fix:** `paddingBottom: theme.spacing.md + insets.bottom` on the sheet body, from the same inset helper the fullscreen overlay needs.

---

## [minor] Filter chips are 40dp tall — below the 44dp minimum this app's own tokens define

**Where:** `apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:152-160`

**Owner sees:** An older owner, or anyone tapping one-handed while walking, misses the chip they aimed at and selects the neighbouring site instead — and because the chip toggles rather than radio-selects, a mis-tap silently narrows the camera list to the wrong place.

Every site/floor/zone chip is a `Pressable` with `minHeight: 40` hardcoded, while `tokens.ts:14` declares `touch = { minimum: 44 }` and the very same file uses `theme.touch.minimum` for its Clear-all link (line 102) and `theme.touch.minimum + 4` for the two footer buttons (lines 191, 214). 40dp is also below the 44/48dp platform floors. The chips are laid out `flexWrap: 'wrap'` with `gap: theme.spacing.xs` (small), so adjacent chips are only a few dp apart in both axes.

**Suggested fix:** `minHeight: theme.touch.minimum` on the chip, matching the rest of the file.

---

## [minor] "Try again" over a failed live feed is a ~34dp target

**Where:** `apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:177-199, 294-304`

**Owner sees:** The person whose stream keeps dropping is handed the smallest button on the screen as their way to recover, floating over moving video.

`retry: { position: 'absolute', bottom: 16, alignSelf: 'center', flexDirection: 'row', paddingHorizontal: 14, paddingVertical: 8 }` around an 18dp icon and a `fontSize.label` (13dp) text — total height about 34dp, against `touch.minimum` 44. It is also positioned at `bottom: 16` inside `videoArea` with no bottom inset (same root cause as the first finding), so on a gesture-nav phone it sits just above the action bar in the region the system also watches for swipes. It is offered only when `feedStatus` is `'unavailable'` or `'stale'` (line 91-94) — precisely the states a user on a weak connection lives in.

**Suggested fix:** Give it `minHeight: theme.touch.minimum` and horizontal padding to match, or use the same `action`-sized treatment as the buttons in the bar below.

---

## [minor] A site with both offline and degraded cameras reports only the offline ones, so the rest read as fine

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:85-96`

**Owner sees:** The owner reads "5 cameras · 2 offline" and believes three cameras are covering the site. All five are in trouble.

`siteVerdict` is an if-chain: `if (site.offlineCount > 0)` returns `"5 cameras · 2 offline"` and stops. `degradedCount` and `healthKnown` are only consulted when `offlineCount` is zero. So a site with 2 offline and 3 degraded says "5 cameras · 2 offline", and a site with 1 degraded plus 2 cameras whose status could not be read says "5 cameras · 1 not working properly" — in both cases the phrasing invites the reading that everything not named is watching. The commit fixed the all-degraded case it cites; the mixed case is the same defect.

**Suggested fix:** Compose rather than short-circuit: build the fault clauses that apply (`2 offline`, `3 not working properly`, `1 status unknown`) and join them, taking the strongest tone present.

---

## [minor] An expanded site card loses its bottom edge and the tree loses its indentation

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:48-58, 116-131`

**Owner sees:** At this commit, opening a site on Live gives a card with no bottom edge that bleeds into the rows under it, and floor/zone/camera rows all sit at the same left margin, so the place hierarchy reads as one flat column.

`childBoxStyle`, `INDENT_FLOOR`, `INDENT_ZONE`, `INDENT_TILES`, `SITE_GAP`, `FLOOR_TOP_GAP`, `ZONE_TOP_GAP`, `TILES_TOP_GAP` are all declared and never referenced anywhere in the file at this commit (only in comments). At the same time `TreeRowButton` was changed to drop the site row's bottom border and radius when open (`borderBottomWidth: site ? (open ? 0 : 1) : 0`, line ~309) on the strength of a `childBoxStyle` row that is never rendered, and the parent's `marginLeft: level === 'zone' ? theme.spacing.md : 0` indent was removed with nothing replacing it. (Resolved two commits later at bb85d09b, which actually applies `childBoxStyle`.)

**Suggested fix:** Nothing to do at HEAD; noted so the intermediate is not mistaken for a working state if anyone builds from this SHA.

---

## [minor] Under a search or filter, a zone heading claims more cameras than it is showing

**Where:** `apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:591`

**Owner sees:** Search for one camera, open the zone that matched, and the heading reads "5 cams" above a single tile. The owner is left unsure whether four cameras are missing, hidden, or broken.

`flattenTree` narrows the drawn tiles through `surviving(zone)` (:158-159) but the zone heading's detail text still comes from the unfiltered projection: `detail={plural(item.zone.cameraCount, 'camera', 'cams')}` (:596), and `zone.cameraCount` is set in `buildLiveTree` from `zoneCameras.length` over every camera (liveProjection.ts:248). The floor heading has the same shape at :580 (`item.floor.zoneCount`). The comment at :148-152 justifies keeping unfiltered counts so the _site_ verdict keeps describing the site, which is right — but a zone heading sits directly on top of the tiles it is counting, so the mismatch is visible in one glance rather than being a stable fact about the place.

**Suggested fix:** While `shown !== null`, either show the surviving count on floor and zone headings (the site verdict line can keep the whole-site numbers), or drop the count from those two headings entirely — withheld beats a number that contradicts what is on screen.

---

## [minor] The Live filter chips are smaller than the app's own minimum touch target

**Where:** `apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:158`

**Owner sees:** Someone with a tremor or thick fingers repeatedly misses the site and zone chips in the Live filter sheet and ends up dismissing it by hitting the dimmed area instead.

The new live-grid case ('the Filter control opens the sheet the design draws, and narrows to the place chosen', live-grid.render.test.tsx) presses `getByRole('button', { name: 'Entrance' })` and certifies the sheet as correct. Those chips are styled `minHeight: 40` with no `hitSlop`, while the design system defines `touch.minimum = 44` (design-system/tokens.ts:14) and every other control in the same file honours it — 'Clear all' at line 102, Clear and Apply at 191 and 214. The equivalent chip row on the Plates screen uses `minHeight: theme.touch.minimum` (insights/LnprListScreen.tsx). Still 40 at HEAD (line 166).

**Suggested fix:** Change `minHeight: 40` to `minHeight: theme.touch.minimum` (or add `hitSlop={4}`), matching the sibling controls in the same file.

---

## [minor] The two controls over live video are below the minimum touch size the design system sets

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/FullscreenLiveScreen.tsx:350-355 and :369-380`

**Owner sees:** On a fullscreen camera, an older user or anyone with unsteady hands misses the back arrow and the "Try again" pill and taps the video instead. The retry pill is the one control offered when a feed has dropped, so a missed tap reads as "the app is not responding".

`tokens.ts:14` sets `touch = { minimum: 44 }` and every other control in v2 honours it. In this file the exit-fullscreen button is `styles.iconButton` at `width: 42, height: 42`, and the "Try again" pill is `styles.retry` with `paddingVertical: 8` around a 13px label — roughly 34px tall — with no hitSlop on either. Both are Pressables over full-bleed video, i.e. targets with no surrounding chrome to aim at.

**Suggested fix:** Take iconButton to 44x44 and add `hitSlop={8}` to the retry Pressable, or give it `minHeight: 44`.

---
