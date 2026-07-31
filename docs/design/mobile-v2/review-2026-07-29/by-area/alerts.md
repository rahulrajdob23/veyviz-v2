# alerts — 32 findings (pre-verification)

## [major] The evidence viewer's Close button sits under the status bar / notch

**Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:128-138`

**Owner sees:** Opening the picture behind an alert puts the X button up in the clock-and-battery strip. On a notched phone part of it is behind the cutout; taps near the very top get eaten by the system. The way out of a full-screen picture is the one control that is hardest to hit.

This commit is what mounts the viewer (AlertsNavigator.tsx:189) and the stack is `screenOptions={{ headerShown: false }}` (AlertsNavigator.tsx:184). The viewer's own root is `<View style={{ flex: 1, backgroundColor: theme.color.bg }}>` and its header row adds only `paddingTop: theme.spacing.md` (16). Nothing in the route applies a top inset — there is no `useScreenInsets` here (design-system/safeArea.ts did not exist at this commit, and at HEAD the viewer still does not import it; only WorkspaceSwitcherSheet, ScopeSelector, LiveFilterSheet and FullscreenLiveScreen do). apps/mobile/package.json pins `expo ~54.0.35` / `react-native 0.81.5`, where Android edge-to-edge is enforced, and app.json sets no status-bar compensation; on iOS a headerless native-stack screen is full-bleed by definition. So the `IconButton accessibilityLabel="Close evidence viewer"` at line 138 and the 'Evidence' heading are drawn in the status-bar / notch strip.

**Suggested fix:** Add the top inset from design-system/safeArea.ts (`useScreenInsets`) to the header row's paddingTop, the same way FullscreenLiveScreen already does. The same gap exists in TopBar.tsx, so fixing it once in TopBar plus this one headerless screen covers the app.

---

## [major] Acknowledging an alert says nothing out loud, and the button vanishes from under the user's finger

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:521-557`

**Owner sees:** A blind owner presses Acknowledge, confirms the dialog, and then hears nothing. The control they were on disappears, so the reader's cursor is thrown back to the top of the screen, and the sentence that says whether it actually went through — including 'sent but not confirmed yet' — is never spoken. They cannot tell an acknowledged alert from a failed one without hunting down the page.

On success the `SecondaryButton label="Acknowledge"` (line 525) is unmounted and replaced by `<StatusPill icon="check-circle" label="Acknowledged" tone="healthy" />` (line 522). The outcome text is rendered as plain `<Text>` at lines 537-546 (`actionNotice`) and 548-557 (`actionError`) with no `accessibilityLiveRegion` and no focus management. The same file's sibling screen already knows the pattern — EvidenceViewerScreen.tsx:371 and :417 pass `liveRegion` to MediaPlaceholder for exactly this. The wording that matters most is line 261, 'Acknowledgement sent. It is not confirmed yet.', which is the case where the owner must not assume it worked.

**Suggested fix:** Put `accessibilityLiveRegion="polite"` on the notice and error Text (and `assertive` on the error), and keep the acknowledged state as a disabled button rather than swapping the node out, so the reader's focus survives.

---

## [major] One failed 'Show older' tap empties the alert queue the owner was reading

**Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:98-104`

**Owner sees:** Working the queue in a basement or a lift: tap 'Show older', the connection drops, and the fifty alerts already on screen are replaced by 'Could not load'. Pressing Retry brings back page one, so the older alerts they were reaching for are gone again and their place in the list is lost.

`loadMore` bumps the cursor, which changes the loader identity, so useResource refetches. useResource keeps the old data only while the new call succeeds — on failure it calls `setResult(next)` with the error (state/useResource.ts:47-51), and resolveResourceState returns `{status:'error', data:null}` before ever looking at the previous data (state/resourceState.ts:60-69). ResourceBoundary then renders the 'Could not load' ErrorState instead of `children(state.data)` (design-system/components/ResourceBoundary.tsx:61-70). Its Retry is wired to `state.reload` (AlertsNavigator.tsx:117), which useAlerts.ts:106-110 deliberately resets to page 1. The API client retries a GET up to `maxGetRetries` with a per-attempt timeout (services/mobileApiClient.ts:113-126), so the wipe lands after a long silent wait.

**Suggested fix:** Keep the last good data on the state when a refetch fails (carry `data` through the error branch of resolveResourceState, or hold the previous result in useResource) and show the failure as an inline message under the list instead of replacing it.

---

## [major] Pinch to zoom the evidence photo, and the edges of the picture can never be reached

**Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:522-560`

**Owner sees:** A low-vision owner zooms into the still to read a face or a plate. Whatever is near the centre grows; anything toward an edge slides off screen with no way to drag it back, so the corners of the evidence can never be examined at all. Zoom is the accommodation, and it only half works.

PinchZoomStill applies scale only — `style={[StyleSheet.absoluteFillObject, { transform: [{ scale }] }]}` at line 556 — with no translate and no pan handling; the file's own ponytail note at 513-516 records this. Zoom goes to 4x around the image centre. This code was already written but nothing mounted it; this commit is what makes it reachable (AlertsNavigator.tsx:189).

**Suggested fix:** Add translate to the same transform, driven by a one-finger drag while scale > 1, clamped to the image bounds — the responder already has the touch stream.

---

## [major] After paging, the alert list can settle at 77 rows out of 78 and present itself as complete

**Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:85`

**Owner sees:** On kgf-studio (78 alerts, 50 to a page) the owner pages once, gets what looks like the complete queue with no banner and no button, and one alert they never dismissed is simply absent. There is no indication anything is missing and no gesture that reaches it.

`const hasMore = total === null ? result.data.length >= PAGE_LIMIT : page * PAGE_LIMIT < total;` compares what _should_ have been fetched (`page * PAGE_LIMIT`) against the server total, not what was actually kept. The rows kept are `flattenPages(...)` (line 78), which de-duplicates by id (lines 26-37). Offset paging over a moving result set guarantees the two diverge: if any alert leaves the filtered set between the page-1 and page-2 fetches, page 2 starts one row later and the alert that sat on the boundary is never fetched by any request; if one arrives, page 2 repeats a row and the dedup silently drops it. Either way `items.length < total`, but `hasMore` computes `100 < 78 → false`. `truncation.capped` (line 92) then goes false, so `resolveResourceState` returns `'ready'` instead of `'partial'`, the "more not loaded" banner disappears, and `hasMore: state.truncated !== null` (line 116) hides the "Show older" button. The code comment at lines 23-25 acknowledges the duplicate but not the row it displaces.

**Suggested fix:** Compare against what is actually held: `const hasMore = total === null ? result.data.length >= PAGE_LIMIT : items.length < total;`. That both keeps the banner up and keeps "Show older" reachable until the loaded rows account for the server's own total.

---

## [major] A slow response from the previous filter makes "Show older" swap the whole list to the wrong filter's alerts and hide that more exist

**Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:57-74`

**Owner sees:** Tap a severity chip, wait a moment, then tap "Show older": the list can silently fill with alerts the filter was meant to exclude, and the app then acts as if that is the complete set — no banner, no button, nothing to say the rest of the queue is still unreached.

`useResource` calls `loader(controller.signal)` and aborts the controller when the loader identity changes, but `useAlerts`'s loader ignores the signal entirely (`const loader = useCallback(async () => {` — no parameter, and `services.api.getAlerts` takes none). The in-flight request therefore runs to completion and its body still mutates the shared `pagesRef` cache, unguarded by any cancellation check:

```
if (page === 1) {
  cache.scope = scope;
  cache.pages.clear();
}
```

