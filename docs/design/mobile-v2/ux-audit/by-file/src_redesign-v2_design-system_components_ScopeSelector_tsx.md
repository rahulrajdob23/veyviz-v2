# UX findings for src/redesign-v2/design-system/components/ScopeSelector.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 4, minor 1

## [major] Tapping anywhere inside the scope sheet closes it

- area: design-system lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:52-57
- what the owner experiences: Reaching for a site and landing a few pixels off a row shuts the whole sheet, and the owner has to open it and aim again. On the one control that decides what every other tab is showing.
- suggested fix: Wrap the sheet body at ScopeSelector.tsx:57 in `<Pressable onPress={() => undefined}>`, the same swallow already used at RedesignV2App.tsx:145.

## [major] The scope sheet has no height cap, so its own ScrollView never gets a viewport and the heading is pushed off the top of the screen

- area: design-system lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:57-76
- what the owner experiences: With a handful of sites this is invisible. For an owner with a long list of sites the sheet grows past the top of the phone, "Show" disappears, and dragging the list does nothing because the app does not think it is scrollable.
- suggested fix: Add `maxHeight: '88%'` to the sheet body style at ScopeSelector.tsx:57, matching the design, so the inner ScrollView gets a bounded box. Same change needed on the AccountSheet body at RedesignV2App.tsx:146.

## [major] No sheet pads for the home indicator — the last row and the sign-out button sit under the gesture bar

- area: design-system lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:62
- what the owner experiences: The bottom item in the sheet — the last site in the list, or the sign-out button — is half-covered by the phone's gesture bar, so pressing it either misses or triggers a system swipe.
- suggested fix: Take `useSafeAreaInsets()` inside each sheet and set `paddingBottom: theme.spacing.md + insets.bottom` on the sheet body (ScopeSelector.tsx:62, RedesignV2App.tsx:152).

## [major] The scope sheet never shows which scope is currently selected, so the control cannot answer its own question

- area: design-system lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:77-111
- what the owner experiences: The owner taps the header to check or change what they are looking at, and the sheet that opens is an undifferentiated list of names with no mark on the one already in force. They must close it, read the header text, and open it again.
- suggested fix: In the map at ScopeSelector.tsx:93, compare each site against `scope` and give the matching row `backgroundColor: theme.color.primarySoft`, `borderRadius: theme.radius.md` and a trailing `<Icon name="check" color={theme.color.primary} size={20} />`; do the same for the All sites row when `scope.kind === 'all-sites'`.

## [minor] A long site name in the scope button cannot shrink and cannot ellipsize, so it pushes the top bar's buttons off screen

- area: design-system lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/ScopeSelector.tsx:26-48 (in the row at TopBar.tsx:32-48)
- what the owner experiences: With a real site name ("Gate Entrance", "Central Distribution") the scope button widens until the account button and any trailing action are shoved past the right edge of the phone. The owner loses controls, and the site name still does not truncate cleanly — it just runs into whatever is beside it.
- suggested fix: Add `flexShrink: 1` to the Pressable style at ScopeSelector.tsx:30 and `numberOfLines={1}` to the Text at ScopeSelector.tsx:37. Two properties; matches what TopBar already does for its own title.
