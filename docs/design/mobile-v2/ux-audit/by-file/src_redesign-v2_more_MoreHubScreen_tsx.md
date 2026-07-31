# UX findings for src/redesign-v2/more/MoreHubScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 0, minor 2

## [minor] Two icon systems are drawn on the same screen, with two different chevrons

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:130
- what the owner experiences: On the More hub, the arrow on the account card is a filled Material triangle-ish chevron and the arrows on the five rows below it are thin stroked ones. On Home, the cards the owner looks at first are drawn in a different icon style from the rest of the screen. It reads as unfinished.
- suggested fix: Swap MoreHubScreen.tsx:130 to `<Icon color={theme.color.primary} name="forward" size={18} />`; HomeHeader.tsx:122 to `name="building"` and :153 to `name="expand"` via `Icon`; and AttentionCard.tsx:14-19 to `{'urgent-alert': 'attention', 'watchlist-match': 'person', 'camera-fault': 'camera-unavailable', 'vehicle-activity': 'vehicle'}` through `Icon`. All four names already exist in icons.ts.

## [minor] Nothing in the app caps font scaling, and the account card is built so the name is the first thing to break

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:98
- what the owner experiences: At Android's largest font setting the person's or business's name is the only thing in the card that can shrink, so it is cut to two or three letters while the word 'Switch' beside it keeps its full length — and the initials in the round badge grow past the 40dp circle and spill onto the name. The owner cannot read whose account they are looking at.
- suggested fix: Set `maxFontSizeMultiplier={1.6}` on the 'Switch' label and on Avatar's initials (both are furniture, not content), leave the name uncapped, and give the trailing 'Switch' Text `flexShrink: 1` with `numberOfLines={1}`. Better still, set an app-wide default cap once in RedesignV2App.tsx alongside the useFonts call at :498.
