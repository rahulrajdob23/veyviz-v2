# UX findings for src/redesign-v2/state/ReduceMotionContext.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 0, minor 2

## [minor] Reduce-motion is wired at the root and read by nothing; both sheets hard-code a slide animation

- area: auth lens: scroll-layout
- where: apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:30; apps/mobile/src/redesign-v2/auth/WorkspaceSwitcherSheet.tsx:74; apps/mobile/src/redesign-v2/RedesignV2App.tsx:138
- what the owner experiences: An owner who has turned off animations in their phone's accessibility settings still gets the sheet sliding up the screen. The provider is in place and the test passes, but the setting has no effect anywhere in the app.
- suggested fix: In both sheets: `const reduceMotion = useReduceMotion();` then `animationType={reduceMotion ? 'none' : 'slide'}`.

## [minor] Reduce-motion is fully wired and read by nothing — seven sheets animate regardless of the phone's accessibility setting

- area: design-system lens: scroll-layout
- where: apps/mobile/src/redesign-v2/state/ReduceMotionContext.tsx:30
- what the owner experiences: Someone who has turned off animations in Android accessibility settings — often because motion makes them queasy — still gets every panel sliding up the screen. The app has the plumbing to respect that choice and never asks.
- suggested fix: In each sheet call `const reduceMotion = useReduceMotion();` and pass `animationType={reduceMotion ? 'none' : 'slide'}`. Start with the shared one at ScopeSelector.tsx:51 since it is on every screen. Also set `animation: reduceMotion ? 'none' : undefined` in RootNavigator.tsx:40 screenOptions.
