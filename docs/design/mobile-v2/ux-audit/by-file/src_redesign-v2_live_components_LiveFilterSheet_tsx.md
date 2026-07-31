# UX findings for src/redesign-v2/live/components/LiveFilterSheet.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] The filter sheet's Apply button sits flush on the bottom edge, under the gesture bar — the design reserves a safe-area inset there

- area: live lens: scroll-layout
- where: apps/mobile/src/redesign-v2/live/components/LiveFilterSheet.tsx:75-83
- what the owner experiences: "Apply filters" — a 48px target — ends up partly under the phone's home indicator/gesture strip, so pressing it can swipe the app away instead. On a device with a chin, the button is hard to hit at all.
- suggested fix: Take `useSafeAreaInsets()` in LiveFilterSheet and set the sheet's padding as `paddingBottom: theme.spacing.md + insets.bottom` at :82, keeping 16px on the other three sides.
