# UX findings for src/redesign-v2/home/PortfolioHomeScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 4, minor 0

## [major] Home has no scope control at all, and silently ignores the one the rest of the app uses

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:105-113 and home/HomeNavigator.tsx
- what the owner experiences: Pick "Reception" on Live, go back to Home, and Home reports 78 alerts and 5 cameras across everything — with nothing on screen saying it is showing more than the site you just chose, and no way to narrow it. The design puts the site picker on Home as the second thing on the page precisely because Home is where you decide where to look.
- suggested fix: Add the design's "Viewing site" card between HomeHeader and the greeting (PortfolioHomeScreen.tsx:110), driven by the existing ScopeContext, and pass `scope.kind === 'site' ? scope.siteId : undefined` into HomeNavigator's site/camera/alert loaders.

## [major] Home stops after three sections; the design draws five, and the build ends on a bare button the design never has

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:280-292
- what the owner experiences: Home never shows a single picture. The design's Home lets the owner glance at their few most-watched cameras without leaving the page, and skim what has happened lately as one tight list. Instead the page ends with a lone outlined "Reports" button floating under the site cards, which appears nowhere in the design.
- suggested fix: Add a horizontal `FlatList` of `CameraPreviewCard`s (the component already exists) fed from the site cameras already in `HomeModel`, with a "See all" action on its SectionHeader pointing at the Live tab; add a "Recent activity" section as one bordered `View` of divider-separated rows built from `model.attention` (dot, title, place, time). Move the Reports entry into the More hub only, or into a row of that recent-activity card.

## [major] No font-scale cap exists anywhere in the app, and the three-across metric row is the first thing that breaks

- area: home lens: legibility
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:241-280
- what the owner experiences: An owner who has turned Android's font size up — which older eyes and a bright forecourt both push people to do — sees the third tile's label "Sites needing attention" run past the edge of its own box and get cut, and a three-digit alert count clipped by its own tile. The numbers you rely on stop being readable at exactly the setting someone chose in order to read them.
- suggested fix: Add `maxFontSizeMultiplier={1.4}` to the value Text (MetricCard.tsx:31) and `maxFontSizeMultiplier={1.6}` plus `numberOfLines={2}` to the label (MetricCard.tsx:43). If the label still cannot fit, shorten it — "Sites needing attention" is the longest of the three at PortfolioHomeScreen.tsx:278.

## [major] Every section header sits exactly equidistant between the section above it and its own content, so Home reads as one undifferentiated column

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/PortfolioHomeScreen.tsx:152 (with design-system/components/SectionHeader.tsx:16)
- what the owner experiences: Nothing tells the eye that "Portfolio status" belongs to the three tiles under it rather than to the alert cards above it. The owner has to read every heading instead of seeing the screen's blocks; scrolling feels like one grey wall rather than four answers.
- suggested fix: Bind the header to its own content and separate the groups: wrap each section in its own `<View style={{ gap: theme.spacing.xxs }}>` (4px header-to-content) and raise the outer gap to `theme.spacing.lg` (24px). Equivalently, change SectionHeader's `paddingVertical: theme.spacing.sm` to `paddingTop: theme.spacing.sm, paddingBottom: 0`.
