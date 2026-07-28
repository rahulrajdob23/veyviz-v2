# UX findings for src/redesign-v2/home/records.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Home's cameras tile reads "—" while the Live tab reports all five cameras online, because Home reads a field the server fills with "unknown"

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/records.ts:60-64 with HomeNavigator.tsx:114
- what the owner experiences: The biggest tile on Home reads "—" over "of 5", and every site card reads "— of 5 cameras online", on a business whose five cameras are all up and whose Live tab says so on the next tab across. The one screen that exists to answer "is everything running?" refuses to answer it.
- suggested fix: Read the endpoint that knows. `liveProjection.ts:144-146` already normalises this exact field — "readCameraHealth reads `status`; the wire calls it `sourceStatus`" — so either add `services.api` live-camera rows to HomeNavigator's `Promise.all` and merge health by camera id, or extend records.ts:61 to `readString(row, 'status', 'sourceStatus')`. No server change; the field is already on the wire.
