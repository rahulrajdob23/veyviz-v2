# UX audit — more

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 2, major 14, minor 6

## [blocker] Notifications, Recordings and Reports lists have no bounded height, so they cannot scroll and virtualisation never engages

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:96 (with NotificationsScreen.tsx:46,71,81 / RecordingsScreen.tsx:25,26,33 / ReportsScreen.tsx:43,44,81)
- what the owner experiences: On the Notifications, Recordings and Reports screens the owner sees the rows that fit on the first screenful and cannot swipe to reach anything below them. The bottom of the list is drawn off the edge of the phone. Because the list also believes it is as tall as its content, every single row is built up front, which is exactly the stutter the owner complained about.
- fix: Add an optional `containerStyle?: StyleProp<ViewStyle>` prop to ResourceBoundary and spread it onto the ready-state View at ResourceBoundary.tsx:96, then pass `containerStyle={{ flex: 1 }}` from NotificationsScreen.tsx:71, RecordingsScreen.tsx:26 and ReportsScreen.tsx:44. Do NOT change the View's default: AlertDetailScreen.tsx:276 and InsightsHomeScreen.tsx:651 render the same boundary inside a ScrollView, where auto height is correct.

## [blocker] Notifications, Recordings and Reports put a FlatList inside an unflexed View, so the list has no bounded height

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:96 (consumed by more/NotificationsScreen.tsx:81, more/RecordingsScreen.tsx:33, more/ReportsScreen.tsx:81)
- what the owner experiences: The owner opens Notifications, Recordings or Reports, sees the first screenful, and cannot get to anything below it. The 'Show older' button at the foot of Notifications is off the bottom of the screen and unreachable.
- fix: Add `flex: 1` to the wrapper View at ResourceBoundary.tsx:96 (or, narrower and safer for the other 11 call sites, accept a `style` prop and pass `{ flex: 1 }` from the three More list screens). Note AlertsListScreen is unaffected only because its boundary sits inside a ScrollView (AlertsListScreen.tsx:105) — these three do not.

## [major] Recordings has no way past the first page, and says so without offering one

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/more/useRecordings.ts:17,26
- what the owner experiences: The owner is told there are more recordings than are shown and given no gesture, button or scroll that reaches them. The list simply ends at fifty and the banner sits there as a dead statement.
- fix: Give `useRecordings` a page cursor exactly as `useNotifications.loadMore` does, and add the same `ListFooterComponent` "Show older" SecondaryButton to RecordingsScreen.tsx:33's FlatList. The API already takes the page argument that line 17 hardcodes.

## [major] The workspace switcher sheet's inner list cannot scroll and its Sign out sits under the gesture bar

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:81-105,172
- what the owner experiences: Opened from the account card at the top of More. With a handful of businesses the sheet grows off the top of the screen and the list inside it will not move; on a gesture-navigation phone the red "Sign out" text sits directly under the home indicator, which is both hard to hit and easy to hit by accident.
- fix: Put `maxHeight: '70%'` on the sheet View at :82 and `style={{ flexShrink: 1 }}` on the ScrollView at :105 so it gets a bounded viewport, and add `paddingBottom: theme.spacing.md + insets.bottom` from `useSafeAreaInsets()` (react-native-safe-area-context is already a dependency — native/components/OperationalFilterSheet.tsx:11 imports it).

## [major] The stack header title on all seven More screens has no fontFamily either, so the largest word on each screen is Roboto

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/MoreNavigator.tsx:46
- what the owner experiences: The one word that tells the owner which screen they are on is in a different typeface from the content underneath it, on every screen in this tab.
- fix: `headerTitleStyle: { color: theme.color.text, fontFamily: theme.fontFamily.bold, fontSize: theme.fontSize.section }` — the design's overlay headers are `font:700 16px Inter` (prototype 917, 936, 958), and `fontSize.section` is 17, the nearest token.

## [major] The notification time slot prints 'Last seen 22 minutes ago' where the design prints '22m', and eats enough of the row to truncate the alert title

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:80
- what the owner experiences: A notification reading 'Critical · Person detected after hours' is cut to 'Critical · Person detec…' so that a phrase saying 'twenty-two minutes' the long way can sit beside it. The words that matter are the ones being thrown away, and 'Last seen' is the wrong verb — a notification happened, it was not last seen.
- fix: Do not reuse FreshnessLabel here. Render the design's short relative form ('4m', '22m', '2h') in a Text with `fontFamily: theme.fontFamily.semibold`, `fontSize: theme.fontSize.caption`, `fontVariant: ['tabular-nums']` and `numberOfLines={1}`, and show nothing rather than 'Last seen — unknown' when occurredAt is null.

## [major] A recording's start time is printed as a full machine locale timestamp with seconds, at the smallest size in the type scale

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/recordingProjection.ts:69
- what the owner experiences: The line that answers 'when was this?' reads '7/28/2026, 9:41:00 AM · 3:24' in the smallest type on the screen, and because it has no line limit it wraps to two lines on a narrow phone — so the timestamp ends up taller than the camera name above it. The design shows 'Today · 21:04'.
- fix: Format day-relative in recordingProjection: 'Today · HH:MM' / 'Yesterday · HH:MM' / 'D MMM · HH:MM', never seconds. On RecordingCard.tsx:56 add `fontFamily: theme.fontFamily.regular`, `fontVariant: ['tabular-nums']` and `numberOfLines={1}`.

