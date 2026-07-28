# UX audit — home

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 0, major 13, minor 1

## [major] Attention Centre renders every row in a plain ScrollView — no virtualisation anywhere in the Home area

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:26,52-54
- what the owner experiences: The one screen that exists to show everything wrong across the business builds all fifty cards before it draws a single pixel. The tap from "See everything needing attention" hangs, and the flick down it lands on judders instead of gliding.
- fix: Swap the ScrollView + map for a FlatList, using the shape already proven in this repo at more/NotificationsScreen.tsx:81-99: `data={model.attention}`, `keyExtractor={(item) => item.id}`, `contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.xs }}`, and hoist renderItem out of the JSX so it is not rebuilt on every parent render. AttentionCard is fixed-height per tone, so `initialNumToRender={8}` is enough; skip getItemLayout until the detail line proves it wraps.

## [major] The Attention Centre stops at 50 of 78 and says nothing — no footer, no banner, no way to reach the rest

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:126,170-178
- what the owner experiences: The screen is titled "Needs your attention". The owner scrolls to the bottom of it, sees the last card, and believes they have seen everything. Twenty-eight alerts are behind a wall with no door and no sign on it.
- fix: Give the Attention Centre its own paged loader rather than reusing Home's single page: keep a `page` state in HomeNavigator, concatenate results, and render the same `ListFooterComponent` "Show older" button NotificationsScreen already uses. No server change — the page argument is already on `getAlerts`.

## [major] Pull-to-refresh exists on Portfolio Home and on none of the other three Home screens

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:26; SiteOverviewScreen.tsx:104; BusinessOverviewScreen.tsx:74
- what the owner experiences: Standing in front of a site, the owner opens that site's page and pulls down to see whether anything has changed. Nothing happens. The gesture that works on Home is dead on the three screens underneath it, which reads as the app being frozen rather than as a missing feature.
- fix: Three one-line additions: change each screen's `state` prop type to `ResourceState<HomeModel> & { refreshing?: boolean }`, call `const refreshControl = useRefreshControl(state.refreshing, onRetry)`, and pass `refreshControl={refreshControl}` to the ScrollView — exactly what PortfolioHomeScreen.tsx:91,112 already does.

## [major] Eight Text nodes on Home set a token size but no fontFamily, so they render in Roboto beside Inter on the same card

- lens: legibility
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:48-57 (and 7 more, listed in evidence)
- what the owner experiences: On an attention card the headline ("Person detected after hours") is drawn in one typeface and the line under it ("Apex Warehouse · Loading Dock") in another. On a site card the site's own name is in Roboto while its status pill is in Inter. The letters do not line up in width or shape, so the card reads as two pieces of text pasted together rather than one thing.
- fix: Add `fontFamily: theme.fontFamily.regular` to the five plain-body lines and `fontFamily: theme.fontFamily.bold` to SiteCard.tsx:48-56. The design also gives four of these weight 500, not 400 — `font:500 15px Inter` for the summary (markup line 233) and `font:500 13px Inter` for the attention detail (markup line 246) and site sub-line — so use `theme.fontFamily.medium` + `fontWeight: theme.fontWeight.medium` there.

## [major] No font-scale cap exists anywhere in the app, and the three-across metric row is the first thing that breaks

- lens: legibility
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:241-280
- what the owner experiences: An owner who has turned Android's font size up — which older eyes and a bright forecourt both push people to do — sees the third tile's label "Sites needing attention" run past the edge of its own box and get cut, and a three-digit alert count clipped by its own tile. The numbers you rely on stop being readable at exactly the setting someone chose in order to read them.
- fix: Add `maxFontSizeMultiplier={1.4}` to the value Text (MetricCard.tsx:31) and `maxFontSizeMultiplier={1.6}` plus `numberOfLines={2}` to the label (MetricCard.tsx:43). If the label still cannot fit, shorten it — "Sites needing attention" is the longest of the three at PortfolioHomeScreen.tsx:278.

## [major] Every section header sits exactly equidistant between the section above it and its own content, so Home reads as one undifferentiated column

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:152 (with design-system/components/SectionHeader.tsx:16)
- what the owner experiences: Nothing tells the eye that "Portfolio status" belongs to the three tiles under it rather than to the alert cards above it. The owner has to read every heading instead of seeing the screen's blocks; scrolling feels like one grey wall rather than four answers.
- fix: Bind the header to its own content and separate the groups: wrap each section in its own `<View style={{ gap: theme.spacing.xxs }}>` (4px header-to-content) and raise the outer gap to `theme.spacing.lg` (24px). Equivalently, change SectionHeader's `paddingVertical: theme.spacing.sm` to `paddingTop: theme.spacing.sm, paddingBottom: 0`.

## [major] Attention cards have no shadow, and card border vs card fill is 1.23:1 — the card edges are effectively invisible

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/components/AttentionCard.tsx:58-71
- what the owner experiences: A stack of three or fifty incident cards blurs into a single white slab. The only thing separating one incident from the next is the 4px coloured bar on the left, and when three high-severity alerts land in a row those bars are the same colour too — so the owner cannot see where one incident ends and the next begins without reading.
- fix: Add the design's elevation to the card style: `shadowColor: '#141E32', shadowOpacity: 0.05, shadowRadius: 22, shadowOffset: { width: 0, height: 8 }, elevation: 2`. Same treatment belongs on SiteCard.tsx:37-46.

