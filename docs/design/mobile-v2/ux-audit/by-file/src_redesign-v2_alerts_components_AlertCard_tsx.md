# UX findings for src/redesign-v2/alerts/components/AlertCard.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] The card's watchlist match is drawn on screen but left out of what a screen reader says

- area: alerts lens: hierarchy
- where: apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx:76-85 vs 151-162
- what the owner experiences: A sighted owner sees which person was matched at the gate. An owner using TalkBack hears the severity, the headline, the camera, the place, the time and the status, and never hears the name — the single most important thing on that card.
- suggested fix: Insert the matched-person string into the label array at AlertCard.tsx:79, e.g. `alert.isWatchlistMatch && alert.watchlistPersonName ? `Matched: ${alert.watchlistPersonName}` : null`, before the camera name so the spoken order matches the visual order. (The match score stays withheld, as it already is.)
