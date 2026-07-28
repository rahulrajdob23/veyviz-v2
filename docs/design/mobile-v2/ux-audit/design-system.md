# UX audit — design-system

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 0, major 12, minor 8

## [major] ResourceBoundary hands its children a zero-flex box, so any FlatList inside it loses its scroll viewport and mounts every row

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:96
- what the owner experiences: The camera tree only behaves because this tenant has five cameras and four zones. Add a second site and the rows past the bottom of the screen become unreachable — the list will not scroll, because as far as the app is concerned it is already showing everything. Every row is also built up front, so the first paint gets slower with every camera added.
- fix: Give ResourceBoundary an opt-in fill: add a `fill?: boolean` (or a `style` passthrough) prop and render `<View style={{ flex: fill ? 1 : undefined, gap: theme.spacing.xs }}>`. Pass `fill` from LiveGridScreen.tsx:453. Do not make `flex: 1` unconditional — Home and Alerts render the boundary inside a ScrollView content container, where `flex: 1` would collapse it to zero height.

## [major] The bottom safe-area inset is applied twice, so the tab bar floats above a dead strip of background

- lens: scroll-layout
- where: apps/mobile/App.tsx:83
- what the owner experiences: On any phone with a gesture bar the tab row sits higher than it should and a band of page-grey shows underneath the white tab strip, so the bar reads as floating rather than as the bottom of the app. It also steals roughly a finger's width of list on every tab.
- fix: Remove `'bottom'` from the edges array at App.tsx:83 (`edges={['top', 'right', 'left']}`) and let the tab bar own the inset, exactly as the design does. The two auth screens and any full-screen sheet then need their own `paddingBottom: insets.bottom`.

## [major] Tapping anywhere inside the scope sheet closes it

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:52-57
- what the owner experiences: Reaching for a site and landing a few pixels off a row shuts the whole sheet, and the owner has to open it and aim again. On the one control that decides what every other tab is showing.
- fix: Wrap the sheet body at ScopeSelector.tsx:57 in `<Pressable onPress={() => undefined}>`, the same swallow already used at RedesignV2App.tsx:145.

## [major] The scope sheet has no height cap, so its own ScrollView never gets a viewport and the heading is pushed off the top of the screen

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:57-76
- what the owner experiences: With a handful of sites this is invisible. For an owner with a long list of sites the sheet grows past the top of the phone, "Show" disappears, and dragging the list does nothing because the app does not think it is scrollable.
- fix: Add `maxHeight: '88%'` to the sheet body style at ScopeSelector.tsx:57, matching the design, so the inner ScrollView gets a bounded box. Same change needed on the AccountSheet body at RedesignV2App.tsx:146.

## [major] No sheet pads for the home indicator — the last row and the sign-out button sit under the gesture bar

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:62
- what the owner experiences: The bottom item in the sheet — the last site in the list, or the sign-out button — is half-covered by the phone's gesture bar, so pressing it either misses or triggers a system swipe.
- fix: Take `useSafeAreaInsets()` inside each sheet and set `paddingBottom: theme.spacing.md + insets.bottom` on the sheet body (ScopeSelector.tsx:62, RedesignV2App.tsx:152).

## [major] The top bar is pinned on every screen where the design scrolls it away, costing roughly 90px of list permanently

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx:24-25
- what the owner experiences: Less of the list is visible at any moment, so the owner scrolls more to see the same number of alerts or cameras. The design gives that space back the moment they start scrolling; the build never does.
- fix: Move the account/scope row into the scrolling content (as the design does) and keep only a compact title strip pinned, or drop AppShell's outer bar on the five root tabs and let each tab render its own header inside its scroll container.

## [major] A screen's title and a section heading inside it are the same size and the same weight

- lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:61-63 vs components/SectionHeader.tsx:21-23
- what the owner experiences: On any pushed screen the title at the top and the first heading below it are typographically identical, so the page reads as two headings of equal rank rather than a screen with sections in it. The owner loses the one cue that says "this is where I am" versus "this is a part of it".
- fix: Change TopBar.tsx:61 to `fontSize: theme.fontSize.title` with `lineHeight: theme.lineHeight.title` (22/28). SectionHeader keeps `section` (17). That restores the design's two-step gap without touching any caller.

