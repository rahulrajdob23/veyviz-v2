# UX findings for src/redesign-v2/home/components/AttentionCard.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Attention cards have no shadow, and card border vs card fill is 1.23:1 — the card edges are effectively invisible

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/components/AttentionCard.tsx:58-71
- what the owner experiences: A stack of three or fifty incident cards blurs into a single white slab. The only thing separating one incident from the next is the 4px coloured bar on the left, and when three high-severity alerts land in a row those bars are the same colour too — so the owner cannot see where one incident ends and the next begins without reading.
- suggested fix: Add the design's elevation to the card style: `shadowColor: '#141E32', shadowOpacity: 0.05, shadowRadius: 22, shadowOffset: { width: 0, height: 8 }, elevation: 2`. Same treatment belongs on SiteCard.tsx:37-46.
