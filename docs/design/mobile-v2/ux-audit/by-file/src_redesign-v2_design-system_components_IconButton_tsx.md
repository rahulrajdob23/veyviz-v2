# UX findings for src/redesign-v2/design-system/components/IconButton.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 0, minor 2

## [minor] The app's one analytics door is a bordered tile on Home, a bare glyph on three tabs, and missing on the fifth

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/IconButton.tsx:23-32 (call sites home/components/HomeHeader.tsx:159-161 vs live/LiveGridScreen.tsx:434, alerts/AlertsListScreen.tsx:138, insights/LnprListScreen.tsx:162)
- what the owner experiences: The button that opens the whole numbers view looks like a real button on Home and like faint grey decoration on Live, Alerts and Plates — and disappears entirely on More. The owner learns it as a button in one place and then cannot see it in the three places they would most use it.
- suggested fix: Give IconButton an optional `filled` prop applying `backgroundColor: theme.color.surface`, `borderWidth: 1`, `borderColor: theme.color.border`, `borderRadius: theme.radius.md` and `color: theme.color.text`, pass it from InsightsButton (InsightsOverlay.tsx:39) so all four call sites get the design's tile at once, and delete ChromeButton from HomeHeader.tsx:22-36. Use the same `filled` for the Live/Plates filter buttons, which the design draws the same way.

## [minor] The back button has no shape — it is a bare chevron floating on the page background

- area: design-system lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/IconButton.tsx:23-32
- what the owner experiences: The control that gets you out of a detail screen looks like decoration rather than a button, and the only press feedback is a slight fade. On a light grey page a grey chevron is the least visible thing in the header.
- suggested fix: Add an optional `filled` prop to IconButton that applies `backgroundColor: theme.color.surface2`, `borderRadius: theme.radius.md`, 40x40; pass it from TopBar.tsx:53 for the back arrow. The same treatment gives the account button an edge it currently lacks.