## [major] 'Immediately' does not fit its unlock-delay chip at the default font size, and there is no line limit escape

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:163
- what the owner experiences: The chip that says the phone locks straight away reads 'Immediat…' out of the box on a normal phone, and collapses further the moment the owner has enlarged their system font. This is a security setting; the owner cannot read what they chose.
- fix: Drop to the design's 12px, or add `adjustsFontSizeToFit` with `minimumFontScale={0.85}`, or shorten to 'Now'. Also remove the duplicate `paddingHorizontal: theme.spacing.md` at :133 — the ScrollView already pads.

## [major] The selected unlock-delay chip is a pale tint where the design is a solid blue fill, and nothing but colour says which one is on

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:159
- what the owner experiences: Which unlock delay is active is signalled by a near-white tint and a blue outline. In sunlight, or for a colour-blind owner, all four chips look the same — and this is a security app used outdoors.
- fix: Use the design's solid fill: `backgroundColor: selected ? theme.color.primary : theme.color.surface2` with `color: selected ? '#FFFFFF' : theme.color.text2`. If the tint is kept, put an `<Icon name="check" size={14} />` in the selected chip so the state has a shape as well as a hue.

## [major] In the light theme the unread notification row is the one that disappears; the read row is the one that looks like a card

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:47
- what the owner experiences: On a phone in light mode, the notifications that still need reading melt into the page background while the ones already dealt with stand out. The owner scans the wrong rows.
- fix: Restore the design's `borderWidth: 1, borderColor: theme.color.border` on every row so each row is delimited regardless of fill, and give the unread state a signal that survives the light palette — e.g. keep `surface` for both and add a 3px `dotColor` left bar (the pattern Home's attention cards already use), or use `primarySoft` for unread.

## [major] Every Settings row floats on the bare page — no card, no divider, no background

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:109-235 with more/components/SettingRow.tsx:54-61
- what the owner experiences: Settings reads as one undifferentiated column of grey text. Nothing tells the owner where 'Security' stops and 'Notifications' starts except a bold word, and the four notification switches look like loose controls rather than one group.
- fix: Wrap each section's rows in the same card View MoreHubScreen.tsx:133-141 already builds (surface + border + radius.lg + overflow hidden, `borderBottomWidth: 1` on all but the last row). Cheapest route: lift that wrapper out of MoreHubScreen into a small `SettingGroup` and use it in both places.

## [major] Every notification row prints "Last seen 22 minutes ago" where the design prints "22m", and the title pays for it

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:80 → apps/mobile/src/redesign-v2/state/freshness.ts:19-21
- what the owner experiences: On a 360dp phone the timestamp eats roughly a third of the row, so the thing that says what happened gets cut off mid-sentence. And 'Last seen' is camera-health wording — a notification did not go quiet, it occurred.
- fix: Do not reuse FreshnessLabel here. Render a short relative stamp ("22m", "3h", "2d") with `fontVariant: ['tabular-nums']` and a fixed minWidth so the column aligns down the list. Keep 'Last seen …' for camera liveness, where it is true. When occurredAt is null, say "Time unknown", not "Last seen — unknown".

## [major] The More hub's Notifications badge exists in code, is spoken to screen readers, and is never drawn

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:29,50,63-83 and apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:151-155
- what the owner experiences: The More tab gives no reason to open Notifications. A sighted owner has to tap in to discover whether anything is new; a TalkBack user is told "Notifications, 3 unread" for a badge nobody can see.
- fix: Render the badge between the label and the chevron in SettingRow (danger fill, white bold caption, pill radius), and wire MoreHubScreen to `unreadBadgeLabel(unreadCount(items), capped)` from the notifications resource. Keep the existing rule that 0 and a not-yet-loaded count produce nothing.

## [major] Recordings tells the owner more exists and gives no way to reach it

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/useRecordings.ts:26 and more/RecordingsScreen.tsx:33-45
- what the owner experiences: The owner reads "Showing 50 · more not loaded" and there is no button, no gesture and no filter that gets to recording 51. The banner is a statement that the screen is incomplete.
- fix: Add the same footer the sibling screens already use — `state.hasMore ? <SecondaryButton label="Show older" onPress={state.loadMore} disabled={state.refreshing} disabledHint="Still loading" />` (copy the shape from NotificationsScreen.tsx:87-98) and give useRecordings the page counter it needs. Until that exists, suppress the banner rather than print a dead end.

## [major] A recording pilled "Not ready" is still fully tappable, and the failure blames the phone

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx:28 with more/recordingProjection.ts:53-55
- what the owner experiences: The owner taps a recording the app has just told them is not ready, waits, and is told their phone cannot play protected recordings — which is false. They will conclude the app is broken on their handset rather than that the clip is still being prepared.
- fix: Pass `disabled={!recording.hasClip}` to the Pressable in RecordingCard, set `accessibilityState={{ disabled: !recording.hasClip }}`, and drop the row's opacity so the state is visible. Keep the 'Not ready' pill as the explanation.

