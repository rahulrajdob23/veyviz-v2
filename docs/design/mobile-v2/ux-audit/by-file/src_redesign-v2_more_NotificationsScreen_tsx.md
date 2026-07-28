# UX findings for src/redesign-v2/more/NotificationsScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 0, minor 1

## [minor] Rows sit at double the design's spacing: contentContainerStyle gap and ItemSeparatorComponent both fire

- area: more lens: scroll-layout
- where: apps/mobile/src/redesign-v2/more/NotificationsScreen.tsx:83,99 (identical at RecordingsScreen.tsx:35,37 and ReportsScreen.tsx:83,120)
- what the owner experiences: The notification list is spread out to twice the intended airiness, so roughly a third fewer notifications fit on a screenful and the list reads as looser and less scannable than the design.
- suggested fix: Delete the `ItemSeparatorComponent` prop from all three lists and keep `gap` alone. Notifications should be 8px, Recordings and Reports 10px, so set `gap: theme.spacing.xs` on Notifications and a 10px gap on the other two.
