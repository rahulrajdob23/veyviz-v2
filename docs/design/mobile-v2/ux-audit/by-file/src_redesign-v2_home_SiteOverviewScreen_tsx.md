# UX findings for src/redesign-v2/home/SiteOverviewScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] The same camera's health is written by three separate lookup tables that disagree

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/home/SiteOverviewScreen.tsx:25-33 (plus home/attentionRanking.ts:170 and :183-185, live/cameraDetailProjection.ts:126-137, live/previewPolicy.ts:47-69)
- what the owner experiences: One camera has four names for the same condition depending on which screen you are standing on. A healthy camera is 'Online' on the site page, 'Live · healthy' on its own page and 'Live' on the wall. A camera the app cannot read is 'Status unknown' on the site page and a bare dash on its own page — the dash reads as broken. It sounds like four products describing one camera.
- suggested fix: Move the health vocabulary into one exported table beside the health type (live/records.ts, which already owns `readCameraHealth`) with one label and one tone per state — online 'Online', offline 'Camera unavailable', degraded 'Camera not working properly', unknown 'Status not reported'. Delete HEALTH_PRESENTATION in SiteOverviewScreen.tsx:25-33 and cameraHealthLabel in cameraDetailProjection.ts:124-129 and import it. Leave previewPolicy.ts alone — its strings describe this phone's own video connection, which is a different subject, but it must never reuse the camera-health words except at :67.