Sequence: page 1 of filter A is in flight; the owner taps a severity chip, so scope becomes B and a page-1 request for B starts. If A's response lands after B's, A's loader body — cancelled, so its return value is discarded — nevertheless clears the cache, writes `cache.scope = 'A'` and stores A's fifty rows. The screen correctly shows B (from B's `setResult`), but the cache now says A. The next press of "Show older" runs the loader with `page = 2`, `scope = 'B'`, hits `else if (cache.scope !== scope)` at line 72 and returns `flattenPages(cache.pages)` — filter A's fifty rows — with **no** `truncation` field. That result is not cancelled, so it reaches the screen: the list is replaced by the previous filter's alerts, and because `truncation` is absent, `state.truncated` becomes null, `hasMore` goes false, and both the "more not loaded" banner and the "Show older" button disappear.

**Suggested fix:** Take the `AbortSignal` `useResource` already passes and bail before touching `pagesRef` (`if (signal.aborted) return result;`), or stamp each loader run with a token and only write the cache when the token is still current.

---

## [major] Opening an alert and coming back throws away the pages the owner just loaded — the queue jumps back to the first fifty every time

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:61-69`

**Owner sees:** Working the queue is the whole point of this change, and it undoes itself: page down to alert 60, open it, acknowledge it, press back — and you are staring at the first fifty again, with the alert you just handled nowhere in sight. Every single alert past the first page costs another "Show older". The same thing happens if you glance at the Live tab and come back.

The focus effect holds `state.reload` in a ref and calls it on every refocus:

```
const reloadRef = useRef(state.reload);
reloadRef.current = state.reload;
...
if (focusedOnce.current) reloadRef.current();
```

`state` comes from `useAlerts`, which overrides `reload` (`useAlerts.ts:116` returns `{ ...state, reload, loadMore, hasMore }`), and that custom reload resets paging:

```
if (page !== 1) setCursor({ scope, page: 1 });
else state.reload();
```

So the refocus that exists to show an acknowledgement also collapses the accumulated pages back to page one. It fires on every pop back from AlertDetail and on every tab switch away and back. The header comment reasons about the callback's _identity_ (correctly — a fresh identity would loop), but the function it stabilises is the one that resets the cursor, so the outcome it was trying to avoid happens anyway, just on focus instead of on every page change.

**Suggested fix:** Give `useAlerts` a separate `refresh()` that re-fetches the pages already held (bump `attempt` without touching the cursor) and point the focus effect at that; keep the page-1 reset for pull-to-refresh and for the error retry.

---

## [major] If loading the next page fails, every alert already on screen vanishes and is replaced by a full-screen error

**Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:63`

**Owner sees:** On a patchy connection, one tap on "Show older" can wipe the hundred alerts you were part-way through triaging and leave "Could not load" on the screen. Pressing Retry does not put them back — it starts you over at the top of the queue.

`if (!result.ok) return result;` hands the failure straight to `useResource`, which does `setResult(next)`, discarding the previous successful result. `resolveResourceState` then returns `{ status: 'error', data: null, ... }` (`state/resourceState.ts:60-68`), and `ResourceBoundary` renders `<ErrorState title="Could not load" ...>` instead of `children(state.data)` (`design-system/components/ResourceBoundary.tsx:60-67`). The accumulated pages survive in `pagesRef` but nothing can show them. Recovery is worse: `onRetry` is `state.reload` (`AlertsNavigator.tsx:114`), which — because `page !== 1` — resets the cursor to page 1, so retrying restarts from the first fifty rather than retrying the page that failed.

Before this commit there was no way for a user gesture to trigger a second fetch, so a mid-session failure could not blank a populated list.

**Suggested fix:** On a failed page > 1, keep the pages already held: return `{ ok: true, data: flattenPages(cache.pages), truncation: { shown, capped: true } }` and surface the failure as an inline message on the footer button rather than replacing the list.

---

## [major] Coming back from an alert throws the owner back to the first fifty, undoing "Show older" every single time

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:64-69 (with apps/mobile/src/redesign-v2/alerts/useAlerts.ts:106-111)`

**Owner sees:** The owner presses "Show older" to reach the 28 alerts beyond the first page, taps one, acknowledges it, presses back — and the list is back to 50 rows, scrolled to the top, with the older alerts gone again. Working the tail of the queue means pressing "Show older" and re-scrolling after every single alert, which is the exact problem this commit says it fixed.

The new focus effect fires `reloadRef.current()` on every focus after the first. `reloadRef.current` is `useAlerts`'s new `reload`, which is not a refetch when more than one page is loaded — it is a reset: `if (page !== 1) setCursor({ scope, page: 1 }); else state.reload();`. Setting the cursor to page 1 changes the loader identity, and the page-1 branch of the loader does `cache.scope = scope; cache.pages.clear();`, discarding every accumulated page. The comment above the effect says the stable callback identity stops "'Show older' straight back to page one" — but stable identity only stops the effect re-running; the action it runs still resets the cursor. So the very thing the comment guards against is what the effect does on purpose, once per return.

**Suggested fix:** On focus, re-fetch the pages already loaded instead of resetting the cursor — e.g. give useAlerts a `refresh()` that bumps `state.reload()` while leaving `cursor` alone, and have the loader refill `cache.pages` for the current page only (or loop pages 1..page). Reserve the page-1 reset for pull-to-refresh and filter changes.

---

## [major] The alerts queue quietly stops one alert short of the 78 the app itself advertises, and says nothing

**Where:** `apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx:106 and :123 (mechanism in apps/mobile/src/redesign-v2/alerts/useAlerts.ts:31, :85, :92)`

**Owner sees:** Home says 78 things need your attention. The owner opens Alerts, presses 'Show older' until the button disappears, and has read 77. The 78th alert exists, is counted, and cannot be reached from anywhere in the app. Nothing on screen admits it.

The new test builds exactly the kgf-studio shape: page 1 = rows 1-50, page 2 = rows 50-77 (the boundary row repeats because a newer alert landed between fetches), server total = 78. flattenPages de-duplicates by id, so 77 unique rows reach the screen. hasMore is `page * PAGE_LIMIT < total` -> 2\*50=100 < 78 is false, so `truncation` is null and `capped` is false. The test then asserts `expect(view.queryByLabelText('Show older')).toBeNull()` and calls that correct — but 77 != 78. The de-dup fixes the visible repeat and leaves the alert that was pushed off page 2 unreachable, with no 'Show older' button and no 'more not loaded' banner (capped:false suppresses it too). The source comment at useAlerts.ts:22-24 claims the de-dup stops the app 'silently hiding the one it pushed off'; it does not — it hides it silently in a different place.

**Suggested fix:** Compare unique rows assembled against the server total before withdrawing the offer: keep 'Show older' (or keep truncation.capped true) while `items.length < total`. Assert that reconciliation in the test instead of asserting the button vanishes at 77.

---

## [major] Picking "All sites" in the alert Filter sheet no longer widens the queue when the header is set to one site

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:62`

**Owner sees:** The owner has the top bar on "Reception". They open Filter, tap "All sites", tap Apply — and the queue does not change; it is still only Reception's alerts. Reopening the sheet shows "All sites" highlighted, so the app is telling them the filter is off while it is still on. The same happens with the "Clear all" and "Clear" buttons: they appear to do nothing.

The commit adds `const scopedSiteId = filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);` and feeds it to `useAlerts` (line 64), `useAlertFacets` (line 91) and the severity facet call (line 98). `AlertFilterSheet` renders its site group with an "All sites" chip whose id is `null` (AlertFilterSheet.tsx:44, allLabel at :212), and both "Clear" and "Clear all" set `siteId: null` (AlertFilterSheet.tsx:128). `null` is exactly the value the new `??` treats as "nothing chosen", so it falls straight through to the header's site. There is no way for the sheet to express "ignore the header" — the sheet's widest setting and its unset setting are the same value.

**Suggested fix:** Give the sheet a third state, or drop the site group from the sheet entirely on a tab root and let the header's ScopeSelector be the only place a site is chosen (the sheet then only offers Zone). Two controls editing one value with only one of them able to say "all" cannot be made honest.

---

## [major] The "try again keeps your place" fix added here is never wired up, so a failed "Show older" still throws the owner back to the newest fifty

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:124`

**Owner sees:** The owner presses "Show older" twice to reach the oldest of the tenant's 78 alerts. The third fetch hiccups, the list disappears behind an error page, they press "Try again" — and they land back on the newest fifty with everything they had paged through gone. The code reads as if this was fixed in this commit; it was not.

This commit adds an optional `onRefresh` prop (declared at :124, destructured at :97) and uses it at :129: `const refreshControl = useRefreshControl(state.refreshing, onRefresh ?? onRetry);`. The comment at :116-121 states that `onRetry` "must not" go back to the newest page "or every older page the owner pressed 'Show older' to reach is thrown away". But no caller anywhere passes `onRefresh` — `AlertsNavigator.tsx:132` passes only `onRetry={state.reload}`, and grepping the committed tree for `onRefresh` finds it nowhere else in `redesign-v2`. So the fallback always wins and both gestures run `state.reload`, which in `useAlerts.ts:118-123` is `if (page !== 1) setCursor({ scope, page: 1 })`. The page-1 branch of the loader then clears the whole page cache (`useAlerts.ts:74-79`). On top of that, a failed page-2/3 fetch has a different loader identity from the held page-1 result, so `keepLastGood` (useResource.ts:32-35) cannot mark it stale — `state.data` goes null, the cards vanish, and the only control left is the boundary's "Try again", which is `onRetry`.

**Suggested fix:** Either pass a real `onRefresh` from AlertsNavigator (a reload that goes to page 1) and change `onRetry` to a retry that keeps `page` — `useRecordings.ts:88` already exposes exactly that as `retry: state.reload` — or delete the unused `onRefresh` prop and the comment that promises behaviour the app does not have.

---

## [major] Evidence viewer's "Sign in again" / "Try again" panel is drawn inside a fixed 16:9 box that clips it, so the button can be cut off the screen

**Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:315-325 (frame) and :527-572 (MediaErrorPanel)`

**Owner sees:** An owner whose session expires while looking at an alert's photo sees the "Sign in again" message with its top and bottom sliced off, and on a small phone or at an enlarged text size the "Sign in" button itself is outside the visible box. There is nothing to scroll and no other way back in from that screen — they have to back out of the evidence viewer and guess what happened.

MediaFrame is `{ aspectRatio: 16/9, width: '100%', overflow: 'hidden', maxHeight: '100%' }` (lines 316-323). Every error branch of MediaErrorPanel renders `<View style={{ flex: 1, justifyContent: 'center' }}><ErrorState .../></View>` into `StyleSheet.absoluteFillObject` inside that box, so the panel is centred in the frame and anything taller than the frame is clipped on both edges — there is no scroll view anywhere inside. ErrorState (design-system/components/ErrorState.tsx:27-56) is padding `lg` (24) top and bottom + a 32px icon + a 17px title + a 15px body + a `touch.minimum` 44px SecondaryButton + three 8px gaps: about 194px at the default text size. On a 360dp-wide phone the frame is (360 − 32) × 9/16 ≈ 184px. The commit's own font-scale pass capped the caption (line 374), the location line (387), the media tab labels (273) and the placeholder sentence (510) at `EVIDENCE_MAX_FONT_SCALE`, but left this panel — the only one carrying a button — uncapped and unscrollable, and the newly added `maxHeight: '100%'` can only make the box shorter in landscape.

**Suggested fix:** Let the error branch escape the frame: render MediaErrorPanel outside the aspect-ratio box (in the flex:1 band at line 182), or drop `overflow: 'hidden'` / add a ScrollView for the non-media states. Failing that, apply the same `maxFontSizeMultiplier` to ErrorState's text when it is used inside the frame.

---

## [major] The Critical filter chip is the only one with a red tint and a warning triangle even when it counts zero, so the loudest thing on the Alerts tab is the empty bucket

**Where:** `apps/mobile/src/redesign-v2/alerts/components/AlertChipRail.tsx:24, :68, :75, :97-104`

**Owner sees:** Opening the Alerts tab, the owner's eye is pulled to a red, triangle-marked "Critical 0" chip while the chip that actually holds all 77 of tonight's alerts looks like an ordinary button. The one visual alarm on the screen is attached to the thing that isn't happening.

`const MARKED_TONE: ChipTone = 'danger'` (line 24) and `const marked = chip.tone === MARKED_TONE` (line 68) key the emphasis off the severity name alone, never off the chip's count. `buildSeverityChips` in alertFilters.ts:136-140 always emits all five of `ALERT_SEVERITY_KEYS`, and `severityCount` (alertFilters.ts:128-134) returns a real `0` for a bucket the aggregate omits. On tenant kgf-studio the captured aggregate is 77 high / 1 medium / 0 critical (the commit's own new fixture, alertFilters.contract.test.mjs:10-16). So the Critical chip renders with `backgroundColor: dangerSoft` (line 75) plus an `attention` triangle (lines 97-104) and the number 0, while the chip holding all 77 real alerts — High, whose `dangerHigh` tone resolves straight back to `theme.color.danger` on line 53 — renders plain on white with no mark.

