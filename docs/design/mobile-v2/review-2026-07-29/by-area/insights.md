# insights — 25 findings (pre-verification)

## [blocker] Camera availability tells the owner that broken (or unreadable) cameras are "paused, not down" — and Home calls the same cameras "Not working properly"

**Where:** `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:624 (with apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:322-324,350)`

**Owner sees:** Open Insights on a tenant whose camera health the backend cannot read and the card says, at the same time, that no cameras are available (big red 0%) and that every one of them was deliberately paused and is fine. Home says those cameras need attention. Two screens of one app give the owner opposite stories about the same five cameras, and the Insights one invents an owner action ('you paused these') that the product has no concept of.

`projectCameraAvailability` maps the wire's `degraded` status onto a field it names `paused` (analyticsProjection.ts:350 `paused: count('degraded')`), and the screen prints it as a reassurance: "Offline is not the same as paused — ${cameras.paused} are paused, not down." Nothing on the wire carries a paused state. `MobileAnalyticsCamera['status']` is only `'online' | 'offline' | 'degraded'` (services/veyvizPorts.ts:102), and the server produces `degraded` as its catch-all: services/mobile-experience/src/projection.ts:70-74 is `rawStatus.includes('offline') ? 'offline' : rawStatus.includes('online')||rawStatus.includes('healthy') ? 'online' : 'degraded'` — so a missing status field, or a literal 'unknown', becomes `degraded`. The same app already reads that value the opposite way: apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:31 renders `degraded: { tone: 'warning', icon: 'attention', label: 'Not working properly' }`, and home/homeProjection.ts:159-163 and home/attentionRanking.ts:162 both count degraded as a fault worth putting on the attention list. The card also excludes those cameras from `available` (only `count('online')` counts), so the same block prints "0 of 5 cameras available" in a red 0% ring (cameraRingColor, line 438: `percentage < 60 → danger`) directly above "5 are paused, not down".

**Suggested fix:** Drop the invented 'paused' state. Rename the field to what the wire means — cameras whose health is degraded or unreadable — and say so: "N not reporting normally", tone warning, matching SiteOverviewScreen.tsx:31. If a genuine paused state is wanted, it needs a wire field first.

---

## [major] The alert-analytics 'still needs someone' count uses a status spelling ('acknowledged') that doesn't match the confirmed wire vocabulary ('ack'), and no test ever exercises the real token

**Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts (RESOLVED_STATUSES, in projectAlertAnalytics) and apps/mobile/src/redesign-v2/insights/analyticsProjection.contract.test.mjs`

**Owner sees:** If the Insights alerts card's status breakdown reuses the same status vocabulary as the alerts list (very likely, same domain), every alert the owner has already acknowledged still gets counted in the 'still needs someone' figure on the card - an owner who has cleared their queue sees a number claiming work is outstanding when it isn't. The test suite stays green even though this is wrong, because it never checks the one status value that matters.

RESOLVED_STATUSES = new Set(['resolved', 'closed', 'acknowledged', 'dismissed', 'cleared']). CURRENT_TASK.md's own captured wire truth for this tenant is 'alert vocab is new|ack|closed (NO "open")' - the real token is 'ack', not 'acknowledged'. Every test added for this function only exercises 'new', 'closed', and a made-up 'escalated_to_guard' key - never 'ack', the one real status value this set is supposed to match but doesn't. Searching the test file for the literal 'ack' status token returns nothing.

---

## [major] The new plate-masking function fully unmasks any plate of 4 characters or fewer, contradicting the standing 'masking is default, last 2 chars only' rule, and it has zero test coverage

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:83-99 (maskPlateForList)`

**Owner sees:** For a short plate (a real format in several regions, and just as real is a partial/garbled OCR read that happens to land at 4 characters), the Plates screen shows the complete, unredacted plate number instead of masking it - exactly the personal-data exposure the masking rule exists to prevent, and nothing in this commit's tests would flag it if it regresses further or is copied elsewhere.

