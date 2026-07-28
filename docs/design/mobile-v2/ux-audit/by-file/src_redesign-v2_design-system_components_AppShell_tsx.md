# UX findings for src/redesign-v2/design-system/components/AppShell.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] The top bar is pinned on every screen where the design scrolls it away, costing roughly 90px of list permanently

- area: design-system lens: scroll-layout
- where: apps/mobile/src/redesign-v2/design-system/components/AppShell.tsx:24-25
- what the owner experiences: Less of the list is visible at any moment, so the owner scrolls more to see the same number of alerts or cameras. The design gives that space back the moment they start scrolling; the build never does.
- suggested fix: Move the account/scope row into the scrolling content (as the design does) and keep only a compact title strip pinned, or drop AppShell's outer bar on the five root tabs and let each tab render its own header inside its scroll container.
