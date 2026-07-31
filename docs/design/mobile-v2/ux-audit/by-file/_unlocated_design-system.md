# UX findings for \_unlocated/design-system

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 1

## [major] The bottom safe-area inset is applied twice, so the tab bar floats above a dead strip of background

- area: design-system lens: scroll-layout
- where: apps/mobile/App.tsx:83
- what the owner experiences: On any phone with a gesture bar the tab row sits higher than it should and a band of page-grey shows underneath the white tab strip, so the bar reads as floating rather than as the bottom of the app. It also steals roughly a finger's width of list on every tab.
- suggested fix: Remove `'bottom'` from the edges array at App.tsx:83 (`edges={['top', 'right', 'left']}`) and let the tab bar own the inset, exactly as the design does. The two auth screens and any full-screen sheet then need their own `paddingBottom: insets.bottom`.

## [minor] In dark mode the strip behind the notch and the home indicator stays light grey

- area: design-system lens: scroll-layout
- where: apps/mobile/App.tsx:125
- what the owner experiences: Switch the app to dark in Settings and the phone shows a near-black app framed by a light grey band top and bottom. It reads as a rendering fault, not a theme.
- suggested fix: Lift the frame colour out of the constant: render the SafeAreaView inside the ThemeProvider (or pass the resolved `theme.color.bg` down) so the inset padding tracks the scheme. Note this is the safe-area frame specifically, not a palette token — palette.dark.bg (#0E1218) is already correct.
