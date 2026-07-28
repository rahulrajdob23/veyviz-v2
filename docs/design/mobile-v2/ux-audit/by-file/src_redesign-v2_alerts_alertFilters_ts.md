# UX findings for src/redesign-v2/alerts/alertFilters.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 2, minor 0

## [major] Critical and High are drawn in one identical red while the header counts only Critical

- area: alerts lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/alertFilters.ts:58-64, components/AlertCard.tsx:19-20, AlertsNavigator.tsx:92-94
- what the owner experiences: This tenant has 77 high and 0 critical. The header therefore reads "0 critical now" above a screen of 77 identically red pills with the identical warning glyph. The one number the owner is meant to triage on contradicts the colour of everything under it, and the two severities cannot be told apart by anything except reading the word.
- suggested fix: Add the design's distinct high-severity orange as a palette token (`#E4632B`, prototype line 1267) and give `high` its own tone; or, at minimum, give high a different `icon` in SEVERITY_PRESENTATION so shape separates it from critical.

## [major] Critical and High are the identical red in the chips and on every card, so the top severity cannot be told from the second

- area: alerts lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/alertFilters.ts:58-64 and components/AlertCard.tsx:19-20
- what the owner experiences: Two chips sitting side by side in the severity rail are the same shade of red with the same border, and on this tenant 77 of 78 alerts are High — so the whole queue is one flat red. Nothing on the screen would look different if a genuine Critical arrived tomorrow.
- suggested fix: Add a `dangerHigh` / `dangerHighSoft` pair to the palette in design-system/tokens.ts (the design's #E4632B, darkened the same way the other light accents already were per the note at tokens.ts:72-79), extend ChipTone and StatusTone with it, and map `high` to it in both alertFilters.ts:61 and AlertCard.tsx:20 — also swapping High's icon off 'error' so the two differ even in greyscale.
