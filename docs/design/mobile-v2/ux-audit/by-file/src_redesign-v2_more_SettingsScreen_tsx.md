# UX findings for src/redesign-v2/more/SettingsScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 4, minor 1

## [major] 'Immediately' does not fit its unlock-delay chip at the default font size, and there is no line limit escape

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:163
- what the owner experiences: The chip that says the phone locks straight away reads 'Immediat…' out of the box on a normal phone, and collapses further the moment the owner has enlarged their system font. This is a security setting; the owner cannot read what they chose.
- suggested fix: Drop to the design's 12px, or add `adjustsFontSizeToFit` with `minimumFontScale={0.85}`, or shorten to 'Now'. Also remove the duplicate `paddingHorizontal: theme.spacing.md` at :133 — the ScrollView already pads.

## [major] The selected unlock-delay chip is a pale tint where the design is a solid blue fill, and nothing but colour says which one is on

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:159
- what the owner experiences: Which unlock delay is active is signalled by a near-white tint and a blue outline. In sunlight, or for a colour-blind owner, all four chips look the same — and this is a security app used outdoors.
- suggested fix: Use the design's solid fill: `backgroundColor: selected ? theme.color.primary : theme.color.surface2` with `color: selected ? '#FFFFFF' : theme.color.text2`. If the tint is kept, put an `<Icon name="check" size={14} />` in the selected chip so the state has a shape as well as a hue.

## [major] Every Settings row floats on the bare page — no card, no divider, no background

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:109-235 with more/components/SettingRow.tsx:54-61
- what the owner experiences: Settings reads as one undifferentiated column of grey text. Nothing tells the owner where 'Security' stops and 'Notifications' starts except a bold word, and the four notification switches look like loose controls rather than one group.
- suggested fix: Wrap each section's rows in the same card View MoreHubScreen.tsx:133-141 already builds (surface + border + radius.lg + overflow hidden, `borderBottomWidth: 1` on all but the last row). Cheapest route: lift that wrapper out of MoreHubScreen into a small `SettingGroup` and use it in both places.

## [major] When notification preferences fail to load, Settings shows one sentence, no button, and the wrong cause

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:206-215
- what the owner experiences: If the session has quietly expired, the owner is told their preferences failed to load rather than that they need to sign in — and there is no button to do anything about it. The section is a dead end until the app is force-quit.
- suggested fix: Wrap the notification section in `<ResourceBoundary state={prefs} onRetry={prefs.reload} emptyTitle=… emptyBody=… />` like the rest of the tab, which gives the section correct per-cause copy plus a working 'Try again' / 'Sign in' action for free.

## [minor] The current theme is demoted from a 13px blue value to an 11px grey subtitle, where it reads as the opposite of what it means

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/SettingsScreen.tsx:112
- what the owner experiences: Under a row labelled 'Theme' sits a small grey line saying 'Dark mode'. Every other grey sub-line on this screen ('Password stays your backup', 'The ones worth interrupting you for') describes the row's current state, so this one reads as 'you are in dark mode' — the exact opposite of the truth.
- suggested fix: Render the theme value as a right-aligned trailing value in `theme.color.primary` at `theme.fontSize.label` with `fontFamily: theme.fontFamily.semibold` (a new trailing-value slot on SettingRow, matching prototype 970), not as a `detail` subtitle. Blue-on-the-right reads as 'tap to change'; grey-underneath reads as 'this is what it is'.
