# UX findings for src/redesign-v2/home/attentionRanking.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] "Where did this happen" is assembled in four different orders across four screens

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/home/attentionRanking.ts:120-122 (plus more/notificationProjection.ts:44-52, alerts/components/AlertCard.tsx:163-176, design-system/components/HumanLocationLabel.tsx:17)
- what the owner experiences: The one line that answers 'where do I walk to' is reversed between Home and Notifications for the same alert, and split across two identical grey lines on the Alerts card. The design writes it as one line, 'Apex Warehouse · Loading Dock' — site then zone, no camera name. Scanning a list, the owner cannot lock onto a fixed position for the place, so every row has to be read rather than glanced at.
- suggested fix: One exported builder next to HumanLocationLabel: site · zone · camera, always in that order, dropping any level with no human name, never substituting an id. Point attentionRanking.ts:120-122, notificationProjection.ts:44-52 and AlertCard.tsx at it, and delete the three duplicate `resolveLocation` copies in home/, insights/ and live/records.ts in favour of the one in alerts/records.ts. On AlertCard, render the result as ONE line at fontSize.label so the card has one 'where', not two.