## [major] When notification preferences fail to load, Settings shows one sentence, no button, and the wrong cause

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:206-215
- what the owner experiences: If the session has quietly expired, the owner is told their preferences failed to load rather than that they need to sign in — and there is no button to do anything about it. The section is a dead end until the app is force-quit.
- fix: Wrap the notification section in `<ResourceBoundary state={prefs} onRetry={prefs.reload} emptyTitle=… emptyBody=… />` like the rest of the tab, which gives the section correct per-cause copy plus a working 'Try again' / 'Sign in' action for free.

## [minor] Rows sit at double the design's spacing: contentContainerStyle gap and ItemSeparatorComponent both fire

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/more/NotificationsScreen.tsx:83,99 (identical at RecordingsScreen.tsx:35,37 and ReportsScreen.tsx:83,120)
- what the owner experiences: The notification list is spread out to twice the intended airiness, so roughly a third fewer notifications fit on a screenful and the list reads as looser and less scannable than the design.
- fix: Delete the `ItemSeparatorComponent` prop from all three lists and keep `gap` alone. Notifications should be 8px, Recordings and Reports 10px, so set `gap: theme.spacing.xs` on Notifications and a 10px gap on the other two.

## [minor] The account sheet always slides; the app's reduce-motion setting is read by nothing

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:74
- what the owner experiences: An owner who has turned on "remove animations" in Android accessibility settings still gets a sliding sheet every time they tap their business name. The setting the app claims to support does nothing anywhere.
- fix: `const reduceMotion = useReduceMotion();` in WorkspaceSwitcherSheet and `animationType={reduceMotion ? 'none' : 'slide'}` on line 74. Then do the same for the other Modals and any Animated usage, or delete ReduceMotionContext rather than shipping a provider that governs nothing.

## [minor] Fifteen of the twenty-two Text nodes in more/ set a size but no fontFamily, so most of the More tab renders in Roboto, not Inter

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:65
- what the owner experiences: Every row label on the More hub — Recordings, Reports, Notifications, Settings, Help & support — and every label and explanation in Settings, and both Help paragraphs, are drawn in the phone's stock Android typeface at the wrong weight, while a handful of neighbouring lines on the same screen (the 'Switch' link, the 'Read all' action, 'RECENT REPORTS') are in Inter. Two typefaces sit inches apart in the same card and the whole tab reads as unfinished.
- fix: Add the matching `fontFamily: theme.fontFamily.*` to each of the 16 sites above. Regular for HelpScreen 19/26, SettingRow 67, MoreHubScreen 114/188, SettingsScreen 137/189/200/210/243, NotificationRow 75, RecordingCard 56, ReportRow 67; semibold for SettingRow 65 and RecordingCard 50 (design: `font:600 15px Inter`, prototype line 469 / 904). See the NotificationRow finding below before touching NotificationRow:67.

## [minor] The current theme is demoted from a 13px blue value to an 11px grey subtitle, where it reads as the opposite of what it means

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:112
- what the owner experiences: Under a row labelled 'Theme' sits a small grey line saying 'Dark mode'. Every other grey sub-line on this screen ('Password stays your backup', 'The ones worth interrupting you for') describes the row's current state, so this one reads as 'you are in dark mode' — the exact opposite of the truth.
- fix: Render the theme value as a right-aligned trailing value in `theme.color.primary` at `theme.fontSize.label` with `fontFamily: theme.fontFamily.semibold` (a new trailing-value slot on SettingRow, matching prototype 970), not as a `detail` subtitle. Blue-on-the-right reads as 'tap to change'; grey-underneath reads as 'this is what it is'.

## [minor] Nothing in the app caps font scaling, and the account card is built so the name is the first thing to break

- lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:98
- what the owner experiences: At Android's largest font setting the person's or business's name is the only thing in the card that can shrink, so it is cut to two or three letters while the word 'Switch' beside it keeps its full length — and the initials in the round badge grow past the 40dp circle and spill onto the name. The owner cannot read whose account they are looking at.
- fix: Set `maxFontSizeMultiplier={1.6}` on the 'Switch' label and on Avatar's initials (both are furniture, not content), leave the name uncapped, and give the trailing 'Switch' Text `flexShrink: 1` with `numberOfLines={1}`. Better still, set an app-wide default cap once in RedesignV2App.tsx alongside the useFonts call at :498.

## [minor] Nothing on the More hub or Settings responds to a press

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:54-61
- what the owner experiences: The account card at the top of More flashes when touched and the six rows underneath it do not. On a slow screen transition the owner cannot tell whether their tap registered, so they tap again.
- fix: Change SettingRow's style to `({ pressed }) => ({ …, opacity: pressed ? 0.8 : 1 })`, matching the two siblings on the same screen. While `disabled` is true (the Settings switches during a save, SettingsScreen.tsx:225) also drop opacity to ~0.5 — today `disabled` changes nothing visible at all.