'if (trimmed.length <= 4) return trimmed; // too short to mask without hiding all of it' - for any plate 4 characters long or shorter, the full, unmasked plate is returned instead of the last-2-characters mask CURRENT_TASK.md states as the standing default. This commit adds no test file or test case for maskPlateForList at all - no assertion anywhere covers the short-plate branch, so a real personal-data-masking rule violation ships with no test that could ever have caught it.

---

## [major] The 7-bar trend chart always overflows its own box — the tallest bar pushes out of the chart area, and at large font the day labels get eaten

**Where:** `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:178-224`

**Owner sees:** On the Insights panel, the tallest bar in the little week chart either sticks up into the big numbers above it or is chopped off at the top. An owner who has made their phone text large sees the day labels and bars collide into an unreadable strip.

The row is `height: 72` (line 187). Each column is `height: '100%'` with `justifyContent: 'flex-end'` (lines 194-199) and contains a bar whose height is a percentage of that same 72 (`height: `${...}%`` line 208) PLUS a caption label under it (lines 213-222) plus a 4dp gap. The tallest point always renders at 100%, so its column needs 72 + 4 + ~14 = ~90dp inside a 72dp box. Neither child can shrink (a percentage height and an auto-height Text, both flexShrink 0), so with flex-end packing the excess spills out of the top of the chart. At a 200% font scale the caption grows to ~28dp, so the box overflows by ~32dp and even a 60%-tall bar no longer fits. Depending on which ancestor clips, the bar either draws over the figures above it or is cut off — a cut-off tallest bar also breaks the only thing the chart is for, relative height.

**Suggested fix:** Give the bar its own flex-1 track above the label instead of sizing it against the whole 72dp box (wrap the bar in a `flex: 1` view and let the percentage apply inside that), so the label always has its own room and the chart scales with the font.

---

## [major] A screen reader reads plate rows as a string of "bullet bullet bullet", and never says the vehicle is on a watchlist

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:366`

**Owner sees:** A blind owner swiping the plate list hears "bullet bullet bullet bullet A B, Main Gate, in, 10:32" for every row, and is never told which of those vehicles is on the watchlist — the one fact the list exists to surface.

`const plate = visit.plateText ? maskPlateForList(visit.plateText) : '—'` now feeds the masked string straight into the row's accessible name at line 370: `accessibilityLabel={[plate, where, direction, time].join('. ')}`. `maskPlateForList` (lines 96-112) replaces every hidden character with '•', so the spoken name of each row begins with four to eight "bullet" announcements before the two readable characters. Separately, the `Pressable` carries its own `accessibilityLabel`, which replaces its children for assistive tech — so the `StatusPill` at line 397 that marks a visit as watchlist/restricted (the only reason to look at the row) is never spoken, while a sighted user gets it as a coloured pill.

**Suggested fix:** Build the row's accessible name from the unmasked-but-spoken-safe parts: say "Plate ending A B" instead of the bullet string, and append the disposition label (`disposition.label`) so the watchlist/restricted state is spoken as well as coloured.

---

## [major] The plate search box lost its name: nothing on screen or spoken says what to type once you start typing

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:187-192`

**Owner sees:** A screen-reader user lands on an edit box that announces no purpose. Any user who types one character and gets interrupted comes back to a box with a stray letter in it and nothing anywhere saying it is the plate search.

The visible label was replaced with `label=""` plus `placeholder="Search a plate number"`. `TextField.tsx:56` sets `accessibilityLabel={error ? ... : label}`, i.e. the field's accessible name is now the empty string — an explicit empty content description rather than an absent one, which suppresses the fallback a screen reader would otherwise build from the hint. `TextField.tsx:31-39` also still renders an empty `<Text>` above the box. The placeholder is the only remaining description, and a placeholder disappears the moment the first character is typed.

