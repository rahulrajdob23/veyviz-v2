# UX audit — Veyviz Mobile V2 — full screen-by-screen diff against the prototype markup and screenshots

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 2, major 15, minor 5

## [blocker] Alerts renders all 78 cards inside a plain ScrollView — no virtualization, and "Show older" makes it worse

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:105-165
- what the owner experiences: This tenant has 78 alerts. Every one of those cards — icon box, two pills, four lines of text — is built and kept in memory the moment the tab opens, and pressing "Show older" adds more on top. The list stutters on the first flick and gets worse the further down you go. Scrolling feel is the owner's stated number one priority and this is the single biggest thing working against it.
- fix: Replace the ScrollView with a FlatList: `data={filtered}`, `renderItem` returning `<AlertCard/>`, `keyExtractor={(a) => a.id}`, the subtitle/search/chip rails moved into `ListHeaderComponent`, and the "Show older" button into `ListFooterComponent`. AttentionCentreScreen.tsx:26-54 has the identical defect over the same alert population and needs the same change.

## [blocker] The Alerts screen shows a site picker in its header that does nothing to the alert list

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:52
- what the owner experiences: On the Alerts screen the owner sees "All sites ⌄" at the top, taps it, picks Reception — and the list of alerts does not change by a single row. Nothing tells them it was ignored. They now believe they are looking at Reception's alerts when they are looking at everything. There are also two different site pickers on this one screen (the header one and the one inside Filter) that disagree.
- fix: Either feed the scope in — `useAlerts(toAlertQuery(filters), filters.siteId ?? (scope.kind === 'site' ? scope.siteId : undefined))` — or stop drawing the control here. Given the design's Alerts header has no scope control at all, the cleaner fix is to make TopBar's ScopeSelector opt-in (a `scope?: boolean` prop on AppShell) and turn it off for Alerts.

## [major] Every section heading sits exactly as far from its own content as from the section above it

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/design-system/components/SectionHeader.tsx:17
- what the owner experiences: "Needs your attention", "Portfolio status" and "Sites in …" all float halfway between the block above and the block below, so nothing on Home visually belongs to anything. The eye cannot tell where one section ends and the next starts without reading the words. This is the grouping cue that makes a long scroll skimmable, and it is the same defect on every screen that uses SectionHeader.
- fix: In SectionHeader.tsx:17 use `{ paddingTop: theme.spacing.md, paddingBottom: theme.spacing.xxs }` instead of `paddingVertical: theme.spacing.sm`, and drop the parent `gap` where a heading is the first child so the heading owns its own spacing (PortfolioHomeScreen.tsx:152, InsightsHomeScreen.tsx:638, SettingsScreen.tsx).

## [major] SettingRow takes a badge and an icon tile and draws neither

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:15,29,33,41,63-83
- what the owner experiences: A blind user is told "Notifications, 4 unread". A sighted user sees nothing — the badge is invisible. The More hub's rows are also flat grey glyphs instead of the design's tinted tiles, so Recordings, Reports, Notifications and Settings all read as one undifferentiated grey stripe.
- fix: In the render at line 63, wrap `{glyph}` in a 36x36 `View` with `backgroundColor: theme.color.surface2, borderRadius: theme.radius.sm` when `iconTile` is true; and before the chevron at line 82 render `{badge ? <StatusPill tone="danger" .../>` or a small pill `<View><Text>{badge}</Text></View>` when `badge` is non-null. Then have MoreHubScreen.tsx:66 pass `iconTile` and the unread count.

## [major] Three cards render their title in the phone's system font instead of Inter

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:52
- what the owner experiences: The site name on Home, the notification title, and the camera name on each recording render in the phone's default typeface (Roboto on Android) while every other title on the same screens is Inter. Two typefaces on one screen looks like a rendering bug even to someone who cannot name what is wrong.
- fix: Add `fontFamily: theme.fontFamily.bold` at SiteCard.tsx:52, `fontFamily: notification.read ? theme.fontFamily.regular : theme.fontFamily.semibold` at NotificationRow.tsx:68, and `fontFamily: theme.fontFamily.semibold` at RecordingCard.tsx:51.

## [major] Live states its scope twice, in two different words, and the second one contradicts the first

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:405,417-424
- what the owner experiences: The owner reads, one line apart: "All sites ⌄" then "Mehta Group · All businesses · 5 of 5 online". Two names for one setting, one tappable and one not, and the second says "all businesses" right after naming a single business. It is not possible to tell what this screen is actually showing.
- fix: Drop the `'All businesses'` override at line 419 so both read "All sites", and hide TopBar's ScopeSelector on Live (the subtitle already carries the scope, and the design gives Live no separate control). The design's header here is title-then-subtitle only.

## [major] On every screen the scope picker is drawn above the title, so the eye lands on the control before the page name

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:32-67
- what the owner experiences: Opening Live, Alerts or Plates, the first thing the eye meets is a small grey "All sites" and a person icon, and the actual screen name sits below them. The page announces its plumbing before it announces itself.
- fix: Reorder TopBar: title row first (back arrow + title), scope + trailing actions as a second, smaller row beneath — matching the design's title-then-subtitle rhythm. Same file, swap the two `<View>` blocks and drop `fontSize.section` to `fontSize.title` for the title.