## [major] Every screen's own name is drawn at the same size as a section inside it, so there is no top of the hierarchy

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:55-67
- what the owner experiences: On every screen, the word "Live" or "Alerts" is exactly as loud as "Needs your attention" further down the same page. Scrolling back up, there is no visual cue for which line is the screen you are on and which is just a heading inside it — the owner has to read to find out.
- fix: In TopBar.tsx:61 use `theme.fontSize.title` with `lineHeight: theme.lineHeight.title`, leaving SectionHeader on `section`. That restores the design's 22/17 step everywhere at once.

## [major] Detail screens inherit the scope switcher and account button, pushing the back control onto a second row beneath chrome the screen cannot use

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/TopBar.tsx:32-54
- what the owner experiences: Open one alert and the top of the phone is still offering to change which site you are looking at and to switch business — neither of which applies to the single alert now on screen. The way back out is the smallest, lowest thing in the header, below both of them.
- fix: In TopBar.tsx, branch on `onBack`: when it is supplied render only the back control and the title in a single row and skip the scope/account row entirely. Tab roots keep the current two-row shape.

## [major] In dark mode the primary button prints a dark navy label and a dark spinner on a blue fill, because the design's onPrimary colour was never copied into the tokens

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/PrimaryButton.tsx:43-47
- what the owner experiences: With the app set to dark, "Yes, sign out", "Sign in" and every other main action button reads as greyed-out rather than as the thing to press, and the busy spinner nearly disappears into the button.
- fix: Add `onPrimary: '#FFFFFF'` to both halves of `palette` in tokens.ts and use `theme.color.onPrimary` at PrimaryButton.tsx:43 and :47.

## [major] The scope sheet never shows which scope is currently selected, so the control cannot answer its own question

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:77-111
- what the owner experiences: The owner taps the header to check or change what they are looking at, and the sheet that opens is an undifferentiated list of names with no mark on the one already in force. They must close it, read the header text, and open it again.
- fix: In the map at ScopeSelector.tsx:93, compare each site against `scope` and give the matching row `backgroundColor: theme.color.primarySoft`, `borderRadius: theme.radius.md` and a trailing `<Icon name="check" color={theme.color.primary} size={20} />`; do the same for the All sites row when `scope.kind === 'all-sites'`.

## [major] MetricCard hides its own caption from a screen reader and speaks a missing number as an em dash

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/MetricCard.tsx:19-20
- what the owner experiences: A screen-reader user hears "Alerts today: 12" and never hears the caption that says what period the 12 covers — the number arrives with no scope. When the figure is unknown they hear the label followed by nothing at all, which sounds like a value of zero.
- fix: Build the label from all three parts and name the gap: `accessibilityLabel={[label, value === null ? 'not available' : String(value), caption].filter(Boolean).join('. ')}`.

## [minor] Reduce-motion is fully wired and read by nothing — seven sheets animate regardless of the phone's accessibility setting

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:30
- what the owner experiences: Someone who has turned off animations in Android accessibility settings — often because motion makes them queasy — still gets every panel sliding up the screen. The app has the plumbing to respect that choice and never asks.
- fix: In each sheet call `const reduceMotion = useReduceMotion();` and pass `animationType={reduceMotion ? 'none' : 'slide'}`. Start with the shared one at ScopeSelector.tsx:51 since it is on every screen. Also set `animation: reduceMotion ? 'none' : undefined` in RootNavigator.tsx:40 screenOptions.

## [minor] In dark mode the strip behind the notch and the home indicator stays light grey

