# home — 29 findings (pre-verification)

## [blocker] Picking one site on Live makes the Business page report the whole business as having one site

**Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:232`

**Owner sees:** An owner with six sites picks "Reception" on the Live tab, then later opens Home and taps the business name. The page headed with their business name and logo tells them they have 1 site, lists one site card, and calculates "All clear" for the entire business from that one site — while five other sites, their cameras and their alerts are simply not counted and nothing says so.

The loader now narrows the site list to the stored scope: `const sites = siteId ? sitesResult.data.filter((site) => site.id === siteId) : sitesResult.data;` and passes that narrowed array into `projectHome({ ..., sites, ... })` (HomeNavigator.tsx:252). `projectHome` derives the portfolio-wide site count from exactly that array — `const siteCount = !capped.sites && sites.length > 0 ? sites.length : null;` (homeProjection.ts:264) — and that single number is what the Business page prints: `<MetricCard label="Sites" value={model.siteCount} />` (BusinessOverviewScreen.tsx:129). The same narrowed array also drives the business-wide status pill, `const tone = toneForBusiness(model.sites);` (BusinessOverviewScreen.tsx:100), and the "Sites" list beneath it (BusinessOverviewScreen.tsx:147). The comment sitting directly above the tile still asserts the opposite — "Every site the business has, not just the ones listed below" — which was true before this commit and is false after it. The scope is global and persisted across launches (state/ScopeContext.tsx:37-66), so this is the steady state for anyone who has ever picked a site, not a transient.

**Suggested fix:** Keep the scope out of the business-wide facts: pass the full `sitesResult.data` into `projectHome` for `siteCount`/site list purposes and carry the scoped site separately, or stop routing the scoped model into BusinessOverviewScreen and give it its own unscoped load.

---

## [blocker] Picking one site anywhere in the app turns Home and the Business screen into a one-site view that still speaks for the whole business

**Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:232`

**Owner sees:** An owner filters Live to "Reception", goes back to Home, and Home now describes only Reception while looking exactly like the whole-business screen. Tapping the business badge opens a screen headed with the business name that says "Sites 1" for a business with six, lists one site card, and can show a green "All clear" badge for a business whose other five sites were never looked at. The filter survives closing the app, so it reads as permanent truth rather than a filter.

`const sites = siteId ? sitesResult.data.filter((site) => site.id === siteId) : sitesResult.data;` — the narrowed array is what is handed to `projectHome({ sites })`. `homeProjection.ts:264` then computes `const siteCount = !capped.sites && sites.length > 0 ? sites.length : null`, so `siteCount` becomes 1. `BusinessOverviewScreen.tsx:129` renders `<MetricCard label="Sites" value={model.siteCount} />` and `BusinessOverviewScreen.tsx:100` computes `toneForBusiness(model.sites)`, whose rule is `sites.length > 0 && sites.every(site => site.tone === 'healthy')` → the "All clear" pill. Neither has any idea a filter was applied. Nothing on either screen names the scope: `HomeHeader.tsx` renders only the business name and the switcher action, and `PortfolioHomeScreen.tsx` still titles the tiles "Portfolio status" and the list `Sites in {businessName}`. The scope is persisted per workspace (`state/ScopeContext.tsx`, `veyviz.mobile.v2.scope.<tenant>`) and restored on relaunch, so once the owner picks a site on Live, Plates or Recordings, Home stays narrowed indefinitely. `summariseAttention` also drops to `Your site looks normal.` because `siteCount === 1`.

**Suggested fix:** Keep `sitesResult.data` as the site list and `siteCount`, and pass the scope down as a separate field so the screens can either say "Showing Reception only" or ignore it (Business overview should always answer for the business). At minimum `siteCount`, `toneForBusiness` and the `Sites in {business}` header must be computed from the unfiltered list.

---

## [blocker] Home silently answers for one site — a 6-site business reads "Your site looks normal."

**Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:146-147, 232 (with home/homeProjection.ts:264, home/attentionRanking.ts:246-248, home/components/HomeHeader.tsx:39)`

**Owner sees:** The owner taps "Reception" on the Live tab once, maybe weeks ago. From then on, every time they open the app the first screen says "Your site looks normal", shows one site card, and reports a handful of alerts and cameras — while five other sites and seventy-odd alerts sit outside what the screen is counting. Nothing anywhere on Home says it is only talking about Reception, and the Business page they tap through to says the business has 1 site.

0d22b5bb made Home obey the app-wide site scope: `const scopedSiteId = scope.kind === 'site' ? scope.siteId : undefined;` (HomeNavigator.tsx:147) is fed to getCameras / getAlerts / getAlertAggregate, and `const sites = siteId ? sitesResult.data.filter((site) => site.id === siteId) : sitesResult.data;` (line 232) narrows the site list too. The commit's own comment names the old defect as "with nothing on the screen saying it was answering a wider question than the one just asked" — but no disclosure was added. Home is the one tab root that does not render TopBar/ScopeSelector: PortfolioHomeScreen draws `HomeHeader`, which contains only the business badge, Insights and the notification bell (HomeHeader.tsx:39 onward). Downstream, `siteCount = !capped.sites && sites.length > 0 ? sites.length : null` (homeProjection.ts:264) becomes 1, and `summariseAttention` prints `if (siteCount === 1) return 'Your site looks normal.';` (attentionRanking.ts:247). Business overview, reached from that same header, then renders `<MetricCard label="Sites" value={model.siteCount} />` = 1. The scope is persisted to device storage per workspace (state/ScopeContext.tsx, `veyviz.mobile.v2.scope.<workspace>`), so a site picked once on the Live tab survives app restarts. Two other surfaces changed in this same session do disclose the identical narrowing — InsightsOverlay.tsx:73-77 (`Showing ${site.siteName} — insights cover one site at a time`) and PlatesNavigator.tsx:117-120 — so Home is the outlier, not the pattern.

**Suggested fix:** Either put the same scope control every other tab root has into HomeHeader, or render the one-line disclosure the Insights overlay and Plates card already use ("Showing Reception — these numbers cover one site") whenever `scope.kind === 'site'`. `summariseAttention` should not say "Your site" / "All N sites" from a scoped site list at all.

---

## [major] Every site card shows a green 'signal good' icon beside its camera count, even when no camera is online

**Where:** `apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:119`

**Owner sees:** On the Home list of sites, a site with every camera down still shows a green reception symbol on the same line as the count. Someone scanning the page by colour — which is exactly what the tile and pill above are designed for — reads the site as fine when it is not.

The new footer row hardcodes `<Icon color={theme.color.healthy} name="online" size={15} />` next to the text built at line 50: `${formatCountLabel(site.camerasOnline)} of ${formatCountLabel(site.camerasTotal)} cameras online`. `camerasOnline` is null whenever the camera page was capped, and formatCountLabel renders null as an em dash (state/resourceState.ts:82). The `online` glyph is the broadcast-arcs 'cameras are reaching us' mark (design-system/icons.ts:122). So '0 of 5 cameras online' and '— of — cameras online' both get a green good-signal icon.

**Suggested fix:** Drive the footer icon and colour from the same data the text states: healthy only when camerasOnline equals camerasTotal, warning/danger when some are down, and the neutral 'help' glyph in text2 when the count is unknown.

---

## [major] At 200% font the camera list shows the status but chops off the camera's name

**Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:66-74`

**Owner sees:** An older owner with the phone's text turned up opens a site and sees a list of rows reading 'Load…' and 'Not working properly'. They can see something is wrong but not which camera it is — the one piece of information the row exists to give.

CameraRow is `flexDirection: 'row'` with the name `<Text numberOfLines={1} style={{ ..., flexShrink: 1 }}>` and a `<StatusPill ... label={presentation.label} />` beside it. StatusPill has no flexShrink and its own label does not truncate (design-system/components/StatusPill.tsx:43-53), and the labels are long: 'Not working properly' and 'Status unknown' (SiteOverviewScreen.tsx:20-24). Font sizes are plain numbers (design-system/tokens.ts:16-23) so they scale with the OS setting. At a large scale the pill takes the width it needs and the only shrinkable element is the camera name.

