# UX findings for src/redesign-v2/live/cameraDetailProjection.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Camera detail says 'Status —' for every camera in this tenant while Live says the same camera is online

- area: live lens: hierarchy
- where: apps/mobile/src/redesign-v2/live/cameraDetailProjection.ts:129 and records.ts:45-49; rendered at CameraDetailScreen.tsx:200
- what the owner experiences: Open a camera from the Live tree, where it just said online, and its Status card is a single dash in a grey pill. Two screens describe the same camera in flatly contradictory ways, and the more detailed one says nothing.
- suggested fix: When health is null, render an honest sentence in the Status card — 'Status not reported' — rather than a bare em dash; and prefer the health already resolved from the live row (which is passed in as `liveCamera`) when the detail endpoint has none.