**Suggested fix:** Give `TextField` an `accessibilityLabel` fallback to `placeholder` when `label` is empty, and skip rendering the label `<Text>` when the string is empty.

---

## [major] An outage, an empty camera scope, or a missing permission all render as a green tick and "Once activity is recorded at this site, insights appear here" — the two causes the commit says it fixed are the two it cannot reach

**Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:473-491 (rendered at InsightsHomeScreen.tsx:470-473)`

**Owner sees:** An owner whose account has no camera permission on a site, or whose analytics backend is down, opens Insights and sees a green check mark and "Nothing to show yet — once activity is recorded at this site, insights appear here." They go and wait for activity that is already happening, instead of calling their administrator or reporting an outage. For kgf-studio, which has data behind every feature, this is the reading the owner would get from any scope or backend hiccup.

`analyticsEmptyReason` has three branches. Branch 1 fires only when `sections.every((section) => section.reason === 'forbidden')`. The server never produces that: only the alerts and lpr sections are ever given `'forbidden'` (mobile-experience.service.ts:762, :766); overview/cameras/occupancy go through `analyticsSectionFromSettled`, which sets `'owner_unavailable'` (line 1229). So "Not available to you" is unreachable. Branch 2 fires only when `cameras.status !== 'unavailable' && cameras.cameras.length === 0` — but the actual no-cameras-in-scope path is mobile-experience.service.ts:676-682, which returns `unavailableAnalyticsSection('camera_scope_empty')` for all five sections, so the cameras section IS 'unavailable' and branch 2 is skipped too. Both real causes fall to branch 3. InsightsHomeScreen.tsx:470-473 then renders it with `icon="check-circle"` — a tick. A total backend outage (all six upstream calls rejected → every section 'owner_unavailable') lands in exactly the same place. The commit message claims "empty state blamed lack activity when real cause no cameras in scope or no permission"; the branches added resolve the symptom shape but not either named cause.

**Suggested fix:** Branch on the reasons the server actually emits: `camera_scope_empty` → "No cameras are assigned to you here"; `owner_unavailable` on every section → "These figures could not be loaded" with the retry action, not an empty state; keep `forbidden` for the alerts/lpr sections individually. And never use `check-circle` for a state that is not 'all clear'.

---

## [major] The availability ring states a percentage computed from only the first 100 cameras

**Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:351-352 (rendered at InsightsHomeScreen.tsx:573, 592, 665)`

**Owner sees:** An owner with more than 100 cameras reads a single confident availability figure — the biggest, most coloured thing on the card — that was worked out from a third of their estate. If the truncated 100 happen to be the healthy ones the ring goes green while sites they cannot see are dark, and the per-site rows under it under-count every site.

`percentage: Math.round((available / cameras.length) * 100)` is computed over `section.cameras`, which the server truncates with `.slice(0, 100)` (mobile-experience.service.ts:756) and the client contract caps at 100 (veyvizPorts.ts parseAnalyticsSection). The code knows this — `capped: cameras.length >= CAMERA_PAGE_CAP` — and hedges exactly one of the four things it prints: the sentence becomes "N of at least 100 cameras available" (InsightsHomeScreen.tsx:608). The ring itself still prints a bare `${cameras.percentage}%` (line 592), the accessibility label still says `${cameras.percentage} percent available` (line 573), the ring colour is chosen from it (line 438), and every "By site" row still prints an unhedged `${site.online} of ${site.total}` (line 665) built from the same truncated array (projectCameraSites).

**Suggested fix:** When `capped` is true, withhold the ring percentage and the per-site totals rather than hedging only the sentence — show the counts as floors ("at least N of at least M") or drop the ring, and colour it neutral.

---

