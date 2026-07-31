# UX findings for src/native/media/NativeRecordingVideoSurface.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] Nobody audited the recording player: it is a v1 screen inside the v2 app and it names an internal service on screen

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/native/media/NativeRecordingVideoSurface.tsx:58-61 (mounted by redesign-v2/more/RecordingPlayerScreen.tsx:90-91)
- what the owner experiences: Tapping a recording drops the owner into a screen from a different product: different colours, different typeface, an all-caps green label, two ways back stacked on each other, and a sentence at the bottom that names an internal piece of Veyviz plumbing. It also never says which camera or which moment they are watching.
- suggested fix: Delete the footer sentence at lines 58-61 outright — 'media proxy' is an internal service name and the house rule forbids it; nothing about the transport belongs on the owner's screen. Replace the hard-coded hexes with theme tokens and set fontFamily on the four text styles. Replace 'SECURE RECORDING / Protected playback' with the recording's own camera name and time (RecordingPlayerScreen already has the recordingId and RecordingCard already projects both). Drop the local Close button and let the shared back-header from finding 4 carry the exit.