## [major] The More tab wears a completely different header from the rest of the app

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/more/MoreNavigator.tsx:42-76
- what the owner experiences: Tap More and the title bar changes height, the typeface changes to the phone's system font, the back arrow becomes the platform's rather than the app's, and the scope picker vanishes. Recordings, Reports, Notifications, Settings and Help all sit behind that seam. It reads as a different app bolted on.
- fix: Set `screenOptions={{ headerShown: false }}` on MoreNavigator.tsx:43 and wrap each of the six screens in `<AppShell title=… onBack=…>` the way Alerts and Live already do. MoreHubScreen.tsx:78 then needs `<AppShell title="More">` around its ScrollView.

## [major] The Insights "Planned" panels print an internal service name and engineering vocabulary on screen

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:68-77,663-666
- what the owner experiences: The owner opens Insights and is shown two cards written for engineers, naming an internal service, talking about contracts, aggregates and what the phone may or may not compute. It is the exact thing the house rule against upstream service names exists to stop, and it is on a screen the owner reaches from a button on every tab.
- fix: Either delete both panels (the design has neither), or rewrite the two bodies in the owner's words with no service name and no implementation talk — e.g. "Watchlist analytics are not available on the phone yet. Watchlist matches still appear in your Alerts." and "Comparing one site against another is not available on the phone yet."

## [major] The Insights headline card has no way out of it — the design's two actions are missing

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:421-433
- what the owner experiences: Insights tells the owner what changed and then leaves them there. The design's whole point is that the summary hands you straight to the thing that changed — Alerts or Plates. Today they have to close the overlay and go find the tab themselves.
- fix: Add `onReviewAlerts?: () => void` and `onViewPlates?: () => void` to the props, render them as a `flexDirection: 'row', gap: sm` pair of buttons at the foot of the overview Card (line 432), and wire them in InsightsOverlay.tsx to the Alerts and Plates tabs.

## [major] Home has no scope control at all, and silently ignores the one the rest of the app uses

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:105-113 and home/HomeNavigator.tsx
- what the owner experiences: Pick "Reception" on Live, go back to Home, and Home reports 78 alerts and 5 cameras across everything — with nothing on screen saying it is showing more than the site you just chose, and no way to narrow it. The design puts the site picker on Home as the second thing on the page precisely because Home is where you decide where to look.
- fix: Add the design's "Viewing site" card between HomeHeader and the greeting (PortfolioHomeScreen.tsx:110), driven by the existing ScopeContext, and pass `scope.kind === 'site' ? scope.siteId : undefined` into HomeNavigator's site/camera/alert loaders.

## [major] The portfolio metric tiles have no icon and no colour, so the three of them are indistinguishable at a glance

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:18-67
- what the owner experiences: Three identical grey boxes sit side by side on Home. Telling "cameras" from "alerts" from "sites" requires reading the small print in each one — and on a 360dp phone "Sites needing attention" wraps to three lines inside a 74dp-wide tile. The design's coloured icon lets you find the one you want without reading anything.
- fix: Add `icon: string` and `tone: StatusTone` props; render a 30x30 `View` with `backgroundColor: soft, borderRadius: theme.radius.sm` containing `<Icon color={accent} .../>` above the value; and move `caption` into the same row as the value with `alignItems: 'baseline'`. PortfolioHomeScreen.tsx:245-279 then passes `online`/`alerts`/`attention` icons with healthy/danger/warning tones.

## [major] The site card puts its status pill last, after the camera count, so the one thing that matters is read third

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/components/SiteCard.tsx:48-66
- what the owner experiences: Scanning a list of sites for the one in trouble, the owner has to read to the bottom of each card. The design lets them scan a single column of coloured pills down the right edge. This is the exact "tell one thing from another at a glance" the owner named as a priority.
- fix: Restructure the card: a first row with `justifyContent: 'space-between'` holding a 40x40 tinted icon tile and the StatusPill; then the name; then a footer `View` with `borderTopWidth: 1, borderTopColor: theme.color.divider, paddingTop: theme.spacing.sm` carrying the camera count.

## [major] Home stops after three sections; the design draws five, and the build ends on a bare button the design never has

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:280-292
- what the owner experiences: Home never shows a single picture. The design's Home lets the owner glance at their few most-watched cameras without leaving the page, and skim what has happened lately as one tight list. Instead the page ends with a lone outlined "Reports" button floating under the site cards, which appears nowhere in the design.
- fix: Add a horizontal `FlatList` of `CameraPreviewCard`s (the component already exists) fed from the site cameras already in `HomeModel`, with a "See all" action on its SectionHeader pointing at the Live tab; add a "Recent activity" section as one bordered `View` of divider-separated rows built from `model.attention` (dot, title, place, time). Move the Reports entry into the More hub only, or into a row of that recent-activity card.