## [major] Number-plate rows never tell a screen reader that a vehicle is on the watchlist

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:401`

**Owner sees:** A blind owner swiping down the plate list hears "bullet bullet 34. Main Gate. In. 29/07/2026, 21:10" for a flagged vehicle and exactly the same shape of sentence for a routine one. The flag that says "this car should not be here" exists only as a coloured pill.

`LnprRow`'s Pressable carries `accessibilityLabel={[plate, where, direction, time].join('. ')}`. Pressable is `accessible` by default, so it is one accessibility node and its children are not announced separately — including the `StatusPill` at line 428 that carries `disposition.label` ('Watchlist' / 'Unknown' / 'Known' / '—'). The disposition is the only reason to look at this list, it is computed right above at line 393, and it is the one field omitted from the label.

**Suggested fix:** Put it first, where the eye reads it: `[disposition.label, plate, where, direction, time].join('. ')`.

---

## [major] Home says 78 open alerts, Insights says 77 still open, for the same tenant at the same moment

**Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:272`

**Owner sees:** The owner reads "Open alerts 78" on Home, opens Insights from the same header, and is told 77 are still open. Neither screen explains the difference, and an acknowledged-but-unresolved alert vanishes from one count while staying in the other.

This commit moved 'ack' into the resolved set: `const RESOLVED_STATUSES = new Set(['closed', 'ack', 'resolved', 'dismissed', 'cleared']);`, and `activeNow` sums every status bucket not in that set (analyticsProjection.ts:311-313), rendered as "Still open" (InsightsHomeScreen.tsx:543). The same commit defines open the opposite way on Home: `const OPEN_ALERT_STATUSES = { status: 'new,ack' };` (HomeNavigator.tsx:125) and `function isOpen(alert) { const status = readString(alert, 'status'); return status !== null && status !== CLOSED_STATUS; }` with `CLOSED_STATUS = 'closed'` (homeProjection.ts:75, 82-86). Home's headline sums every rollup bucket except 'closed' (homeProjection.ts:142-145), so 'ack' counts as open there. The commit's own test fixtures pin both: `assert.equal(projected.activeNow, 77)` for a new:77/ack:1 account (analyticsProjection.contract.test.mjs:224) against Home's rollup fixture of new:77 + ack:1 (homeProjection.contract.test.mjs:206-208). Both are green; they contradict each other.

**Suggested fix:** Pick one definition of "needs the owner" and share it. If 'ack' is still open (which is what the Alerts queue and Home assume), drop 'ack' from RESOLVED_STATUSES; if it is not, Home's OPEN_ALERT_STATUSES and isOpen have to change with it.

---

## [major] Insights now reads "77 still open" where Home reads "78 open alerts", and acknowledging an alert makes it vanish from the still-open figure

**Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:272`

**Owner sees:** The owner acknowledges an alert — meaning "I have seen this, I am dealing with it" — and the Insights card immediately counts it as no longer open, while Home still counts it. Two screens give two different answers to "how many alerts still need me", and the smaller number is the one that decides whether the owner stops looking.

`const RESOLVED_STATUSES = new Set(['closed', 'ack', 'resolved', 'dismissed', 'cleared']);` — 'ack' was added to the resolved set. `activeNow` (lines 311-316) is the sum of every status bucket NOT in that set, and it is rendered at `InsightsHomeScreen.tsx:553` under the caption `still open` (line 555) with `accessibilityLabel={`Still open: ${alerts.activeNow}`}`. Everywhere else in the app 'ack' is open: `homeProjection.ts` defines `const CLOSED_STATUS = 'closed'` and `isOpen(alert) => status !== 'closed'`, and `HomeNavigator.tsx:141` asks the server `const OPEN_ALERT_STATUSES = { status: 'new,ack' }` for exactly the population it calls open. On the captured tenant (new: 77, ack: 1) Home's "Open alerts" tile and the Home headline read 78 while the Insights alert card reads 77 for the same alerts at the same moment. The three extra strings kept in the set ('resolved', 'dismissed', 'cleared') are not in the wire vocabulary at all.

**Suggested fix:** Drop 'ack' from `RESOLVED_STATUSES` so 'closed' is the only status that clears an alert, matching `homeProjection.ts`'s `CLOSED_STATUS` and `HomeNavigator`'s `status: 'new,ack'`. If the product genuinely wants an unacknowledged figure, it needs its own caption ("not yet acknowledged"), not the caption "still open".

---

## [major] The Insights overlay draws under the status bar at the top and under the gesture bar at the bottom

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/insights/InsightsOverlay.tsx:106`