**Suggested fix:** Stack the name and the pill vertically once the row cannot fit (or give the pill's label numberOfLines and a shorter form), so the name keeps its width at large text sizes.

---

## [major] A site page tells the owner "Nothing has happened here recently" using one capped, tenant-wide page of alerts

**Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:157-166`

**Owner sees:** For kgf-studio (78 unresolved alerts, 50 fit on a page), a site whose alerts are all older than the newest fifty shows a Home card saying "Needs attention" or "Status unknown", and then the site's own page says "Nothing has happened here recently." A confident all-clear over a site that has alerts the app simply did not load.

`const incidents = model.attention.filter((item) => item.siteId === site.id);` and then `incidents.length === 0` renders `title="Nothing has happened here recently."`. `model.attention` is built in homeProjection.ts:206-212 from the single 50-row alerts page HomeNavigator fetches (HomeNavigator.tsx:126, `getAlerts(session, undefined, 1, { status: 'new,ack' })`). This commit added `capped.alerts` precisely because that page is a floor, and homeProjection's own test asserts "a capped alerts page cannot call a quiet site all clear" — but the rule was applied only to `SiteSummary.openAlerts` and `tone`, not to this screen's empty state, which sits one tap below the card the rule fixed.

**Suggested fix:** Pass the capped fact into this screen (it is already on the model as `camerasPartial`-style state) and, when the alerts page was capped, word the empty state as "No recent incidents were loaded for this site" — or withhold the section — rather than claiming nothing happened.

---

## [major] Home's headline sentence can still print "50 things need your attention" — the page limit stated as the portfolio total

**Where:** `apps/mobile/src/redesign-v2/home/attentionRanking.ts:222 (reached from apps/mobile/src/redesign-v2/home/homeProjection.ts:235 and :260)`

**Owner sees:** On the first screen the owner checks, the sentence under the greeting reads a hard "50 things need your attention" when the truth is 78 — and when the only reason is a large camera list, nothing on the screen warns that the number is a floor.

`summariseAttention` does `const count = knownTotal ?? items.length;`. `knownTotal` is `attentionTotal`, computed at homeProjection.ts:235 as `openAlerts !== null && !capped.cameras ? openAlerts + cameraFaults : null`. So it is null in two reachable cases: the alert-aggregate fetch failed (HomeNavigator.tsx:135-137 pushes 'alert totals' into `failed` and passes `alertAggregate: null`, making `openAlerts` null), or the camera page came back at the 50 cap. In both, the sentence falls back to `items.length` — the length of the capped 50-row alerts page plus camera faults. homeProjection.ts:229-233 states in its own comment that "Home announced '50 things need your attention'... the alerts page limit, exactly" was the bug being fixed; the fallback that produced it is untouched. With `capped.cameras` alone there is no caveat text either, because `unavailable` stays empty.

**Suggested fix:** Do not fall back to `items.length` when the list it came from was capped. Pass the capped flag into `summariseAttention` (or make `knownTotal` mandatory) and, when no total can be established, say "Several things need your attention" / omit the number rather than printing the page size.

---

## [major] The Business page prints 'Sites 3' above a list of two, and the third site is invisible everywhere else in the app too

**Where:** `apps/mobile/tests/render/v2/business-overview.render.test.tsx:20 and :82 (mechanism in apps/mobile/src/redesign-v2/home/homeProjection.ts:153, :257)`

**Owner sees:** An owner with three sites reads 'Sites 3', scrolls, and counts two. There is no third card to tap, no explanation, and the alerts and cameras belonging to that third site are simply absent from every screen. It reads as a bug in the app rather than as 'we could not get a name for that one'.

The fixture sets `siteCount: 3` with two entries in `sites`, and the test asserts `expect(view.getByText('3')).toBeTruthy()` with the comment '3, not the 2 sites listed below it - the unnamed site still counts'. The count is honest (homeProjection.ts:257 counts the raw array), but homeProjection.ts:153 (`if (!id || !name) continue;`) drops the unnamed site from `siteSummaries` entirely, so it never appears as a card, its cameras never roll into any site card, and it is not reachable from Home or Business. Nothing on the screen says why the number and the list disagree — and the test adds no assertion requiring a disclosure. The app discloses this class of gap everywhere else it occurs ('Showing Gate House — plate counts cover one site at a time', 'Showing 1 · more not loaded'); here it does not.

**Suggested fix:** Render one line beside the count when `siteCount > sites.length` — e.g. '1 site could not be named and is not listed' — and assert it in this test alongside the '3'.

---

## [major] The camera denominator ("of 42") disappeared for screen-reader users on Business Overview

**Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:138 (with design-system/components/MetricCard.tsx:20)`

**Owner sees:** A blind owner hears "Cameras online: 40" and has no way to know whether that is 40 out of 40 or 40 out of 84. A sighted owner sees the answer directly under the number. The one screen that is supposed to say how much of the business is dark says it only in ink.

MetricCard builds its whole announcement from two of its three text props: `accessibilityLabel={`${label}: ${formatCountLabel(value)}`}` (MetricCard.tsx:20), and the View carrying it is `accessible`, so the `caption` Text at MetricCard.tsx:52-62 is never spoken. Before this commit BusinessOverviewScreen passed the total inside `label` — `camerasOnlineLabel()` returned `"/ 42+ online"` — so the announcement was "/ 42 online: 40". The commit replaced that with `label="Cameras online"` + `caption={camerasOnlineCaption(model)}` (`of 42+`), which reads better on screen and now announces only "Cameras online: 40". The `+` that marks a capped page as a floor rather than a total goes with it. Same hole on the other two tiles built this way: PortfolioHomeScreen.tsx:66 (`MetricDoor`'s own `accessible` label is `label: value. destination` — no caption) and SiteOverviewScreen.tsx:123-127.

**Suggested fix:** Append the caption to MetricCard's own label when present — `accessibilityLabel={[`${label}: ${formatCountLabel(value)}`, caption].filter(Boolean).join(', ')}` — and do the same in MetricDoor's label so the wrapped tile does not lose it again.

---

## [major] Longer camera-status wording squeezes the camera's own name off the row

**Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:40-42 (rendered at :78-89)`

**Owner sees:** An older owner reading at a large font opens a site and sees a list of rows that all say 'Camera not working properly' next to names truncated to 'Rece…', 'Load…', 'Gate…'. They can see something is wrong and cannot tell which camera it is — which is the only thing the row exists to say.

The commit lengthened every non-healthy label: `offline` 'Offline' → 'Camera unavailable', `degraded` 'Not working properly' → 'Camera not working properly', `unknown` 'Status unknown' → 'Status not reported'. These are rendered by `StatusPill` (SiteOverviewScreen.tsx:89) inside a `flexDirection: 'row'` Pressable (line 65). StatusPill has no `flexShrink` and its Text has no `numberOfLines` (StatusPill.tsx:36-53), so it claims its intrinsic width first. The only element that gives way is the camera name — `numberOfLines={1}` plus `flexShrink: 1` (SiteOverviewScreen.tsx:79-86). 'Camera not working properly' at the label size is roughly 170dp of text plus icon, gap and 16dp of pill padding inside a ~337dp row; at the Android 'Largest' font setting that pill is wider than the row on its own.

**Suggested fix:** Give the pill `flexShrink: 1` and its Text `numberOfLines={1}`, or drop the redundant 'Camera' prefix ('Unavailable' / 'Not working properly' / 'Status not reported') — the row is already a camera row and the pill already carries an icon.

---

## [major] The large-font metric fix landed on Home only; Business Overview still crams three tiles across

**Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:124`

**Owner sees:** An owner who turned the font up taps the business badge on Home, lands on Business Overview, and gets three squashed columns where the words under the numbers are chopped — 'Camer…', 'Sites' — while the identical row on the screen they just left rearranges itself correctly.

PortfolioHomeScreen.tsx:30-37 and :110-111 add `METRIC_STACK_FONT_SCALE` and switch its three-tile row to a column above it, with a comment explaining that past that font setting a one-word label like 'attention' cannot wrap and is simply cut off. BusinessOverviewScreen renders the same shape one screen away — `<View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>` at line 124 holding `MetricCard label="Sites"` (129), `label="Urgent"` (137) and `label="Cameras online"` (138) — with no `fontScale` read anywhere in the file. This commit also made that third tile worse for the case, replacing the short '/ 42 online' label with 'Cameras online' plus an extra caption line.

**Suggested fix:** Lift `stackMetrics` out of PortfolioHomeScreen into a tiny shared hook and use it here (and on SiteOverviewScreen.tsx:120, which has two tiles and the same failure at the top font sizes).

---

## [major] Home's "of 27" denominator is added to the spoken label but never actually spoken

**Where:** `apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:55 (with apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:64-66)`

**Owner sees:** A blind owner on the Home screen hears "Cameras online: 4. Opens live cameras" and stops there. They never learn it is 4 out of 27 — the number that decides whether the site is fine or mostly dark. A sighted owner reads both.

The commit rewrites MetricCard's label to `[label, value, caption].filter(Boolean).join('. ')` specifically so a screen reader hears the caption that scopes the number. But on Home every MetricCard is wrapped in `MetricDoor`, which is a `Pressable` carrying `accessible` and its own explicit `accessibilityLabel={`${label}: ${formatCountLabel(value)}. ${destination}`}` (PortfolioHomeScreen.tsx:64-66). A parent that is `accessible` with its own label collapses the subtree into a single node and its label wins — the child View's label is never read. `destination` is passed but `caption` is not, so the one screen where `camerasTotal` can also carry the `+` suffix (`of 50+`) is the one screen where the fix does nothing. The same label works on SiteOverviewScreen and BusinessOverviewScreen, where MetricCard is rendered bare.

**Suggested fix:** Pass the caption into MetricDoor and append it to MetricDoor's accessibilityLabel (or drop `accessible`/`accessibilityLabel` from MetricDoor and let the merged children speak), rather than labelling the inner card.

---

## [major] The camera count's denominator can be pushed off its card once the owner turns the text size up

**Where:** `apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:77 and :118 (with home/BusinessOverviewScreen.tsx:124, home/SiteOverviewScreen.tsx:120)`

**Owner sees:** The owner who turned the phone's text up — usually the older one — sees "4" on the business overview with the "of 27" clipped or gone. Four cameras online reads as four cameras, not four out of twenty-seven, which is the exact opposite of what that tile is for.

This commit moves the caption out of its own stacked line and into `valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 }` beside the value. Neither Text in that row carries `flexShrink`, `numberOfLines`, or `maxFontSizeMultiplier`, and the value is set at `fontSize.display` = 34 / `lineHeight.display` = 40. PortfolioHomeScreen guards this by stacking the tiles one per row above `METRIC_STACK_FONT_SCALE = 1.3` (PortfolioHomeScreen.tsx:37, :111). BusinessOverviewScreen.tsx:124 and SiteOverviewScreen.tsx:120 have no such guard — they are a bare `flexDirection: 'row'` holding three and two `flex: 1` cards respectively, at every font scale. On Business overview a card is roughly a third of the phone; a 34pt number scaled to Android's Large/Larger settings plus "of 27" beside it exceeds that width, and with no shrink the caption either spills past the card border or is squeezed to nothing. Before this commit the caption was a separate line and had the full card width to wrap into.

**Suggested fix:** Give the caption `flexShrink: 1` and `numberOfLines={1}`, or apply the same `fontScale > METRIC_STACK_FONT_SCALE` stacking rule Home already has to BusinessOverviewScreen and SiteOverviewScreen.

---

## [major] Home silently answers for one site, with nothing on the screen naming the filter and no way to clear it from Home

**Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:146`

**Owner sees:** Weeks after picking one site on Live, the owner opens Home and sees "Sites in Mehta Group" with one site under it, one site's camera numbers, and one site's alerts. It reads as a business that shrank. There is no label saying a filter is on and no control on Home to switch back to all sites.

`const { scope } = useScope(); const scopedSiteId = scope.kind === 'site' ? scope.siteId : undefined;` now narrows cameras, alerts and the alert rollup (HomeNavigator.tsx:152-158) and the site list (line 232). Nothing renders the scope: PortfolioHomeScreen draws `<HomeHeader .../>` (PortfolioHomeScreen.tsx:122), which shows only the business name and two icon buttons (components/HomeHeader.tsx:39-192) — it is not the shared `TopBar`, and `ScopeSelector` is only mounted inside `TopBar` (design-system/components/TopBar.tsx:87). The two pushed screens in this stack pass `onBack`, and `TopBar` drops the scope row entirely when `onBack` is set (TopBar.tsx:50-64). So no screen in the Home stack shows the active scope or offers a control to change it. Meanwhile the section header still reads `Sites in ${businessName}` (PortfolioHomeScreen.tsx:338) above the single filtered card. The code comment at HomeNavigator.tsx:141-145 states the goal as removing a screen that answered "a wider question than the one just asked" — the same defect now exists in the narrow direction, and the owner cannot see or undo it from here.

**Suggested fix:** Either show the active scope on Home (a scope line/selector in HomeHeader, matching the other tabs) or leave Home portfolio-wide. A filter the owner cannot see and cannot clear from the screen it changes is worse than either.

---

## [major] Attention Centre blanks to an all-clear whenever no site can be named — and the new scope filter makes one unnamed site enough

**Where:** `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:279`

**Owner sees:** With a site picked and that site's name missing from the server's answer, Home goes blank and the attention screen actively reassures the owner that nothing needs them, while their alerts sit unread behind it.

`useResource<HomeModel>(loader, { isEmpty: (data) => data.sites.length === 0 })` gates the whole Home stack, and `ResourceBoundary` returns the empty state without ever calling its children when `state.status === 'empty'` (design-system/components/ResourceBoundary.tsx:79-80). `HomeModel.sites` is `siteSummaries`, which drops any site the app cannot put a name to (`if (!id || !name) continue;`, homeProjection.ts:149-153). This pre-existed, but the scope filter added here (HomeNavigator.tsx:232) shrinks the input to a single site, so one unnamed site is now the whole population: numbers, attention list and all three doors disappear on Portfolio Home ("Nothing to show yet"), and Attention Centre prints "Everything looks normal. Nothing needs your attention right now." (AttentionCentreScreen.tsx:65-66) over a tenant holding 78 open alerts. Before this commit any one named site in the business kept the screen alive.

**Suggested fix:** Base `isEmpty` on whether the model has anything to show at all — no sites AND no attention items AND no counts — rather than on the named-site list alone.

---

## [major] Home's camera tile still reads a dash for five cameras Live reports online — only the unused half of that fix shipped

**Where:** `apps/mobile/src/redesign-v2/home/records.ts:71`

**Owner sees:** Home still shows "— of 5" under "Cameras online", and every camera row on the Site overview still says "Status not reported", for a tenant whose Live tab shows all five cameras online. The owner cannot tell from Home whether their cameras are working, and the test suite now reports the problem as solved.

`const status = readString(row, 'sourceStatus', 'status');` and the new `records.contract.test.mjs` calls this "the fix for 'Home's cameras tile reads dash while Live reports all five online'". But `sourceStatus` only exists on `/live/cameras` rows — `liveProjection.ts:146` is the only place that maps it (`status: record.sourceStatus`). `HomeNavigator.tsx` was rewritten in this same commit and still loads cameras with `services.api.getCameras(services.session, siteId)` alone; no live row is ever merged in, and `CanonicalCamera` has no `sourceStatus`. So `readCameraHealth` still sees only `status: "unknown"`, returns null for all five, `countOnline` (homeProjection.ts) returns null, and the tile renders a dash. The green test asserts against `{ status: 'unknown', sourceStatus: 'online' }` — an object the app never constructs.

**Suggested fix:** Either merge the `/live/cameras` answer onto the `/cameras` rows in `HomeNavigator`'s loader before `projectHome`, or read camera health from the live endpoint directly. Until one of those lands, the `sourceStatus` preference and its test should not be described as the fix.

---

## [major] Home's tappable metric tiles speak the count without the total, so a screen reader hears "Cameras online: 198" and never "of 210"

**Where:** `apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:66`

**Owner sees:** A screen-reader owner hears "Cameras online: 198" and reasonably concludes 198 is all the cameras they have, when 12 are actually offline. When the server capped the page the sighted owner sees "of 50+" and the listening owner hears nothing at all about the cap.

MetricCard was changed in this same pass specifically to fix this — MetricCard.tsx:49-57 now composes `[label, value, caption]` and its comment says "Without the caption a reader hears an unscoped count". But PortfolioHomeScreen wraps every tile in `MetricDoor`, whose Pressable is `accessible` (line 64) with its own `accessibilityLabel={`${label}: ${formatCountLabel(value)}. ${destination}`}` (line 66). An accessible ancestor with a label suppresses the descendant's, so MetricCard's caption-bearing label never reaches the screen reader. The one tile that has a caption is "Cameras online", whose caption is the total (`of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`, line 299-302) — including the `+` that marks the figure as a page floor rather than a true count.

**Suggested fix:** Thread the caption into MetricDoor's own label: `${label}: ${formatCountLabel(value)}${caption ? ', ' + caption : ''}. ${destination}`.

---

## [major] Site overview says "Nothing has happened here recently." when the alerts fetch failed

**Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:167-186`

**Owner sees:** A site whose alerts could not be read shows a green tick and the words "Nothing has happened here recently", with no warning line anywhere on the screen. In a security app that is the one wrong answer that costs something: the owner closes the phone believing the site is quiet.

`const incidents = model.attention.filter((item) => item.siteId === site.id);` then `{incidents.length === 0 ? <EmptyState icon="check-circle" title="Nothing has happened here recently." ... />`. There is no guard on `model.unavailable`. When getAlerts fails, HomeNavigator pushes 'alerts' onto `failed` and returns an otherwise-ok model with an empty alert set (HomeNavigator.tsx:212, 224-228), so `state.status` is 'ready', the boundary hands the model through, `incidents` is empty, and a green check-circle all-clear is drawn. This screen is also the only one in the Home stack that never renders `model.unavailable` — PortfolioHomeScreen.tsx:174-196 and BusinessOverviewScreen.tsx:107-122 both print "Alerts could not be loaded." AttentionCentreScreen.tsx:113 gates its own identical all-clear on `model.unavailable.length === 0`; this screen does not. The same hole opens when >200 open alerts make `capped.alerts` true and `model.attention` is only a prefix.

**Suggested fix:** Copy AttentionCentreScreen's guard — only draw the all-clear when `model.unavailable.length === 0` — and render the same "… could not be loaded." lines the other two Home-stack screens already draw.

---

## [minor] The site card reads out 'Needs attention' to a screen reader while the screen shows '12 need attention'

**Where:** `apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:55`

**Owner sees:** A blind owner scanning Home hears that a site needs attention but never how many alerts are waiting there, so two sites — one with 1, one with 40 — sound identical. Sighted users see the number.

The Pressable's label is `${site.name}. ${presentation.label}. ${cameras}` — `presentation.label` is the static 'Needs attention'/'All clear' from TONE_PRESENTATION (lines 13-18). The visible pill at lines 83-90 uses a different string, `${site.openAlerts} need attention`, whenever openAlerts is a real number. Because the parent Pressable is accessible, the nested StatusPill (which is itself `accessible` with its own label) is not read separately, so the number never reaches the reader.

**Suggested fix:** Build the accessibility label from the same expression the pill renders, so the two can never disagree.

---

## [minor] A site with every camera offline still shows a green dot beside the camera count

**Where:** `apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:119`

**Owner sees:** On the Home site list, the line saying nothing is working paints a green tick next to itself. Scanning down the page for the site in trouble, the eye is told everything is fine on exactly the row that is not.

The new card footer hard-codes the accent: `<Icon color={theme.color.healthy} name="online" size={15} />`. The text beside it is `${formatCountLabel(site.camerasOnline)} of ${formatCountLabel(site.camerasTotal)} cameras online`, which can read "0 of 12" or, when the count is withheld, "— of —". The tile and pill above it compute `accent`/`soft` from `presentation.tone` (lines 30-49) precisely so the card's colours agree; the footer does not participate.

**Suggested fix:** Use the same `accent` already computed above, or drive the footer icon from `site.camerasOnline` vs `site.camerasTotal`.

---

## [minor] The site page's camera list and numbers are a snapshot taken when the site was tapped, and never update

**Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:130-142`

**Owner sees:** Sit on a site's page while a camera drops offline, or acknowledge an alert and come back: the camera list and the two numbers at the top keep showing what was true when you tapped in. You have to go back to Home and re-enter to see the truth.

`SiteOverviewScreen` reads its camera rows and both metric tiles from the `site` prop, which `HomeNavigator.tsx:265` supplies as `route.params.site` — the `SiteSummary` object captured at navigation time (`onOpenSite={(site) => navigation.navigate('SiteOverview', { site })}`). Only the "Recent incidents" section reads the live `state`/`HomeModel`. So `model.reload()` (wired to this screen's `onRetry`) refreshes incidents while `site.cameras`, `site.camerasOnline`, `site.camerasTotal` and `site.openAlerts` stay frozen. The camera list is new in this commit; the frozen metrics pre-date it.

**Suggested fix:** Look the site up out of `state.data.sites` by id and fall back to the route param only while the model is still loading.

---

## [minor] The Business overview's alert tile goes permanently blank the moment the tenant closes a single alert

**Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:131 (with apps/mobile/src/redesign-v2/home/homeProjection.ts:241-248)`

**Owner sees:** As soon as anyone closes one alert, the Business overview's alert tile reads "—" forever, even though the app knows and can stand behind "78 unresolved". The screen goes from a mislabelled number to no number at all.

The tile was changed from `model.openAlerts` to `model.urgentCount`. `urgentCount` is only computed when `closedAlerts === 0`: `const urgentBuckets = alertAggregate && closedAlerts === 0 ? alertAggregate.bySeverity?.filter(...) : undefined`. It is today non-null for kgf-studio only because that rollup happens to carry no `closed` bucket. `MetricCard` renders null through `formatCountLabel`, i.e. an em dash. Meanwhile `model.openAlerts` — a truthful, server-rollup total of every unresolved alert — is now shown nowhere on this screen.

**Suggested fix:** Keep an "Unresolved" tile fed by `model.openAlerts` (which the rollup always supports) and show "Urgent" only as an extra when `urgentCount` is non-null.

---

## [minor] Acknowledging an alert never moves the number Home shows, so clearing the queue looks like it did nothing

**Where:** `apps/mobile/tests/render/v2/home-navigator.render.test.tsx:158-182 (mechanism in apps/mobile/src/redesign-v2/home/homeProjection.ts:142)`

**Owner sees:** The owner acknowledges an alert. The detail screen says it is dealt with. They go back to Home and the headline still reads 78. Work the whole queue and the number only ever drops when someone closes alerts somewhere else — the acknowledging felt like it changed nothing.

The test feeds the captured kgf-studio rollup — `total: 78`, `byStatus: [{ status: 'new', count: 77 }, { status: 'ack', count: 1 }]` — and asserts `expect(view.getByText('78 things need your attention.')).toBeTruthy()`. homeProjection.ts:142 sums every bucket that is not 'closed', so the one acknowledged alert is counted as needing attention. The same commit's alerts-acknowledge.render.test.tsx:178-186 asserts the opposite on the detail screen: an alert with `status: 'ack'` reads 'Acknowledged' and the Acknowledge action is withdrawn because it 'has already been dealt with'.

**Suggested fix:** Decide one definition and hold it in both places: either exclude 'ack' from the attention count, or stop describing acknowledged alerts as dealt with. If 'ack' stays in the count, the tile needs different words than 'need your attention'.

---

## [minor] The large-font metric row never rearranges on phones whose biggest font setting is exactly 1.3

**Where:** `apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:37 and :111`

**Owner sees:** The person the change was written for — an older owner who has already dragged the font slider to its maximum — opens Home on a Pixel or Galaxy running Android 13 and still sees three squeezed tiles with the words under the numbers cut off.

`const METRIC_STACK_FONT_SCALE = 1.3;` and `const stackMetrics = fontScale > METRIC_STACK_FONT_SCALE;`. Android's font-size slider tops out at fontScale 1.30 on Android 13 and earlier (and on many current Samsung builds); only Android 14's newer scale reaches 1.5/1.8/2.0. `1.3 > 1.3` is false, so on those phones the maximum setting never triggers the fix. The file's own arithmetic puts the failure at 'the label grows past about 17dp' and `fontSize.label` is 13 (tokens.ts:18) — 13 × 1.3 = 16.9, i.e. the threshold was placed 0.1dp inside the failure it guards against.

**Suggested fix:** Use `>=` (or set the constant to 1.2). It costs one character and covers the whole top step of the Android slider.

---

## [minor] "Open the Alerts tab for the rest" is a dead-end sentence — nothing wires the tap

**Where:** `apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:121-135 (caller: HomeNavigator.tsx:373-382)`

**Owner sees:** An owner reaches the bottom of "Needs your attention", is told 66 alerts are not on this list, and there is nothing to press — the sentence is the app's own "a screen must never say 'more not loaded' with nothing pressable underneath" rule broken in the one place it is most likely to be read. Someone using a screen reader gets it as plain prose with no button role at all.

The footer renders a pressable only when `onOpenAlerts` is supplied, otherwise it falls back to a bare `<Text>` (line 132). `HomeNavigator` mounts `AttentionCentreScreen` with `onBack`, `onOpenAttention`, `onRetry` and `state` only, so the fallback is always what ships. The helper it needs already exists twelve lines up in the same file — `openCrossTab(navigation, 'Alerts', 'AlertsList', {})` at HomeNavigator.tsx:327.

**Suggested fix:** Pass `onOpenAlerts={() => openCrossTab(navigation, 'Alerts', 'AlertsList', {})}` at HomeNavigator.tsx:373.

---

## [minor] The same account control has two different names depending on which screen you reached it from

**Where:** `apps/mobile/src/redesign-v2/home/components/HomeHeader.tsx:59`

**Owner sees:** A TalkBack user learns the button by its name, then cannot find it on the next screen because it now announces itself as something else — and the word they hear ('workspace') is not a word the app shows anyone else.

This commit's typography test presses `view.getByLabelText(/Business · switch/)` and its own comment says this reaches 'the same AccountSheet the shared TopBar opens elsewhere'; the auth-controller test presses the same destination as `getByRole('button', { name: 'Account and workspace' })` (design-system/components/TopBar.tsx:91, also AppShell.tsx:34 at HEAD). So the identical control is announced as 'Business · switch' on Home and 'Account and workspace' everywhere else. It is also the vocabulary this commit just decided against: auth-screens.render.test.tsx was changed in this same diff to require 'business' rather than 'tenant' because 'the app's own voice says businesses everywhere else' — but 'workspace' survived in the label only a screen reader hears.

**Suggested fix:** Pick one accessible name for the control that opens the account sheet — 'Account and business' — and use it in HomeHeader, TopBar and AppShell. Assert the single name in the tests that already press both.

---

## [minor] The new camera-status preference picks the first key present, not the first answer that means anything

**Where:** `apps/mobile/src/redesign-v2/home/records.ts:71`

**Owner sees:** Nothing visible yet. Once the live camera answer is merged into Home's rows as intended, a camera whose live field says "unknown" but whose registry status says "online" will read as "Status not reported" — the exact five-cameras-reading-as-a-dash symptom this change was meant to remove.

`const status = readString(row, 'sourceStatus', 'status');` — `readString` returns the first key whose value is any non-empty string (records.ts:25-33). It does not check whether the value is one of the three names the enum defines. So a merged row carrying `sourceStatus: 'unknown'` alongside `status: 'online'` returns 'unknown', and `readCameraHealth` returns null without ever consulting `status`. The comment above it claims the opposite intent — "the fresher field must win over the stale one rather than the first key present" (records.ts:63-65). The new test only covers the favourable direction, `{ status: 'unknown', sourceStatus: 'online' }` (records.contract.test.mjs:16). This is dormant today because nothing merges the live row in — the commit's own test comment says so (records.contract.test.mjs:20-21) and `getCameras` hits `/api/mobile/v1/cameras`, which sends `status` only (services/veyvizPorts.ts:465-475). It will fire the moment the merge this change was written for lands.

**Suggested fix:** Resolve each candidate through the enum rather than through key presence: try `sourceStatus`, and fall through to `status` when the first value is not one of online/offline/degraded.

---

## [minor] Pull-to-refresh reaches one of the three screens under Home, not three

**Where:** `apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:76`

**Owner sees:** On the Business overview and on a site's own page the owner pulls down, nothing happens, and the numbers stay as stale as when the screen was opened. They have to go back to Home and pull there.

The commit message says "pull-to-refresh works on the three screens under Home and not just Home itself". Only `AttentionCentreScreen` gained it. `BusinessOverviewScreen.tsx:76` is still `<ScrollView contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}>` with no `refreshControl`, and `SiteOverviewScreen.tsx:119` is the same. `git grep useRefreshControl` at this commit lists AlertsList, AttentionCentre, PortfolioHome, InsightsHome, LnprList, LiveGrid, Notifications, Recordings, Reports — neither Business overview nor Site overview.

**Suggested fix:** Add `useRefreshControl(state.refreshing, onRetry)` to both ScrollViews, as `AttentionCentreScreen` now does, and widen their `state` prop to `ResourceState<HomeModel> & { refreshing?: boolean }`.

---

## [minor] Site overview and Business overview show numbers that never refresh and cannot be pulled to refresh

**Where:** `apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:119-129 and home/BusinessOverviewScreen.tsx:76`

**Owner sees:** On a site's own page the owner pulls down to get fresh numbers and nothing happens — the only way to update is to go back and re-enter. And the two counts at the top can end up disagreeing with the incident cards directly beneath them, because the counts are stale and the cards are not.

Neither ScrollView takes a `refreshControl` — grepping the four Home-stack screens at HEAD, only PortfolioHomeScreen.tsx:129 and AttentionCentreScreen.tsx:155 have one. 0d22b5bb's commit message claims "pull-to-refresh works on the three screens under Home and not just Home itself"; one of the three got it. Compounding this on Site overview, the two MetricCards read `site.camerasOnline` / `site.openAlerts` from `route.params.site` (HomeNavigator.tsx passes `site` at navigate time), a snapshot frozen when the card was tapped, while the "Recent incidents" list underneath reads the live `state`. When the model reloads behind the screen the two halves diverge.

**Suggested fix:** Add `useRefreshControl(state.refreshing, onRetry)` to both ScrollViews, and read the site's counts out of `state.data.sites` by id rather than from the frozen route param.

---