- lens: scroll-layout
- where: apps/mobile/App.tsx:125
- what the owner experiences: Switch the app to dark in Settings and the phone shows a near-black app framed by a light grey band top and bottom. It reads as a rendering fault, not a theme.
- fix: Lift the frame colour out of the constant: render the SafeAreaView inside the ThemeProvider (or pass the resolved `theme.color.bg` down) so the inset padding tracks the scheme. Note this is the safe-area frame specifically, not a palette token — palette.dark.bg (#0E1218) is already correct.

## [minor] The five tab labels are the only text in the app that is not Inter — they render Roboto Medium at 10px

- lens: legibility
- where: apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:36-49 (and navigation/RootNavigator.tsx:36)
- what the owner experiences: The one strip of text that is on screen no matter which tab the owner is in — Home, Live, Alerts, Plates, More — is set in a different typeface and a size smaller than anything else in the app. It reads as chrome borrowed from another product sitting under a Veyviz screen.
- fix: Add `tabBarLabelStyle: { fontFamily: theme.fontFamily.semibold, fontSize: theme.fontSize.caption, lineHeight: theme.lineHeight.caption }` to the screenOptions object in AppTabs.tsx. That single line gives 11px Inter SemiBold, exactly the design's value.

## [minor] Plates shows a car icon; the design draws a number plate — and its own shape is already in the repo, unused

- lens: legibility
- where: apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:46-48 and navigation/routes.ts:51-57
- what the owner experiences: The Plates tab is labelled with a car. The feature is number-plate reading, not vehicles — a car icon points the owner at the wrong noun, and at a glance in sunlight the icon is what is read first, not the 10px word under it.
- fix: Replace the MaterialIcons element in AppTabs.tsx:47 with `<Icon color={color} name={route.name.toLowerCase()} size={size} />` (importing Icon from design-system/components) and delete the TAB_ICONS table at routes.ts:51-57. The five names already match icons.ts keys one-for-one.

## [minor] A long site name in the scope button cannot shrink and cannot ellipsize, so it pushes the top bar's buttons off screen

- lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:26-48 (in the row at TopBar.tsx:32-48)
- what the owner experiences: With a real site name ("Gate Entrance", "Central Distribution") the scope button widens until the account button and any trailing action are shoved past the right edge of the phone. The owner loses controls, and the site name still does not truncate cleanly — it just runs into whatever is beside it.
- fix: Add `flexShrink: 1` to the Pressable style at ScopeSelector.tsx:30 and `numberOfLines={1}` to the Text at ScopeSelector.tsx:37. Two properties; matches what TopBar already does for its own title.

## [minor] The whole 13px label tier ships at weight 400 — lighter than both the token table and the prototype

- lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/TextField.tsx:34-35, SectionHeader.tsx:39-40, HumanLocationLabel.tsx:23-24, MetricCard.tsx:46-47, TextField.tsx:95-96
- what the owner experiences: Field labels, section actions and the words under every number are set in the thinnest weight at 13px. On a bright screen outdoors — which is when a security app gets opened — thin 13px grey is the first thing to disappear. The design draws all of these a full 200 weight units heavier.
- fix: Swap `theme.fontFamily.regular` for `theme.fontFamily.medium` at every `fontSize.label` site listed above; use `theme.fontFamily.semibold` for the two form labels (TextField.tsx:34, SectionHeader.tsx:39) to match the prototype's 600.

## [minor] The back button has no shape — it is a bare chevron floating on the page background

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/IconButton.tsx:23-32
- what the owner experiences: The control that gets you out of a detail screen looks like decoration rather than a button, and the only press feedback is a slight fade. On a light grey page a grey chevron is the least visible thing in the header.
- fix: Add an optional `filled` prop to IconButton that applies `backgroundColor: theme.color.surface2`, `borderRadius: theme.radius.md`, 40x40; pass it from TopBar.tsx:53 for the back arrow. The same treatment gives the account button an edge it currently lacks.

## [minor] The tab bar — the one piece of chrome on every screen — uses Material Icons glyphs and the phone's system font while the rest of the app is Inter, and the design's own five tab shapes already sit unused in this repo

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/navigation/AppTabs.tsx:46-48
- what the owner experiences: The strip along the bottom of every screen is drawn in a different icon style and a different typeface from everything above it — filled Material glyphs and Roboto text under thin outlined icons and Inter. It reads as a different app's navigation bolted on.
- fix: Replace the MaterialIcons element at AppTabs.tsx:47 with `<Icon name={TAB_ICONS[route.name]} size={size} color={color} />` and change routes.ts:51-57 to the design names (`home`, `live`, `alerts`, `plates`, `more`). Add `tabBarLabelStyle: { fontFamily: theme.fontFamily.semibold, fontSize: 11 }` to screenOptions. No native rebuild is needed — react-native-svg is already imported by Icon.tsx:3.
