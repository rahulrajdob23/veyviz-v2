# UX findings for src/redesign-v2/more/recordingProjection.ts

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 1, minor 0

## [major] A recording's start time is printed as a full machine locale timestamp with seconds, at the smallest size in the type scale

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/recordingProjection.ts:69
- what the owner experiences: The line that answers 'when was this?' reads '7/28/2026, 9:41:00 AM · 3:24' in the smallest type on the screen, and because it has no line limit it wraps to two lines on a narrow phone — so the timestamp ends up taller than the camera name above it. The design shows 'Today · 21:04'.
- suggested fix: Format day-relative in recordingProjection: 'Today · HH:MM' / 'Yesterday · HH:MM' / 'D MMM · HH:MM', never seconds. On RecordingCard.tsx:56 add `fontFamily: theme.fontFamily.regular`, `fontVariant: ['tabular-nums']` and `numberOfLines={1}`.
