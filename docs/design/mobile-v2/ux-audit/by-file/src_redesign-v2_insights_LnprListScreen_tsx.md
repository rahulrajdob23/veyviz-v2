# UX findings for src/redesign-v2/insights/LnprListScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 1

## [major] Number plates render in full on both screens that show them, while the app withholds far less sensitive things

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:334 (and insights/VehicleVisitDetailScreen.tsx:125)
- what the owner experiences: Anyone glancing at the phone reads complete, identifiable vehicle registrations off the list without a tap. On the same screen the app refuses to show a watchlist confidence figure — so its privacy posture is stricter about a number nobody can act on than about the one piece of personal data on the page.
- suggested fix: Mask by default in the projection and reveal on demand: in lnprProjection.ts return both the masked form ('KA05 •• ••31') and the full text, render the masked form at LnprListScreen.tsx:334, and put a `reveal`/`conceal` press target on the detail screen only (VehicleVisitDetailScreen.tsx:125) using the icons already at icons.ts:75,78. Because the design draws them in full, get this confirmed as a product decision before building — but do not ship a search result list of full registrations by default.

## [major] The Plates screen stacks five heading-ish lines and the biggest one is not the screen's name

- area: plates-insights lens: legibility
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:122-149
- what the owner experiences: The top of the Plates tab is five stacked lines of text in four different sizes, the largest of them a phrase ("Plate activity") the design never uses, and "All sites" appears twice within three lines. The owner cannot tell at a glance which line names the screen.
- suggested fix: Drop the `Plate activity` Text at 127-136 and the duplicate `scopeLabel` line at 138-149 — TopBar already carries both the name and the scope. If a larger screen title is wanted, raise TopBar's title to `theme.fontSize.title`, which is what the design specifies.

## [major] Plates opens with two stacked titles and a caption-plus-empty-box that is meant to be a search field

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:122
- what the owner experiences: Before a single plate is visible the owner scrolls past a title, a second title, a scope line, a stat card, a stray grey sentence and an empty box. The box does not look like search — there is no magnifier and no text in it — so the most useful control on the tab reads as a blank field for something unnamed. The Insights button beside it is vertically centred against the label+box stack, so it sits level with the caption rather than the box.
- suggested fix: Delete the `Plate activity` Text at :127-136 (AppShell already prints the screen name) and give TextField a `placeholder`-only mode, or use a dedicated SearchField with a leading magnifier: `<TextField label="" placeholder="Search a plate number" ... />` plus `alignItems: 'flex-end'` on the row at :158.

## [minor] Plates shows two different titles stacked on top of each other

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:122,126-136
- what the owner experiences: The screen appears to be called two things at once, and the second name is set bigger than the first. On no other tab does this happen.
- suggested fix: Delete the "Plate activity" `<Text>` at 126-136 and let the AppShell title stand, keeping `scopeLabel` as the subtitle beneath it — which is exactly the shape Live and Alerts already use.
