# UX findings for src/redesign-v2/design-system/components/PrimaryButton.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 0

## [major] The disabled Continue / Sign in label sits at ~2.25:1 — and that is the resting state of both sign-in screens

- area: auth lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/PrimaryButton.tsx:38 (entered from AccountDiscoveryScreen.tsx:116 and PasswordLoginScreen.tsx:148)
- what the owner experiences: On the very first screen, the button you are working toward is a pale smear. Outdoors you cannot read what it says, so you cannot tell whether it is "Continue" you are aiming for or something else.
- suggested fix: Stop using group opacity for the disabled state. In PrimaryButton.tsx:31-51, when `inert` is true set `backgroundColor: theme.color.surface2` and the label `color: theme.color.text3` — a pair tokens.contract.test.mjs already asserts at ≥4.5:1 — and keep `opacity` only for the pressed state.

## [major] In dark mode the primary button prints a dark navy label and a dark spinner on a blue fill, because the design's onPrimary colour was never copied into the tokens

- area: design-system lens: hierarchy
- where: apps/mobile/src/redesign-v2/design-system/components/PrimaryButton.tsx:43-47
- what the owner experiences: With the app set to dark, "Yes, sign out", "Sign in" and every other main action button reads as greyed-out rather than as the thing to press, and the busy spinner nearly disappears into the button.
- suggested fix: Add `onPrimary: '#FFFFFF'` to both halves of `palette` in tokens.ts and use `theme.color.onPrimary` at PrimaryButton.tsx:43 and :47.