**Suggested fix:** Mark on content, not on name: `const marked = chip.tone === MARKED_TONE && (chip.count ?? 0) > 0;`. With no criticals, Critical and High simply read as two plain chips (correct — there is nothing to tell apart); the moment a real Critical lands, the triangle and tint appear and separate it from High without relying on hue.

---

## [major] Alert detail's only heading now reads "Alert detail" for every alert; the alert's own name is no longer marked as a heading anywhere

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:319 and :412-421`

**Owner sees:** A TalkBack or VoiceOver user who navigates by headings — the normal way to find your place on a screen — hears only "Alert detail", the same words on every alert they ever open. Arriving straight from a push notification, the heading tells them nothing about which alert they just opened; they have to swipe past the photograph before anything names it.

Line 319 changes the bar to `<AppShell title="Alert detail" onBack={navigation.goBack}>`. AppShell → TopBar renders that string in the one element on the screen carrying `accessibilityRole="header"` (design-system/components/TopBar.tsx:27-43). The surviving copy of the alert's own title, at AlertDetailScreen.tsx:412-421, is a bare `<Text>` with a title font size and bold weight but no `accessibilityRole="header"`. The parent commit had the record name in the bar (and therefore in the heading role); this commit removed it from there without promoting the body title.

**Suggested fix:** Add `accessibilityRole="header"` to the title Text at AlertDetailScreen.tsx:412. Sighted layout is unchanged; the bar keeps the design's fixed words and the record regains a heading.

---

## [major] "Sign out" and "Apply filters" sit in the phone's swipe-up strip — the two sheets that were not converted to the shared inset hook

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:151 and apps/mobile/src/redesign-v2/alerts/components/AlertFilterSheet.tsx:144`

**Owner sees:** The exact case the fix was written for is still broken: pressing Sign out in the account sheet is a coin flip between signing out and Android swiping the app away. Same on the alerts Filter sheet — the owner picks a site, reaches for "Apply filters", and the phone goes home with the filter unapplied.

