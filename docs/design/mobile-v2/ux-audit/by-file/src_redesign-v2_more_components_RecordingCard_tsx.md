# UX findings for src/redesign-v2/more/components/RecordingCard.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] A recording pilled "Not ready" is still fully tappable, and the failure blames the phone

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/RecordingCard.tsx:28 with more/recordingProjection.ts:53-55
- what the owner experiences: The owner taps a recording the app has just told them is not ready, waits, and is told their phone cannot play protected recordings — which is false. They will conclude the app is broken on their handset rather than that the clip is still being prepared.
- suggested fix: Pass `disabled={!recording.hasClip}` to the Pressable in RecordingCard, set `accessibilityState={{ disabled: !recording.hasClip }}`, and drop the row's opacity so the state is visible. Keep the 'Not ready' pill as the explanation.