## [major] The lock screen puts a decorative fingerprint above your own name, and replaces the design's sensor target with three stacked buttons

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:104-109,186-196
- what the owner experiences: Coming back to the phone, the first thing seen is a floating fingerprint glyph, before you know whose account this is. Then a solid blue rectangle says "Touch to unlock" — which reads as "press this button", not "put your finger on the sensor" — followed by two more full-width buttons. Three heavy buttons where the design has one round target and two quiet links.
- fix: Move the fingerprint below the identity block and make it the button: a 104px `Pressable` with `borderRadius: 52, backgroundColor: theme.color.primarySoft` containing the glyph, `onPress={onRetry}`, with "Touch to unlock" as a plain `<Text>` beneath it. Push "Use password instead" and "Switch account" to the bottom as text links (`SecondaryButton` → plain `Pressable` + `Text`) with a `<View style={{ flex: 1 }} />` spacer above them.

## [major] The lock screen prints the owner's email address; the design never does, and the More hub explicitly forbids it

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx:138-147
- what the owner experiences: Anyone who picks up the locked phone reads the owner's work email address before unlocking anything. The same rule is enforced one screen away and broken here, so the app contradicts itself about whether an email is a name.
- fix: Drop the `{accountName}` block at 138-147, or gate it behind the same `isLoginIdentifier` check MoreHubScreen already exports the logic for. Follow the design: name, then "<Business> · N businesses" as one joined line.

## [major] "Tenant" is printed on screen in three places

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:132
- what the owner experiences: The first screen of the app tells the owner to enter their email to find their "businesses", and then reports back how many "tenants" it found. Tenant is a multi-tenancy engineering word. The rendered design says "workspaces"; the app's own voice everywhere else says "businesses".
- fix: AccountDiscoveryScreen.tsx:132 → `"${n} business${n === 1 ? '' : 'es'} found for this login"`. WorkspaceSwitcherSheet.tsx:99 → "Switch business"; :102 → "Each business has its own login." Pick one word and use it on both screens.

## [minor] The sign-in results are separate floating cards instead of the design's single bordered list

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/auth/AccountDiscoveryScreen.tsx:124-174
- what the owner experiences: Three businesses read as three unrelated buttons scattered down the page rather than one list of choices. The heading "3 businesses found" does not visually belong to the rows underneath it.
- fix: Wrap the caption and the rows in one `View` with `borderWidth: 1, borderColor: theme.color.border, borderRadius: theme.radius.lg, overflow: 'hidden'`, drop the per-row border and radius, and separate rows with `borderBottomWidth: 1` — the same construction MoreHubScreen.tsx:133-158 already uses for its row group.

## [minor] Plates shows two different titles stacked on top of each other

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:122,126-136
- what the owner experiences: The screen appears to be called two things at once, and the second name is set bigger than the first. On no other tab does this happen.
- fix: Delete the "Plate activity" `<Text>` at 126-136 and let the AppShell title stand, keeping `scopeLabel` as the subtitle beneath it — which is exactly the shape Live and Alerts already use.

## [minor] Alert detail is a flat 16px column, so the title, the time, the place and the camera read as four unrelated paragraphs

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:283-321
- what the owner experiences: Opening an alert, the six facts that together answer "what happened, where, when" are spread evenly down the screen instead of reading as one block. It takes longer to take in than it should, and the evidence image no longer reads as a separate thing.
- fix: Wrap lines 284-321 in their own `<View style={{ gap: theme.spacing.xxs }}>` header group and keep `gap: theme.spacing.md` only between that group, the evidence, and the action row.

## [minor] The alert detail actions render as two unequal pills instead of the design's equal halves

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/alerts/AlertDetailScreen.tsx:381-419
- what the owner experiences: The two main actions on the most-used detail screen sit as mismatched pills bunched to the left with empty space beside them, and the acknowledge control drops onto a second row at an unpredictable width.
- fix: Wrap each button in `<View style={{ flex: 1 }}>` inside the row at line 381 (the same wrapper trick LiveGridScreen.tsx:515 already uses for its tiles), or add an optional `stretch?: boolean` to the two button components.

## [minor] Two icon systems are drawn on the same screen, with two different chevrons

- lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:130
- what the owner experiences: On the More hub, the arrow on the account card is a filled Material triangle-ish chevron and the arrows on the five rows below it are thin stroked ones. On Home, the cards the owner looks at first are drawn in a different icon style from the rest of the screen. It reads as unfinished.
- fix: Swap MoreHubScreen.tsx:130 to `<Icon color={theme.color.primary} name="forward" size={18} />`; HomeHeader.tsx:122 to `name="building"` and :153 to `name="expand"` via `Icon`; and AttentionCard.tsx:14-19 to `{'urgent-alert': 'attention', 'watchlist-match': 'person', 'camera-fault': 'camera-unavailable', 'vehicle-activity': 'vehicle'}` through `Icon`. All four names already exist in icons.ts.