design-system/safeArea.ts:8-12 states its own purpose: "the last row - the last site in the scope list, the sign-out row in the account sheet - lands under the phone's gesture bar". But `useScreenInsets` has only five callers (WorkspaceSwitcherSheet, ScopeSelector, FullscreenLiveScreen, LiveFilterSheet, and the hook itself). AccountSheet in RedesignV2App.tsx ends at a flat `padding: theme.spacing.md` (16) with the Sign out / "Yes, sign out" button as its bottom-most element, and RedesignV2App.tsx imports no safeArea at all. AlertFilterSheet.tsx:144 ends at `paddingBottom: theme.spacing.lg` (24) with the Clear / Apply filters row below that. On a gesture-navigation Android phone the bottom inset alone is ~24-48dp, so both controls overlap the system gesture zone.

**Suggested fix:** Add `const bottomInset = useScreenInsets().bottom;` to both and use `paddingBottom: theme.spacing.md + bottomInset` — the identical line LiveFilterSheet.tsx:90 already has.

---

## [major] A failed "Show older" wipes the alert queue and "Try again" restarts at the newest fifty — the retry/refresh split this commit introduces is never wired up

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:119-129 (prop never supplied at apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:124-139)`

**Owner sees:** The owner scrolls past the first fifty alerts, presses "Show older", the network hiccups — the whole queue vanishes and is replaced by "Could not load". Pressing "Try again" drops them back at the newest fifty, and everything they had already paged through is gone.

The commit adds an `onRefresh` prop with the comment: "The pull-down gesture... deliberately goes back to the newest page. 'Try again' (onRetry) must not do that: it re-asks for the page that failed, or every older page the owner pressed 'Show older' to reach is thrown away." `AlertsNavigator` — the only production caller (grep across `apps/mobile/src/redesign-v2` and `apps/mobile/tests` finds no other) — never passes `onRefresh`, so `useRefreshControl(state.refreshing, onRefresh ?? onRetry)` collapses to `onRetry`, which is `state.reload` (AlertsNavigator.tsx:132). `useAlerts.reload` (useAlerts.ts:118-123) does exactly the thing the comment says retry must not do: `if (page !== 1) setCursor({ scope, page: 1 })`. Compounding it: `useResource.keepLastGood` only keeps the previous rows when `previous.loader === loader` (useResource.ts:66), and the loader identity changes with `page` (useAlerts.ts:106), so a page-2 failure is _not_ held as stale — `resolveResourceState` returns `status: 'error', data: null` (resourceState.ts:63-72). The new comment at AlertsListScreen.tsx:237-243 asserts the opposite ("useResource keeps the last good rows under a stale status"); that is only true for a retry of the same page.

**Suggested fix:** Pass `onRefresh={state.reload}` and make `onRetry` re-ask the failed page (an equivalent of the `retry: state.reload` useRecordings already exports), so the two controls actually differ; or delete the `onRefresh` prop and the comment that promises a distinction the app does not make.

---

## [major] The Alerts tab's "N critical now" and its chip counts include alerts that were closed months ago

**Where:** `apps/mobile/src/redesign-v2/alerts/alertFilters.ts:182, 197-216 (with alerts/AlertsNavigator.tsx:91, 107 and services/veyvizPorts.ts:604-611)`

**Owner sees:** Once the business starts closing alerts, the two screens stop agreeing across a single tap: Home's "Open alerts" tile says 12, the owner taps it, and the Alerts header says "78 critical now" with severity chips counting every alert ever raised — including ones they closed themselves last month. The word "now" is the part that is untrue.

`formatAlertsSubtitle` builds `const tail = `${formatCountLabel(criticalCount)} critical now`;` (alertFilters.ts:182). `criticalCount` and every severity-chip count come from `useAlertFacets(toCategoryFacetQuery(filters), scopedSiteId)` (AlertsNavigator.tsx:91, 107). Neither `toAlertQuery` (line 197) nor `toCategoryFacetQuery` (line 214) nor `toSeverityFacetQuery` (line 210) ever sets `status`, and `getAlertAggregate` pins `from` to `ALL_TIME_FROM` (veyvizPorts.ts:604-611). The gateway accepts and forwards `status` (libs/contracts/src/mobile-v1.ts:29, services/mobile-experience/src/mobile-experience.service.ts:154,175) and applies no default, so the rollup counts every alert ever raised at that site regardless of state. HomeNavigator.tsx:124 was fixed in this same session to ask `const OPEN_ALERT_STATUSES = { status: 'new,ack' };`, with a comment stating exactly this: "an unfiltered rollup's '77 high' silently included alerts already closed". Alerts never got that fix. The list itself is unfiltered too, so the queue mixes closed alerts in with new ones. Today's tenant has 0 closed alerts, which is why the gates are green.

**Suggested fix:** Send the same `status: 'new,ack'` Home sends, on both the list query and the two facet queries, or change the header wording so it does not claim "now" over an all-time population.

---

## [minor] 'Show older' gives no sign anything is happening on a slow connection

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:187-196`

**Owner sees:** On a weak signal the owner taps 'Show older', the button fades slightly, and nothing else happens for a long time. They tap again (ignored), decide the app is stuck, and back out — losing the page that was on its way.

The footer control is `<SecondaryButton disabled={state.refreshing} disabledHint="Still loading" label="Show older" onPress={onLoadMore} />`. The only visible change while page two is in flight is SecondaryButton's `opacity: disabled ? 0.5 : 1` (design-system/components/SecondaryButton.tsx:35) — no spinner, no text change, and no live region. The API client retries reads up to `maxGetRetries`, each with its own timeout (services/mobileApiClient.ts:113-126), so that silent stretch can run to tens of seconds.