**Owner sees:** Tapping the chart button anywhere in the app opens Insights with the back arrow and the word "Insights" tucked up behind the clock and the notch, and the bottom of the last card sitting in the swipe-up strip. Reaching for the bottom of the page swipes the owner out of the app instead.

`<Modal animationType="slide" onRequestClose={close} visible={open}>` is a full-screen, non-transparent Modal, so it draws in its own native window outside the `SafeAreaView edges={['top','right','left']}` in App.tsx:130. The body it renders, InsightsHomeScreen, goes straight to `AppShell onBack={onClose} title="Insights"` (InsightsHomeScreen.tsx:761), and AppShell/TopBar apply only `paddingVertical: theme.spacing.xs` (design-system/components/TopBar.tsx:60-66) — no top inset. Its ScrollView ends at `padding: theme.spacing.md` (InsightsHomeScreen.tsx:803) — no bottom inset. Nothing in this file or its children calls `useScreenInsets`. Every other full-screen Modal in the app does handle it: live/FullscreenLiveScreen.tsx:148 reads `useScreenInsets()` and adds it to both the top row and the action bar.

**Suggested fix:** Read `useScreenInsets()` in InsightsHomeScreen and add `insets.top` to the AppShell header padding and `insets.bottom` to the ScrollView contentContainerStyle, the same way FullscreenLiveScreen already does for its own Modal.

---

## [minor] The camera-availability percentage is clipped inside a fixed 58dp circle at large font

**Where:** `apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:571-594`

**Owner sees:** An owner with large system text sees a coloured circle with a broken or half-hidden number in it on the Camera availability card. The sentence beside it still reads "4 of 5 cameras available", so nothing is lost outright — it just looks broken.

The ring is `height: 58, width: 58` with a 3dp border, and the text inside is plain `fontSize: theme.fontSize.label` with no `numberOfLines`, no `adjustsFontSizeToFit` and no scale cap. Text scales with the system font setting by default; "100%" at a 200% scale needs roughly 60dp of width against ~52dp of interior, so it wraps to a second line and is then clipped by the fixed height.

**Suggested fix:** Size the ring from the text (padding plus `aspectRatio: 1`) instead of a hard 58dp, or add `numberOfLines={1}` with `adjustsFontSizeToFit`.

---

## [minor] The vehicle photo loads with no indication and no time limit

**Where:** `apps/mobile/src/redesign-v2/insights/VehicleVisitDetailScreen.tsx:130-156`

**Owner sees:** On a bad connection the visit screen simply has no picture and says nothing about it — identical to a visit that has no photo at all. The owner has no way to tell whether to wait, retry, or accept that no image exists.

`useVisitPhoto` starts with `uri = null, failed = false` (lines 40-41) and the render is `photo.uri ? <Image/> : photo.failed ? <Text>could not be loaded</Text> : null`. There is no third state for "fetching", and `loadPreview` is awaited with no timeout — only `.catch` sets `failed`. A request that hangs on a weak connection never resolves and never rejects, so the branch stays `null` forever.

**Suggested fix:** Add a pending state that renders the existing `LoadingSkeleton` in the photo's place, and settle to `failed` after a bounded wait so the "could not be loaded" line (which already exists) actually appears.

---

## [minor] The Number plates card prints a 16-digit average dwell time in display-size type

**Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:204-211 (fallback in `namedMetrics`), with VEHICLE_METRIC_LABELS at :392-397`

**Owner sees:** The Number plates card shows something like "7.333333333333333" as one of its headline figures next to "842 visits". It reads as a broken screen, and it undermines the numbers beside it that are correct.

The server's LPR section sends five metrics — `numericMetrics(row, ['totalVisits','uniqueVehicles','monitoredHits','restrictedHits','averageDwellMinutes'])` (mobile-experience.service.ts:1327-1333). `VEHICLE_METRIC_LABELS` names only the first four, so `averageDwellMinutes` falls into the `rest` branch, which passes the raw value through `formatMetricValue` (`return `${value}${unit ?? ''}``, line 49) with no rounding and no unit, and labels it `humanizeKey(...).toLowerCase()`→ "average dwell minutes". It is then rendered by`Figure`at`fontSize.display` in heavy weight. A JavaScript float average such as 7.333333333333333 prints in full. (At HEAD the same fallback was fenced off for the Overview card via OVERVIEW_EXCLUDED_KEYS; the LPR card was not.)

**Suggested fix:** Add `{ key: 'averageDwellMinutes', label: 'minutes on site, on average' }` to VEHICLE_METRIC_LABELS and round non-integer metric values in `formatMetricValue` (one decimal place).

---

## [minor] A short plate is printed in full in the list, and the leading group of a spaced plate is never masked

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:83-101`

**Owner sees:** Someone glancing over the owner's shoulder at the Plates list can read a short or partially-read registration in full, and can read the region code of every longer one. The screen is a glance-past surface where the masking is supposed to be doing the work.

The standing constraint is that the list shows the last two characters only. `maskPlateForList` does two other things: `if (trimmed.length <= 4) return trimmed;` (line 85) returns the whole value unmasked, and in the multi-group branch `if (index === 0) return group;` (line 93) leaves the first space-separated group legible — so "KA 01 AB 1234" becomes "KA •• •• ••34", i.e. the region code plus the last two. `plateText` is read straight from `plateText | plate | licensePlate` (lnprProjection.ts:61) with no normalisation, so whether spaces arrive is up to the LPR service, and a partial OCR read of four characters or fewer is printed whole.

**Suggested fix:** Strip spaces before deciding, and apply one rule: everything but the last two characters becomes bullets, whatever the length. If the plate is two characters or fewer, show nothing rather than all of it.

---

