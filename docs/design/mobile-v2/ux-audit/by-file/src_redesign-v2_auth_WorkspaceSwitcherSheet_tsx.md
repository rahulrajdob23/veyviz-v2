# UX findings for src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 2

## [major] In the account switcher you cannot see which business you are currently in

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:112-138
- what the owner experiences: Three businesses stack up as one grey wall of avatar-plus-name lines, and the owner has to hunt to the right edge of the screen for a small tick to answer the sheet's own question — which one am I in? On a security app, opening the wrong business is a real mistake.
- suggested fix: Give every row `borderRadius: theme.radius.lg`, `borderWidth: 1.5`, `padding: theme.spacing.sm`, and switch `backgroundColor`/`borderColor` to `primarySoft`/`primary` for the active tenant. Add a `gap` between rows so each is a separate card.

## [major] In the switcher, "Add another account" reads as a fourth business and red "Sign out" sits 12px below it with no confirmation

- area: auth lens: hierarchy
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:142-192
- what the owner experiences: Four rows that look the same: three businesses, then a fourth that is actually an action. Twelve pixels below that, a red word that ends the session and deletes the fingerprint setup, with nothing asked. The same app confirms this twice elsewhere; here it does not.
- suggested fix: Move "Add another account" out of the ScrollView and render it as a full-width `surface2` button, then separate "Sign out" with `spacing.lg` and route it through the same confirmation state used in RedesignV2App.tsx:224-244.

## [major] The workspace switcher sheet's inner list cannot scroll and its Sign out sits under the gesture bar

- area: more lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:81-105,172
- what the owner experiences: Opened from the account card at the top of More. With a handful of businesses the sheet grows off the top of the screen and the list inside it will not move; on a gesture-navigation phone the red "Sign out" text sits directly under the home indicator, which is both hard to hit and easy to hit by accident.
- suggested fix: Put `maxHeight: '70%'` on the sheet View at :82 and `style={{ flexShrink: 1 }}` on the ScrollView at :105 so it gets a bounded viewport, and add `paddingBottom: theme.spacing.md + insets.bottom` from `useSafeAreaInsets()` (react-native-safe-area-context is already a dependency — native/components/OperationalFilterSheet.tsx:11 imports it).

## [minor] The workspace switcher's only explanatory line has no fontFamily and is set two sizes above the design

- area: auth lens: legibility
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:101-103
- what the owner experiences: The sentence that explains why each business needs its own login is drawn in a different typeface from the heading right above it, and it is large enough to compete with the list of businesses underneath instead of supporting it.
- suggested fix: `style={{ color: theme.color.text2, fontSize: theme.fontSize.label, fontFamily: theme.fontFamily.medium, lineHeight: theme.lineHeight.label }}`.

## [minor] The account sheet always slides; the app's reduce-motion setting is read by nothing

- area: more lens: scroll-layout
- where: apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:74
- what the owner experiences: An owner who has turned on "remove animations" in Android accessibility settings still gets a sliding sheet every time they tap their business name. The setting the app claims to support does nothing anywhere.
- suggested fix: `const reduceMotion = useReduceMotion();` in WorkspaceSwitcherSheet and `animationType={reduceMotion ? 'none' : 'slide'}` on line 74. Then do the same for the other Modals and any Animated usage, or delete ReduceMotionContext rather than shipping a provider that governs nothing.