**Suggested fix:** Swap the label to 'Loading older alerts…' while `state.refreshing`, and mark it `accessibilityLiveRegion="polite"` so a reader hears the state change too.

---

## [minor] The server does still send 'open', so the status word that was just deleted can reach the card — and Home's new filter drops those alerts entirely

**Where:** `apps/mobile/src/redesign-v2/alerts/alertProjection.ts:197`

**Owner sees:** For a tenant whose alerts carry any workflow state other than new, acknowledged or closed, Home says "N need attention" and then shows a list that can never account for all of them, and an alert card can label itself "Open" — a word the rest of the app never uses.

The commit removes `{ open: 'New' }` from `STATUS_LABEL` on the stated grounds that "there is no `open`". But the mobile projection that serves `/api/mobile/v1/alerts` defaults a missing status to exactly that value: `services/mobile-experience/src/projection.ts:99` — `status: (stringField(row, 'status', 'state') ?? 'open').toLowerCase()`, used by `mobile-experience.service.ts:186` for the list. An alert row stored without a status therefore arrives as `'open'`, and line 214 now falls through to `humanizeKey`, printing "Open" — a word the design's vocabulary (New / Acknowledged / Monitoring) does not contain.

The same assumption drives `HomeNavigator.tsx:126`, which now asks for `{ status: 'new,ack' }`. That filter is applied by the alerts service against the raw documents (`services/alerts/src/app.service.ts:84-93`, `$in`), i.e. _before_ the projection supplies the `'open'` default, so such rows are excluded from the fetch. Meanwhile `homeProjection.ts` deliberately defines open as "any status that is not `closed`", and the headline `openAlerts` sums every non-closed bucket of the unfiltered rollup. The request and the projection now disagree by construction: any status outside `new`/`ack`/`closed` is counted in the headline but can never appear as a card beneath it.

Not reproducible against the captured kgf-studio rollup (new:77, ack:1, no other bucket), so this is a latent contradiction rather than a live defect for that tenant.

**Suggested fix:** Either keep the `open` label entry (it is one line and costs nothing when the value never arrives), or make Home's request the negation it claims to want — filter out `closed` server-side rather than enumerating the two statuses this build happens to know.

---

## [minor] A closed alert is labelled "Acknowledged" on the detail screen

**Where:** `apps/mobile/src/redesign-v2/alerts/alertDetailProjection.ts:139`

**Owner sees:** Open an alert someone has already closed and the app says "Acknowledged", not "Closed" — a weaker statement than what actually happened, and it disagrees with the word on the row you tapped.

`SETTLED = new Set(['ack', 'acknowledged', 'closed', 'resolved'])` and `isAlertAcknowledged` returns true for any of them. `AlertDetailScreen.tsx:521-522` uses that single boolean to choose what to render, and the only thing it renders is `<StatusPill icon="check-circle" label="Acknowledged" tone="healthy" />`. Hiding the Acknowledge button on a closed alert is right; asserting that it was acknowledged is a different claim, and the alerts list's own `STATUS_LABEL`/`humanizeKey` path correctly prints "Closed" for the same record — so the row and the screen it opens describe the same alert with different words.

**Suggested fix:** Return the settled _state_ rather than a boolean, and label the pill from it ("Closed" / "Acknowledged").

---

## [minor] An alert the server has already recorded as acknowledged can be reported to the owner as "No alert change was sent"

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:288-293`

**Owner sees:** In the case where the phone's protected storage misbehaves after a successful acknowledge, the owner is told nothing was sent when the alert has in fact been acknowledged on the server — so they press it again, or escalate an alert someone else already cleared.

The `local-error` branch prints "Protected acknowledgement state is unavailable on this device. No alert change was sent." for every reason except `namespace-full`. But the runtime returns `{ status: 'local-error', reason: 'secure-storage' }` from `perform` _after_ the acknowledge call succeeded, when it fails to clear its local intent (mobileAlertAcknowledgementRuntime.ts:150-154: `if (!(await this.removeIntent(authority, alertId))) return { status: 'local-error', alertId, reason: 'secure-storage' }`). On that path the server did receive and apply the acknowledgement. The screen also sets `setAcknowledgedLocally(false)` (line 266) and never calls `reload()`, so the button stays offering "Acknowledge".

**Suggested fix:** Distinguish the post-send storage failure from the pre-send one — e.g. add a distinct reason (`receipt-not-cleared`) in the runtime, and in the screen word it as "Acknowledged, but this device could not record it locally" and still call `reload()`.

---

## [minor] An alert row the server could not read a status for now prints "Open" — a workflow state this product says does not exist

**Where:** `apps/mobile/src/redesign-v2/alerts/alertProjection.ts:197 and :214`

**Owner sees:** An alert whose workflow state the server could not read shows the owner "Open" — a word the product has ruled out of the vocabulary, sitting on the card exactly where "New", "Acknowledged" or "Closed" belongs, and reading as a real state rather than as missing information.

`STATUS_LABEL` was reduced to `{ ack: 'Acknowledged' }` on the grounds that `open` "never arrives". It can: services/mobile-experience/src/projection.ts:99 projects `status: (stringField(row, 'status', 'state') ?? 'open').toLowerCase()`, so any owner-service row missing both `status` and `state` reaches the phone as `open`. Line 214 then does `STATUS_LABEL[alert.status] ?? humanizeKey(alert.status)`, which now renders the literal word "Open". The deliberate humanize-anything policy is right for a genuine unmet workflow state, but `open` here is the gateway's placeholder for "no status readable", not a state the alert is in.

**Suggested fix:** Either keep a mapping for `open` (to "New", matching the gateway default's intent) or, better, stop the gateway defaulting to `open` at projection.ts:99 and have the card show "Status unknown" when no status arrives.

---

## [minor] "Show older" disappears while the queue is holding fewer alerts than the server said exist, and the new test blesses that

**Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:85, asserted by apps/mobile/tests/render/v2/alerts-list-paging.render.test.tsx:121-123 (commit d1b4cb46)`

