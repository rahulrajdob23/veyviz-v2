# UX findings for tools/checkV2Tokens.mjs

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Forty-seven lines of text set a size and no typeface — five audits each found their own slice of one defect with one place to stop it

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/tools/checkV2Tokens.mjs:17 (defects across 19 files under apps/mobile/src/redesign-v2)
- what the owner experiences: Roughly a quarter of the text in the app renders in the phone's own font instead of the brand font, and it changes line by line inside the same card — the site name in one face, the sentence under it in another. It does not look broken; it looks cheap, and it is the first thing a person notices before they can say why.
- suggested fix: Add one rule to checkV2Tokens.mjs beside findRawColours: fail any style object that sets `fontSize:` without a sibling `fontFamily:`. Run it, take the list, and add the matching `theme.fontFamily.*` to each site. That closes all 47 at once and stops the 48th, which is cheaper than the five separate per-area sweeps currently proposed.
