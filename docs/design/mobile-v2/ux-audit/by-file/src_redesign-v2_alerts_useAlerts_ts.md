# UX findings for src/redesign-v2/alerts/useAlerts.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] "Showing 50 · more not loaded" — the server sent the denominator and the app threw it away

- area: alerts lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/useAlerts.ts:79,92 and design-system/components/ResourceBoundary.tsx:123
- what the owner experiences: The banner above the queue says "Showing 50 · more not loaded" when the server has already told the phone there are 78. The owner cannot tell whether "more" is three alerts or three hundred, so they cannot judge whether pressing "Show older" is worth it.
- suggested fix: Add `total?: number | null` to the truncation shape in resourceState.ts:19 and 31, pass `total` through at useAlerts.ts:92, and in ResourceBoundary.tsx:113-125 render `Showing 50 of 78` when the total is known, falling back to the current wording when it is not.
