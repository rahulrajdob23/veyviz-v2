# UX findings for src/redesign-v2/more/components/NotificationRow.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 0

## [major] The notification time slot prints 'Last seen 22 minutes ago' where the design prints '22m', and eats enough of the row to truncate the alert title

- area: more lens: legibility
- where: E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:80
- what the owner experiences: A notification reading 'Critical · Person detected after hours' is cut to 'Critical · Person detec…' so that a phrase saying 'twenty-two minutes' the long way can sit beside it. The words that matter are the ones being thrown away, and 'Last seen' is the wrong verb — a notification happened, it was not last seen.
- suggested fix: Do not reuse FreshnessLabel here. Render the design's short relative form ('4m', '22m', '2h') in a Text with `fontFamily: theme.fontFamily.semibold`, `fontSize: theme.fontSize.caption`, `fontVariant: ['tabular-nums']` and `numberOfLines={1}`, and show nothing rather than 'Last seen — unknown' when occurredAt is null.

## [major] In the light theme the unread notification row is the one that disappears; the read row is the one that looks like a card

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:47
- what the owner experiences: On a phone in light mode, the notifications that still need reading melt into the page background while the ones already dealt with stand out. The owner scans the wrong rows.
- suggested fix: Restore the design's `borderWidth: 1, borderColor: theme.color.border` on every row so each row is delimited regardless of fill, and give the unread state a signal that survives the light palette — e.g. keep `surface` for both and add a 3px `dotColor` left bar (the pattern Home's attention cards already use), or use `primarySoft` for unread.

## [major] Every notification row prints "Last seen 22 minutes ago" where the design prints "22m", and the title pays for it

- area: more lens: hierarchy
- where: apps/mobile/src/redesign-v2/more/components/NotificationRow.tsx:80 → apps/mobile/src/redesign-v2/state/freshness.ts:19-21
- what the owner experiences: On a 360dp phone the timestamp eats roughly a third of the row, so the thing that says what happened gets cut off mid-sentence. And 'Last seen' is camera-health wording — a notification did not go quiet, it occurred.
- suggested fix: Do not reuse FreshnessLabel here. Render a short relative stamp ("22m", "3h", "2d") with `fontVariant: ['tabular-nums']` and a fixed minWidth so the column aligns down the list. Keep 'Last seen …' for camera liveness, where it is true. When occurredAt is null, say "Time unknown", not "Last seen — unknown".
