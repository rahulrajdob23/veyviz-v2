# UX findings for src/redesign-v2/alerts/EvidenceViewerScreen.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 0

## [major] The evidence viewer has no scroll container, so rotating the phone cuts off the media and its buttons

- area: alerts lens: scroll-layout
- where: apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:128, 164, 280
- what the owner experiences: Turning the phone sideways to get a better look at the evidence — the natural thing to do — clips the picture and hides the buttons that switch between the still and the video, with no scroll to get them back.
- suggested fix: Either lock this route to portrait, or wrap the body in a ScrollView, or size the media frame from the available height (`flex: 1` on the body with the frame constrained by `maxHeight`) instead of from width alone.

## [major] The location line over evidence media fails contrast against a bright still

- area: alerts lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:308-332 (via design-system/components/HumanLocationLabel.tsx:22)
- what the owner experiences: On a daylight camera — a loading bay, a forecourt, a gate — the site and zone printed over the evidence photo grey out and become unreadable in exactly the sunlight where a security app gets used. The token contrast checker cannot catch it because it only compares flat colour pairs, never text over a photo.
- suggested fix: Inside the media scrim use `theme.color.text` for the location line too (the scrim already guarantees a dark backdrop), or raise the scrim under the caption strip to a solid `rgba(0,0,0,0.8)` band.

## [major] Nothing caps text scaling; the evidence caption swallows the evidence

- area: alerts lens: legibility
- where: apps/mobile/src/redesign-v2/alerts/EvidenceViewerScreen.tsx:278-286 and :308-332, :420-455
- what the owner experiences: An owner who has enlarged their phone's text — the owner most likely to have set it, and the one who most needs to see the picture — gets an evidence photo more than half covered by its own caption, and the "no evidence" message cut off mid-sentence.
- suggested fix: Set `maxFontSizeMultiplier={1.4}` on the two caption Texts (:320, and inside HumanLocationLabel) and on MediaPlaceholder's label at :443, and let the frame grow with `minHeight` instead of a hard `aspectRatio` when the caption exceeds a third of it.