## [major] MetricCard prints the denominator two lines below its own number, with the label wedged between them

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:31-63
- what the owner experiences: The most important number on Home is a fraction, and its two halves are 40 pixels apart with a different sentence between them. At a glance the owner reads "4" as a standalone total — the exact thing the code's own comment says the denominator exists to prevent ("'26' alone says nothing, '26 of 27' says the site is fine", SiteOverviewScreen.tsx:106-107).
- fix: Put the caption on the value's baseline: wrap value and caption in `<View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>` and keep the label below both.

## [major] Business overview's third tile puts "/ 5 online" in the label slot, so the tile never says what is online and the row of three tiles has two different grammars

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/BusinessOverviewScreen.tsx:132 (helper at :47-50)
- what the owner experiences: The word "Cameras" appears nowhere on the tile. The owner sees "4" over "/ 5 online" and has to guess what four of five things are. When the total is unknown the tile reads "—" over "— online", two dashes for one unknown.
- fix: Restore the normal grammar: `<MetricCard label="Cameras online" caption={model.camerasTotal === null ? undefined : `of ${model.camerasTotal}${model.camerasPartial ? '+' : ''}`} value={model.camerasOnline} />`, matching PortfolioHomeScreen.tsx:251-259 and SiteOverviewScreen.tsx:108-112, and delete `camerasOnlineLabel`.

## [major] A site's "Open alerts" tile shows "—" for every site, always, because one null means both "none" and "we could not tell"

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/homeProjection.ts:192
- what the owner experiences: Open any site from Home and the "Open alerts" tile is a dash — permanently, on a business with 78 live alerts. A site that genuinely has none shows the same dash as a site whose count could not be established, so the owner cannot tell "clean" from "unknown" anywhere on the screen.
- fix: Fetch the per-site figure instead of slicing the page: `getAlertAggregate` already takes `siteId` and `filters` (veyvizPorts.ts:315-319), so `getAlertAggregate(session, site.id, { status: 'new,ack' })` gives a real per-site total with no server change. Failing that, split the field into `openAlerts: number | null` plus an explicit `openAlertsKnown: boolean` so "0" can be rendered as zero.

## [major] "See everything needing attention" opens a screen that silently shows 50 of 78, and a code comment claims otherwise

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/AttentionCentreScreen.tsx:52-54
- what the owner experiences: The owner taps a link that promises everything, lands on a screen titled "Needs your attention", scrolls to the bottom of 50 cards and concludes they have seen the lot. Twenty-eight alerts are invisible with nothing on screen admitting it.
- fix: When `capped.alerts` is true, render a footer line under the last card — "Showing the 50 most recent. Open Alerts for the full list." — as a Pressable that cross-navigates to the Alerts tab. `capped` is already computed in HomeNavigator.tsx:144-151; surface it on HomeModel.

## [major] The urgent badge — the design's one triage number — disappears permanently for any tenant that has ever closed an alert, and the fix is a parameter the port already accepts

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:127 (consumed at homeProjection.ts:242-250)
- what the owner experiences: The moment the owner closes their first alert, the red "77 urgent" count vanishes from Home and the "Urgent" tile on the business page becomes a dash — forever. The number they use to decide whether to get out of bed quietly stops existing, with nothing saying why.
- fix: Ask the server for the aggregate that is actually wanted: `getAlertAggregate(services.session, undefined, { status: 'new,ack' })` — the port signature is `(session, siteId?, filters?)` (veyvizPorts.ts:315-319) and the same filter string is already used one line above at HomeNavigator.tsx:126. Then delete the `closedAlerts === 0` guard at homeProjection.ts:242-247.

## [major] Home's cameras tile reads "—" while the Live tab reports all five cameras online, because Home reads a field the server fills with "unknown"

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/records.ts:60-64 with HomeNavigator.tsx:114
- what the owner experiences: The biggest tile on Home reads "—" over "of 5", and every site card reads "— of 5 cameras online", on a business whose five cameras are all up and whose Live tab says so on the next tab across. The one screen that exists to answer "is everything running?" refuses to answer it.
- fix: Read the endpoint that knows. `liveProjection.ts:144-146` already normalises this exact field — "readCameraHealth reads `status`; the wire calls it `sourceStatus`" — so either add `services.api` live-camera rows to HomeNavigator's `Promise.all` and merge health by camera id, or extend records.ts:61 to `readString(row, 'status', 'sourceStatus')`. No server change; the field is already on the wire.

## [minor] Home mixes Inter and the platform system font line by line — the site name and the summary sentence are not Inter

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:48-57 and PortfolioHomeScreen.tsx:134-141
- what the owner experiences: On the same card, the heading is one typeface and the line under it is another. Digits differ in width and shape between the two, so "4 of 5 cameras online" and "78 things need your attention" do not line up with the numbers in the tiles beside them. It reads as an unfinished screen.
- fix: Add the matching family everywhere a weight is set: SiteCard.tsx:52 `fontFamily: theme.fontFamily.bold`, SiteCard.tsx:57 and PortfolioHomeScreen.tsx:136 `fontFamily: theme.fontFamily.regular`. Same omission at PortfolioHomeScreen.tsx:160, AttentionCard.tsx:122, BusinessOverviewScreen.tsx:110 and SiteOverviewScreen.tsx:70.
