# UX findings for src/redesign-v2/PlatesNavigator.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 1, major 1, minor 1

## [blocker] Plate search only searches the 50 rows already on screen and there is no way to load page 2, so a real plate answers "No plates match"

- area: plates-insights lens: scroll-layout
- where: apps/mobile/src/redesign-v2/PlatesNavigator.tsx:38 (and LnprListScreen.tsx:76-79, 213-224)
- what the owner experiences: The owner types a number plate they know was read at the gate. If that read is not among the newest 50, the screen says flatly that no plates match. It reads as "that vehicle was never here", which is false. And there is no scroll-to-load and no button, so the 51st visit is unreachable by any gesture.
- suggested fix: Move the list to a FlatList and page it the way NotificationsScreen.tsx:87-98 already does in this repo: hold a `page` in state, append on `onEndReached` (or a "Show older" ListFooterComponent), and pass `page` into `getLnprVisits` — the port already takes it. Until paging lands, the no-match copy must say what it actually searched ("No plates match in the visits loaded so far").

## [major] "View evidence" is a visible button that does nothing, sitting next to an identical button that works

- area: plates-insights lens: hierarchy
- where: apps/mobile/src/redesign-v2/PlatesNavigator.tsx:149
- what the owner experiences: On a vehicle visit the owner sees two identical-looking buttons. One opens the alert. The other swallows the tap silently — no screen, no message, no spinner. The owner taps it twice, decides the app is broken, and now distrusts the button below it too.
- suggested fix: Do not render the button when there is nowhere to send it: gate :269-271 on a real `onOpenEvidence` prop (`onOpenEvidence ? <SecondaryButton…/> : null`) and drop the `() => undefined` stub, or route it to the related alert's evidence viewer, which already exists in the Alerts stack.

## [minor] Pulling to refresh on Plates updates the rows but leaves the big count above them stale

- area: plates-insights lens: scroll-layout
- where: apps/mobile/src/redesign-v2/PlatesNavigator.tsx:99-101, 124
- what the owner experiences: The owner pulls down to see whether anything new has come through. New rows appear, but the headline number and the "plate reads · watchlist hits" caption sitting directly above them do not move — so the card and the list disagree on the same screen, and the number is the one the eye lands on first.
- suggested fix: Pass a combined handler: `onRetry={() => { state.reload(); summary.reload(); }}` (keep ResourceBoundary's own `onRetry` pointed at `state.reload` if you want Try again to re-ask only the failed request).