**Owner sees:** When a new alert lands while the owner is paging back, the list quietly ends up one row short of what the tenant's own counter says exists, and the "Show older" button vanishes — the app tells the owner they have reached the bottom of the queue when it knows it is holding fewer alerts than the server counted.

`const hasMore = total === null ? result.data.length >= PAGE_LIMIT : page * PAGE_LIMIT < total;` — page arithmetic, not a count of what is actually held. `flattenPages` de-duplicates by id, so the list can hold fewer rows than the pages contained. The new test's own fixture is exactly that case: page 1 = alerts 1..50, page 2 = alerts 50..77 (the boundary row repeated, which is what the file's comment says happens on a live queue), `meta.total = 78`. After both pages the list holds 77 distinct rows against a stated total of 78, and `hasMore` is `100 < 78` = false, so the test asserts `queryByLabelText('Show older')` is null. The truncation banner is driven off the same flag, so nothing says the queue is short.

**Suggested fix:** Compare what is actually held against the server's total (`items.length < total`) rather than `page * PAGE_LIMIT < total`, so the offer survives a de-duplicated page.

---

## [minor] The commit message describes about a fifth of what the commit changes

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:161`

**Owner sees:** No direct user impact, but if any of these lands a defect on a phone, nobody bisecting or reading the log will look in a commit titled "stop screens saying the same thing twice". The two genuinely user-affecting defects above are both in code this message does not admit to touching.

The message covers the AlertDetail title, the Plates header line and four test repairs. The diff also contains: a full ScrollView-to-FlatList rewrite of AlertsListScreen (+180/-96, including a new memoised `AlertRow`, `initialNumToRender`, `windowSize`, keyboard handling and a new search-missed footer state); the ScopeContext wiring in AlertsNavigator; a new `dangerHigh` member on the `ChipTone` union plus the marked-Critical chip treatment in AlertChipRail; a landscape layout rework of EvidenceViewerScreen including replacing `HumanLocationLabel` with a raw `Text`; a paging-guard change in `useRecordings.loadMore`; and a new `total`/`readTotal` surface on `useAlerts`. None of these are mentioned.

**Suggested fix:** Split, or at minimum name the FlatList rewrite and the scope wiring in the message — they are the two changes most likely to need reverting.

---

## [minor] `useAlerts` now hands back a `total` nobody reads, and it goes stale the moment the filter changes

**Where:** `apps/mobile/src/redesign-v2/alerts/useAlerts.ts:57`

**Owner sees:** Nothing on a phone today. But the first screen to wire up the intended "Showing 50 of 78" banner will, for the moment between changing the severity chip and the new page landing, print the old filter's denominator — "Showing 12 of 78" when 78 was the count for a filter the owner has already left. Which is precisely the fabricated-total failure the rest of this file is written to avoid.

`totalRef` (:57) is written only inside the loader: `if (total !== null) totalRef.current = total; else if (page === 1) totalRef.current = null;` (:90-91), and read at render time in the return (:133). Nothing clears it when `scope` changes — `scope` is derived at :49 from siteId/severity/category/zoneId, and a scope change resets `page` to 1 (:63) but leaves the ref holding the previous filter's number until the new page-1 response lands. A ref write also does not schedule a render, so the value is only ever observed on whatever render some other state change happens to cause. Grepping the committed tree, no caller reads `total` — `AlertsListScreen` does not, and nothing else consumes the hook. The new `useAlerts.contract.test.mjs` proves `readTotal` alone by regex-extracting the function out of the source file and re-transpiling it, which will silently stop matching the moment the function is reformatted (`source.match(/export function readTotal[\s\S]*?\n}\n/)`).

**Suggested fix:** Reset `totalRef.current = null` whenever the derived `scope` changes (same place `page` is derived, :63), or drop `total`/`readTotal`/the new test file until the shared truncation shape actually carries a slot for it.

---

## [minor] The new High-versus-Critical distinction is a name only — both still paint the identical red

**Where:** `apps/mobile/src/redesign-v2/alerts/alertFilters.ts:81`

**Owner sees:** On this tenant the rail now shows one marked "Critical 0" chip and an unmarked "High 77" chip in the same red — which is a real improvement — but scrolling one row down, all 77 High alert cards still carry the identical red "High" pill with the identical error icon that a genuine Critical would carry. The owner still cannot tell at a glance whether anything grave has arrived.

`SEVERITY_TONE.high` moves from `'danger'` to `'dangerHigh'` (:81) and the union gains the member (:76), but `AlertChipRail.tsx:53` resolves it with `dangerHigh: theme.color.danger` — the same value as `danger` on the line above. The only real difference is that `MARKED_TONE = 'danger'` (AlertChipRail.tsx:24) gives the Critical chip a triangle glyph and a `dangerSoft` fill. Separately, `AlertCard.tsx:19-20` still maps both `critical` and `high` to `{ tone: 'danger', icon: 'error' }`, so every one of the 77 High rows below the rail is still pixel-identical to a Critical row. alertFilters.ts:73-75 says so itself.

**Suggested fix:** Nothing to change in this commit's files; it needs the `dangerHigh`/`dangerHighSoft` token pair in design-system/tokens.ts and a matching member on AlertCard's own `StatusTone` union. Already tracked as open in context/CURRENT_TASK.md — worth confirming this commit did not close it.

---

## [minor] Typing a search that matches nothing is never announced — a screen-reader user gets silence and an empty list

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:157 and :263-273`

