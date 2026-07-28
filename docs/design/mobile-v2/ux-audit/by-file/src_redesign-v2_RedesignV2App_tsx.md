# UX findings for src/redesign-v2/RedesignV2App.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 0, minor 1

## [minor] Three lines in the account sheet carry a token size but no fontFamily, so they render in Roboto beside Inter

- area: auth lens: legibility
- where: apps/mobile/src/redesign-v2/RedesignV2App.tsx:178, :188, :226
- what the owner experiences: Open the account sheet and the name is in one typeface while the business under it, the 'Switch business' label and the sign-out warning are in another. It looks like two apps stitched together at the moment you are deciding whether to sign out.
- suggested fix: Add `fontFamily: theme.fontFamily.regular` to lines 178 and 226, and `fontFamily: theme.fontFamily.semibold` to line 188 (it is a group label, not body). Then extend tools/checkV2Tokens.mjs to fail any style object that sets `fontSize:` without a sibling `fontFamily:`, so this class of defect cannot come back.
