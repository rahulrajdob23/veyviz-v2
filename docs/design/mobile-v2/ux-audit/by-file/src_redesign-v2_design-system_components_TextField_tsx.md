# UX findings for src/redesign-v2/design-system/components/TextField.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 1

## [major] Three tabs build the design's search box out of a form field, so the app has no search affordance anywhere

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/design-system/components/TextField.tsx:30-38 (used at live/LiveGridScreen.tsx:427-432, alerts/AlertsListScreen.tsx:135-137, insights/LnprListScreen.tsx:158-163)
- what the owner experiences: On three tabs the owner meets a grey caption floating above an empty rectangle, which reads as a form to fill in rather than a box to type into. The magnifying glass that says 'search here' is absent from the entire app. And Alerts has a search box the design never gave it, sitting where the design put a wider Filter button.
- suggested fix: Add one `SearchField` to design-system/components — `surface2` fill, radius 12, height 42, the design's 'search' glyph (icons.ts:39) leading, the words as `placeholder` not `label` — and use it at LiveGridScreen.tsx:428, LnprListScreen.tsx:159. On Alerts, drop the search field (AlertsListScreen.tsx:135-137) and restore the design's header: title + sub-line on the left, Insights tile + labelled 'Filter' pill on the right. Leave TextField alone; it is a form field and the sign-in screens need it as it is.

## [minor] The whole 13px label tier ships at weight 400 — lighter than both the token table and the prototype

- area: design-system lens: legibility
- where: apps/mobile/src/redesign-v2/design-system/components/TextField.tsx:34-35, SectionHeader.tsx:39-40, HumanLocationLabel.tsx:23-24, MetricCard.tsx:46-47, TextField.tsx:95-96
- what the owner experiences: Field labels, section actions and the words under every number are set in the thinnest weight at 13px. On a bright screen outdoors — which is when a security app gets opened — thin 13px grey is the first thing to disappear. The design draws all of these a full 200 weight units heavier.
- suggested fix: Swap `theme.fontFamily.regular` for `theme.fontFamily.medium` at every `fontSize.label` site listed above; use `theme.fontFamily.semibold` for the two form labels (TextField.tsx:34, SectionHeader.tsx:39) to match the prototype's 600.
