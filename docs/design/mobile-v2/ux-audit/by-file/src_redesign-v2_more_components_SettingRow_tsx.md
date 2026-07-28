# UX findings for src/redesign-v2/more/components/SettingRow.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 2

## [major] SettingRow takes a badge and an icon tile and draws neither

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:15,29,33,41,63-83
- what the owner experiences: A blind user is told "Notifications, 4 unread". A sighted user sees nothing — the badge is invisible. The More hub's rows are also flat grey glyphs instead of the design's tinted tiles, so Recordings, Reports, Notifications and Settings all read as one undifferentiated grey stripe.
- suggested fix: In the render at line 63, wrap `{glyph}` in a 36x36 `View` with `backgroundColor: theme.color.surface2, borderRadius: theme.radius.sm` when `iconTile` is true; and before the chevron at line 82 render `{badge ? <StatusPill tone="danger" .../>` or a small pill `<View><Text>{badge}</Text></View>` when `badge` is non-null. Then have MoreHubScreen.tsx:66 pass `iconTile` and the unread count.

## [major] The More hub's Notifications badge exists in code, is spoken to screen readers, and is never drawn

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:29,50,63-83 and apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:151-155
- what the owner experiences: The More tab gives no reason to open Notifications. A sighted owner has to tap in to discover whether anything is new; a TalkBack user is told "Notifications, 3 unread" for a badge nobody can see.
- suggested fix: Render the badge between the label and the chevron in SettingRow (danger fill, white bold caption, pill radius), and wire MoreHubScreen to `unreadBadgeLabel(unreadCount(items), capped)` from the notifications resource. Keep the existing rule that 0 and a not-yet-loaded count produce nothing.

## [minor] Fifteen of the twenty-two Text nodes in more/ set a size but no fontFamily, so most of the More tab renders in Roboto, not Inter

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:65
- what the owner experiences: Every row label on the More hub — Recordings, Reports, Notifications, Settings, Help & support — and every label and explanation in Settings, and both Help paragraphs, are drawn in the phone's stock Android typeface at the wrong weight, while a handful of neighbouring lines on the same screen (the 'Switch' link, the 'Read all' action, 'RECENT REPORTS') are in Inter. Two typefaces sit inches apart in the same card and the whole tab reads as unfinished.
- suggested fix: Add the matching `fontFamily: theme.fontFamily.*` to each of the 16 sites above. Regular for HelpScreen 19/26, SettingRow 67, MoreHubScreen 114/188, SettingsScreen 137/189/200/210/243, NotificationRow 75, RecordingCard 56, ReportRow 67; semibold for SettingRow 65 and RecordingCard 50 (design: `font:600 15px Inter`, prototype line 469 / 904). See the NotificationRow finding below before touching NotificationRow:67.

## [minor] Nothing on the More hub or Settings responds to a press

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/SettingRow.tsx:54-61
- what the owner experiences: The account card at the top of More flashes when touched and the six rows underneath it do not. On a slow screen transition the owner cannot tell whether their tap registered, so they tap again.
- suggested fix: Change SettingRow's style to `({ pressed }) => ({ …, opacity: pressed ? 0.8 : 1 })`, matching the two siblings on the same screen. While `disabled` is true (the Settings switches during a save, SettingsScreen.tsx:225) also drop opacity to ~0.5 — today `disabled` changes nothing visible at all.
