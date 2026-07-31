# UX findings for src/redesign-v2/design-system/components/SectionHeader.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Every section heading sits exactly as far from its own content as from the section above it

- area: design-diff lens: Design conformance + UX (scrolling feel, information hierarchy, legibility, correctness, separability)
- where: apps/mobile/src/redesign-v2/design-system/components/SectionHeader.tsx:17
- what the owner experiences: "Needs your attention", "Portfolio status" and "Sites in …" all float halfway between the block above and the block below, so nothing on Home visually belongs to anything. The eye cannot tell where one section ends and the next starts without reading the words. This is the grouping cue that makes a long scroll skimmable, and it is the same defect on every screen that uses SectionHeader.
- suggested fix: In SectionHeader.tsx:17 use `{ paddingTop: theme.spacing.md, paddingBottom: theme.spacing.xxs }` instead of `paddingVertical: theme.spacing.sm`, and drop the parent `gap` where a heading is the first child so the heading owns its own spacing (PortfolioHomeScreen.tsx:152, InsightsHomeScreen.tsx:638, SettingsScreen.tsx).