**Owner sees:** A blind owner types a plate or a name into the alerts search box. The rows silently disappear and nothing is spoken; they have to swipe forward past the chip rails to discover the sentence that explains why the queue went blank.

This commit adds `searchMissed` (line 157) and renders `No loaded alerts match "…"` as a plain `<Text>` in `ListFooterComponent` (lines 263-273) with no `accessibilityLiveRegion`. The app already uses the pattern where it matters — ErrorState sets `accessibilityLiveRegion="assertive"` (design-system/components/ErrorState.tsx:28) and MediaPlaceholder sets `"polite"` for its preparing state (EvidenceViewerScreen.tsx:499) — so the omission is inconsistent with the codebase's own convention, not with an outside standard.

**Suggested fix:** Put `accessibilityLiveRegion="polite"` on the Text at line 264 (or on the wrapping View at 262).

---

## [minor] The new pull-to-refresh behaviour is documented but never wired, so after "Show older" a pull or a retry still throws the owner back to the newest fifty

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:118-129; apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:124-139`

**Owner sees:** An owner who has tapped "Show older" twice to reach last week's alerts, then pulls down to refresh (or hits "Try again" after a dropped connection), loses every older page and lands back on the newest fifty with no indication that their place was discarded.

Lines 118-124 add an optional `onRefresh` prop with a comment stating that `onRetry` "re-asks for the page that failed, or every older page the owner pressed 'Show older' to reach is thrown away", and line 129 wires `useRefreshControl(state.refreshing, onRefresh ?? onRetry)`. No caller passes `onRefresh`: AlertsNavigator.tsx:124-139 passes only `onRetry={state.reload}`. And `state.reload` in useAlerts.ts:118-123 does exactly the thing the comment says onRetry must not do — `if (page !== 1) setCursor({ scope, page: 1 })`, after which the loader clears the page cache (useAlerts.ts:74-79). The prop is dead and the invariant it describes does not hold in the shipped wiring.

**Suggested fix:** Either delete the unused `onRefresh` prop and correct the comment to describe what `state.reload` actually does, or pass a real page-1 refresh from AlertsNavigator and give `onRetry` a same-page retry so the two stop being the same function.

---

## [minor] Every word in the evidence viewer stops growing at 1.5x, so the owner who enlarged their phone's text gets smaller captions here than anywhere else in the app

**Where:** `apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:33, :273, :374, :387, :510`

**Owner sees:** An older owner running their phone at the largest text size reads every other empty-state sentence in the app at full size, then opens an alert's evidence and finds the one sentence telling them there is no photo rendered noticeably smaller than the rest of the interface.

`EVIDENCE_MAX_FONT_SCALE = 1.5` (line 33) is applied to the media tab labels (273), the camera-name caption (374), the location caption (387) and the MediaPlaceholder sentence (510). The cap is well reasoned for the two captions painted over the picture and for the side-by-side buttons. It is harder to justify at line 510: MediaPlaceholder is the sole content of the frame in the "No still image was captured for this alert." / "No video was captured for this alert." states, it is centred, it wraps freely, and there is no picture underneath for it to cover.

**Suggested fix:** Drop `maxFontSizeMultiplier` from the MediaPlaceholder Text (line 510) and keep the cap on the two overlay captions and the two buttons, where it is earning its keep.

---

## [minor] The Alerts header can name one site while the list shows another's alerts

**Where:** `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:62`

**Owner sees:** On the Alerts tab the site name at the top of the screen can name a place whose alerts are not the ones listed underneath it, with nothing but a 7px dot to say so.

`const scopedSiteId = filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined);` makes the top-bar scope a _fallback_: the Filter sheet's site always wins. But the top bar keeps drawing `ScopeSelector` (TopBar.tsx:87 — AlertsListScreen calls `AppShell title="Alerts"` with no `onBack`, so it is a tab root), and ScopeSelector.tsx:117 renders `scopeLabel(scope)` unconditionally. Pick "Warehouse" in the Filter sheet, then switch the top bar to "Reception": the header reads Reception, every other tab switches to Reception, and Alerts keeps serving Warehouse. The only signal is the small dot on the Filter pill (AlertChipRail.tsx:175).

**Suggested fix:** Either let the header scope win and clear `filters.siteId` when the scope changes, or show the sheet's chosen site by name on the screen (not only as a dot) so the two are never read as one.

---

## [minor] The Critical chip carries a warning triangle and a red fill even when the count inside it is zero

**Where:** `apps/mobile/src/redesign-v2/alerts/components/AlertChipRail.tsx:68-104`

**Owner sees:** Glancing at the Alerts tab, the eye lands on a red warning-triangle chip that, read closely, says zero — while the 77 alerts that actually exist sit in the plain chip next to it.

`const marked = chip.tone === MARKED_TONE;` with `MARKED_TONE = 'danger'` (line 24) and `SEVERITY_TONE.critical = 'danger'` (alertFilters.ts:80). The mark is keyed to the tone, never to `chip.count`, so `backdrop = theme.color.dangerSoft` and the `attention` triangle (lines 97-104) are painted on the Critical chip permanently. On tenant kgf-studio the captured rollup is critical 0, high 77 (pinned in the new alertFilters.contract.test.mjs:17-23): the rail draws a red-tinted, triangle-marked "Critical 0" beside a plain outlined "High 77". The commit's stated aim was to stop 77 High chips reading as a critical storm; the result puts the alarm styling on the one bucket that is empty.

**Suggested fix:** Gate the mark on there being something to mark: `const marked = chip.tone === MARKED_TONE && (chip.count ?? 0) > 0;` — an unknown count (null) then stays unmarked too, which is the honest default.

---