## [minor] A masked plate is announced as a run of bullet characters

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:397 and :401`

**Owner sees:** A blind owner scanning plate activity hears rows that all begin with the same noise, and cannot tell a plate that was read but hidden from one the cameras never got.

`maskPlateForList` (lines 83-100) produces strings like `KA •••• ••34`, and that exact string is both painted (line 426) and pushed into the row's `accessibilityLabel` (line 401). A row whose plate could not be read at all uses `'—'` (line 397), which speaks as nothing or as "dash". So the two states — masked-for-privacy and not-known — are indistinguishable by ear, and every masked row starts with either a stream of "bullet, bullet, bullet" or silence depending on the reader's punctuation verbosity.

**Suggested fix:** Speak the masking in words rather than in glyphs: `visit.plateText ? `Plate ending ${visit.plateText.trim().slice(-2)}` : 'Plate not read'` for the accessibility label, keeping the bullet form for what is drawn.

---

## [minor] Plate rows still print a full date on every line; the compact age token added here is wired to nothing

**Where:** `apps/mobile/src/redesign-v2/insights/lnprProjection.ts:100`

**Owner sees:** Scanning the Number plates list, every row still ends in a full local date and time like "28/07/2026, 3:00:12 pm" — twenty characters differing in a few digits, row after row — instead of "34m" / "2h". Same on a visit's entry/exit history.

The commit adds `export const formatLnprVisitAge = formatAlertAge;` with a comment (lnprProjection.ts:83-90) stating as fact that "F5's list and F6's history use `formatLnprVisitAge` instead" of the full date. No screen imports it — the only references in the tree are the export itself and its own tests (lnprProjection.contract.test.mjs:22-34). The list row still calls `const time = formatLnprOccurredAt(visit.occurredAt);` (LnprListScreen.tsx:394) and prints it in the row caption (line 446), and the detail screen's entry/exit history rows still call `{formatLnprOccurredAt(entry.occurredAt)}` (VehicleVisitDetailScreen.tsx:248) — `formatLnprOccurredAt` is `parsed.toLocaleString()` (lnprProjection.ts:93). The passing test and the assertive comment make the fix look shipped when nothing on screen changed.

**Suggested fix:** Use `formatLnprVisitAge(visit.occurredAt)` in LnprRow (LnprListScreen.tsx:394) and in the history rows (VehicleVisitDetailScreen.tsx:248), leaving `formatLnprOccurredAt` for the detail header only — or delete the helper and correct the comment.

---

## [minor] Every plates row still prints a full local date; the compact age helper added for it is wired to nothing

**Where:** `apps/mobile/src/redesign-v2/insights/lnprProjection.ts:100`

**Owner sees:** The plates list and the visit history still repeat a twenty-character date-and-time on every single row, which is the finding this change cites. Nothing on screen changed.

`export const formatLnprVisitAge = formatAlertAge;` was added with three contract tests, and the comment eight lines above it states "F5's list and F6's history use `formatLnprVisitAge`". They do not. `LnprListScreen.tsx:394` still reads `const time = formatLnprOccurredAt(visit.occurredAt);` and `VehicleVisitDetailScreen.tsx:248` still renders `{formatLnprOccurredAt(entry.occurredAt)}` on every entry/exit history row. `git grep formatLnprVisitAge` at this commit returns only the definition, its comment, and its own test file.

**Suggested fix:** Point `LnprListScreen`'s row and `VehicleVisitDetailScreen`'s history rows at `formatLnprVisitAge` (keeping `formatLnprOccurredAt` for the detail header), or delete the alias and its comment so the source stops claiming a change that is not there.

---

## [minor] Two new occupancy figures are projected and contract-tested but never drawn on the card the test names

**Where:** `apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:453`

**Owner sees:** Nothing on screen changed for dwell time or active zones. The risk is the next reader: a green test whose name asserts a screen behaviour that does not exist is the same trap the repo has been bitten by before.

`ProjectedOccupancy` gained `avgDwellMinutes: string | null` and `activeZones: string | null`, and the new test is named "avg dwell time and active zones surface in the Occupancy card when the wire sends them". The Occupancy card at `InsightsHomeScreen.tsx:689-711` renders `occupancy.peopleNow` and the caption "people here now" and nothing else; `git grep avgDwellMinutes` in `redesign-v2` finds no reader. The load-bearing half of the same change — `OVERVIEW_EXCLUDED_KEYS` at analyticsProjection.ts:229, which stops the same occupancy number being printed a second time under a different name in the Overview card — is correct and does reach the screen (verified against `mobile-experience.service.ts:742-783`, where one `kpiMetrics` set is packed into both sections).

**Suggested fix:** Either render the two figures beside "people here now" on the Occupancy card, or drop them from `ProjectedOccupancy` and rename the test to what it actually checks (the projection reads them).

---

## [minor] A short registration is printed in full in the plates list

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:85`

**Owner sees:** A vehicle with a short registration appears on the plates list with its whole number readable to anyone glancing at the phone, on a screen whose stated rule is that only the last two characters are ever legible.

`if (trimmed.length <= 4) return trimmed; // too short to mask without hiding all of it` — `maskPlateForList` returns any registration of four characters or fewer completely unmasked, and for a space-grouped plate it also returns the first group verbatim (`if (index === 0) return group;`). The commit message states "the plates list masks every plate to its last two characters". This helper is unchanged by this commit, but the commit's own privacy reasoning at LnprListScreen.tsx:280-285 ("every plate this screen prints is masked") rests on it.

**Suggested fix:** Mask down to the last two characters regardless of length (a 3-character plate becomes one bullet plus two characters), or state the exception in the helper's contract test so it is a decision rather than a gap.

---

## [minor] The plate list still shows the state/RTO group in full, and this commit pinned that as the expected output

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:83`

**Owner sees:** Anyone glancing at the owner's phone over their shoulder reads the region code of every vehicle on the list, and a short registration in full - on the screen whose whole point is that plates stay masked until you open a visit.

maskPlateForList returns the first space-separated group untouched (`if (index === 0) return group;`), so 'KA05 MH 2231' renders as 'KA05 •• ••31'. The standing rule is that the list shows the last 2 characters only. This commit's test change (tests/render/v2/lnpr.render.test.tsx) now asserts 'KA05 •• ••31' as correct, which locks the leak in. Separately, the early return `if (trimmed.length <= 4) return trimmed;` prints a short registration completely unmasked. The masking function itself was not touched by this commit - the finding is that the commit blessed it.

**Suggested fix:** Mask every group except the final two characters, and drop the <=4 early return in favour of masking whatever is left. Tighten the render test in the same change.

---

## [minor] Insights clips its own chart labels and availability figure at large text sizes

**Where:** `E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:188 and :580`

**Owner sees:** An owner who has turned their phone's text size up opens Insights and finds the seven-day chart's day labels crushed into the bars, and the big availability ring showing a number spilling over its own edge.

TrendBars pins its row to `height: 72` while each column stacks a percentage-height bar and a `numberOfLines={1}` caption inside `height: '100%'`; at 200% system text the caption grows but the 72 does not, so the labels are squeezed into (or over) the bars. The camera-availability ring at line 580 is a fixed `height: 58, width: 58` circle containing `{cameras.percentage}%` at `fontSize.label` (13) — at 200% that text is ~26px and "100%" no longer fits inside the ring. Neither carries the `maxFontSizeMultiplier` guard that live/components/CameraPreviewCard.tsx:25 and alerts/EvidenceViewerScreen.tsx:33 both apply for exactly this reason.

**Suggested fix:** Either cap these two with `maxFontSizeMultiplier={1.5}` like the tiles and the evidence viewer, or let the containers size themselves (drop the fixed 72 / 58 in favour of minHeight plus padding).

---

## [minor] Number plates of four characters or fewer are printed unmasked in the list

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:85`

**Owner sees:** Most plates in the list read as ••••34, but a short one is printed in full where anyone glancing at the phone can read it — the one row in the list that is not protected.

`if (trimmed.length <= 4) return trimmed; // too short to mask without hiding all of it` — the early return in `maskPlateForList` hands the full registration straight to the row's monospace `<Text>` (line 392, 403-414). The standing rule is that masking is the default and the list shows the last two characters only; here the rule is inverted for exactly the plates that are shortest and most memorable (vanity and some non-Indian formats).

**Suggested fix:** Mask down to the last two characters for any plate longer than two: `trimmed.length <= 2 ? trimmed : bullets + trimmed.slice(-2)`.

---

## [minor] The first group of a spaced plate is shown in full, not just the last two characters

**Where:** `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:88-97`

**Owner sees:** Plates on the list are less hidden than the rule says: the region code stays readable on every row, so a plate is identifiable to a much smaller set than "last two characters" implies.

`if (index === 0) return group;` inside `maskPlateForList`'s group map. An Indian plate "KA 01 AB 1234" renders as "KA •• •• ••34" — four legible characters, not two. The file's own comment defends this as keeping "the shape" readable, but the standing constraint is stated as last two characters only, and a state/region code is a real narrowing of who the vehicle could belong to.

**Suggested fix:** Mask the leading group like the middle groups, or drop the grouping entirely and mask the whole string to its last two characters.

---
