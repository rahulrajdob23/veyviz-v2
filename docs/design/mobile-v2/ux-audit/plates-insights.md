# UX audit — plates-insights

Confirmed findings only. Each survived an adversarial verifier that was told to refute it.
Severity counts: blocker 1, major 15, minor 2

## [blocker] Plate search only searches the 50 rows already on screen and there is no way to load page 2, so a real plate answers "No plates match"

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/PlatesNavigator.tsx:38 (and LnprListScreen.tsx:76-79, 213-224)
- what the owner experiences: The owner types a number plate they know was read at the gate. If that read is not among the newest 50, the screen says flatly that no plates match. It reads as "that vehicle was never here", which is false. And there is no scroll-to-load and no button, so the 51st visit is unreachable by any gesture.
- fix: Move the list to a FlatList and page it the way NotificationsScreen.tsx:87-98 already does in this repo: hold a `page` in state, append on `onEndReached` (or a "Show older" ListFooterComponent), and pass `page` into `getLnprVisits` — the port already takes it. Until paging lands, the no-match copy must say what it actually searched ("No plates match in the visits loaded so far").

## [major] The Insights window control and the freshness line scroll away; the design pins them

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/InsightsHomeScreen.tsx:638, 649-650
- what the owner experiences: Insights is five cards plus two "Planned" panels — a long scroll. Once the owner has scrolled down to Occupancy and wants the same picture over 30 days instead of 7, they have to scroll all the way back to the top to find the switch, and they lose their place. They also cannot see how fresh the numbers are while they are reading them.
- fix: Lift `<WindowControl>` and `<FreshnessLine>` out of the ScrollView so they sit between AppShell's TopBar and the scroller (or give the ScrollView `stickyHeaderIndices={[0]}` with those two wrapped in a single header View).

## [major] The Insights overlay has no pull-to-refresh, so the only way to re-read the numbers is to close it and open it again

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/InsightsHomeScreen.tsx:638 (state wired at InsightsOverlay.tsx:79-90)
- what the owner experiences: The overlay prints "Updated 4 min ago" right at the top, which invites a pull-down. Pulling does nothing. The owner watching a busy morning has to dismiss the whole overlay and re-open it to get a newer figure.
- fix: Widen the `state` prop the way LnprListScreen.tsx:91 already does (`& { refreshing?: boolean }`), call `useRefreshControl(state.refreshing, onRetry)` and pass it to the ScrollView. `useAnalytics` already returns `refreshing`.

## [major] Search field sits in a scroller with no keyboard handling: the keyboard stays up over the results, and the first tap on a result is swallowed

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/LnprListScreen.tsx:123-126, 158-163
- what the owner experiences: The owner types a plate, the keyboard covers the bottom half of the matches, and dragging the list up does not put the keyboard away. When they tap the row they wanted, nothing opens — the tap only closed the keyboard — so they have to tap it a second time. It reads as the app ignoring them.
- fix: Add `keyboardDismissMode="on-drag"` and `keyboardShouldPersistTaps="handled"` to the scroller (carry both over when it becomes a FlatList).

## [major] The Plates screen stacks five heading-ish lines and the biggest one is not the screen's name

- lens: legibility
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:122-149
- what the owner experiences: The top of the Plates tab is five stacked lines of text in four different sizes, the largest of them a phrase ("Plate activity") the design never uses, and "All sites" appears twice within three lines. The owner cannot tell at a glance which line names the screen.
- fix: Drop the `Plate activity` Text at 127-136 and the duplicate `scopeLabel` line at 138-149 — TopBar already carries both the name and the scope. If a larger screen title is wanted, raise TopBar's title to `theme.fontSize.title`, which is what the design specifies.

## [major] Plate and visit times print as a full machine date-and-time with seconds, at 11px

- lens: legibility
- where: apps/mobile/src/redesign-v2/insights/lnprProjection.ts:82-86
- what the owner experiences: A plate row reads "Entry · 7/28/2026, 3:04:12 PM" squeezed into an 11px grey line, when every other screen in the app says "4 min ago". Seconds are noise, the date repeats on every row, and the one thing the owner scans for — how recent this is — takes the longest to read.
- fix: Reuse `formatIncidentAge` from home/attentionRanking.ts (or lift it to a shared helper) instead of `parsed.toLocaleString()` at line 85, keeping the `'Time unknown'` fallback.

## [major] The camera-availability ring is green whatever the number inside it says

- lens: legibility
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:478-501
- what the owner experiences: If half the cameras are down, the owner still sees a green ring around "50%". The colour — the fastest thing the eye picks up, and the only signal that survives bright sunlight and colour-blindness at that size — is saying "all good" while the digits inside say the opposite. In a security app that is the wrong direction to be wrong in.
- fix: Drive `borderColor` from the figure: `theme.color.healthy` at 100%, `theme.color.warning` when any camera is offline or paused, `theme.color.danger` below a threshold — or set it to `theme.color.border` and let the existing "N offline" line at 518-521 carry the meaning alone.

## [major] "still open" counts acknowledged alerts as open — reads 78 where the truth is 77

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:258
- what the owner experiences: The one number on the whole Insights screen that says "how many still need me" is inflated by every alert the owner already acknowledged. On this account (new 77, ack 1) the card claims 78 still open when 77 is true — and it will drift further the more the owner acknowledges, so the figure gets less trustworthy exactly as they work through the list.
- fix: Add `'ack'` to RESOLVED_STATUSES (and drop `'acknowledged'`, which no endpoint sends). Better: derive the set from the shared alert status enum rather than a hand-written string list, so a vocabulary change cannot silently reopen this.

## [major] The same occupancy number is printed twice on one scroll under two different names

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/analyticsProjection.ts:446
- what the owner experiences: Scrolling Insights the owner meets "142 / current occupancy" near the top and "142 / people here now" a card later. Two identical numbers under two different words reads as two different measurements that happen to agree — or as a bug. Meanwhile `avgDwellMinutes` and `activeZones`, which genuinely belong in the Occupancy card, are stranded in Overview.
- fix: Exclude the three occupancy keys from the Overview card (filter OVERVIEW_METRIC_LABELS' fallback to the overview-only keys) and add `avgDwellMinutes` / `activeZones` to `projectOccupancy` so all occupancy facts live in the Occupancy card and nowhere else.

## [major] The card titled "What changed" never shows a change

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:58
- what the owner experiences: The first and largest card promises the answer to "what changed?" and delivers four current totals. The owner reads a heading that makes a claim the numbers underneath cannot support, so either they misread the totals as deltas or they lose trust in the heading.
- fix: Retitle to what the card actually contains — "Right now" or "This period" — until a previous-window figure exists. Do not invent the delta.

## [major] The Insights overlay is a read-only dead end — the design's four ways out are all missing

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:608
- what the owner experiences: The owner opens Insights, sees that alerts spiked or that a site is down cameras, and the only thing they can do is close it and start navigating from scratch. Insights answers "is anything wrong?" and then refuses to take them to the thing that is wrong.
- fix: Add `onReviewAlerts` / `onViewPlates` props, wire them in InsightsOverlay.tsx to the tab navigator (close the modal, then navigate), and render a SecondaryButton at the foot of the Alert analytics and Number plates cards. No server change needed — both destinations already exist as tabs.

## [major] The camera-availability ring is fully green whatever the percentage says

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:481
- what the owner experiences: On a security app, the biggest coloured shape on the camera card is a solid green ring — and it stays solid green at 20% availability. At a glance the card says "all fine" while the small text inside it says one camera in five is up. The decoration out-shouts the fact, and it out-shouts it in the wrong direction.
- fix: Colour the ring from the value: healthy above ~90%, warning below, danger below ~60%; or draw the proportional arc the design specifies. A one-line `borderColor:` ternary on `cameras.percentage` removes the contradiction immediately.

## [major] The "Planned" panels name an internal service and speak engineering, and they render even when everything else failed

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:75
- what the owner experiences: "Mobile Experience" is the name of one of our own backend services and "a dedicated Watchlist mobile contract" is a ticket description. The owner reads an apology written for a developer. Worse, when analytics fails or the account has no site, the screen shows an error at the top and then two confident cards about features that do not exist — the failure is the smallest thing on screen.
- fix: Rewrite both bodies in owner language with no service name and no "contract"/"aggregates"/"roll-ups" (e.g. "Comparing sites side by side is coming. Today each site is reported on its own."). Move the whole Planned block inside the success branch so it does not sit under an error. Note the design prototype carries the same developer copy (markup 670, 674) — this is a design bug the build inherited, not an invention.

## [major] Plates opens with two stacked titles and a caption-plus-empty-box that is meant to be a search field

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:122
- what the owner experiences: Before a single plate is visible the owner scrolls past a title, a second title, a scope line, a stat card, a stray grey sentence and an empty box. The box does not look like search — there is no magnifier and no text in it — so the most useful control on the tab reads as a blank field for something unnamed. The Insights button beside it is vertically centred against the label+box stack, so it sits level with the caption rather than the box.
- fix: Delete the `Plate activity` Text at :127-136 (AppShell already prints the screen name) and give TextField a `placeholder`-only mode, or use a dedicated SearchField with a leading magnifier: `<TextField label="" placeholder="Search a plate number" ... />` plus `alignItems: 'flex-end'` on the row at :158.

## [major] Every plate row ends in a full locale date-time instead of the compact age the rest of the app uses

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/insights/lnprProjection.ts:85
- what the owner experiences: Every row's last line reads "Entry · 28/07/2026, 15:04:12". All five rows end in the same twenty-character string differing in two digits, so the owner cannot see which read is recent without reading each one — and the line wraps on a narrow phone. The Alerts tab shows `12m` for the same kind of fact, so the two tabs disagree about how time is written.
- fix: Import `formatAlertAge` from alerts/alertProjection.ts for the list row and the history rows, and keep `formatLnprOccurredAt` for the detail screen's header and the screen-reader label — exactly the split alertProjection.ts:150-153 already describes.

## [major] "View evidence" is a visible button that does nothing, sitting next to an identical button that works

- lens: hierarchy
- where: apps/mobile/src/redesign-v2/PlatesNavigator.tsx:149
- what the owner experiences: On a vehicle visit the owner sees two identical-looking buttons. One opens the alert. The other swallows the tap silently — no screen, no message, no spinner. The owner taps it twice, decides the app is broken, and now distrusts the button below it too.
- fix: Do not render the button when there is nowhere to send it: gate :269-271 on a real `onOpenEvidence` prop (`onOpenEvidence ? <SecondaryButton…/> : null`) and drop the `() => undefined` stub, or route it to the related alert's evidence viewer, which already exists in the Alerts stack.

## [minor] Pulling to refresh on Plates updates the rows but leaves the big count above them stale

- lens: scroll-layout
- where: apps/mobile/src/redesign-v2/PlatesNavigator.tsx:99-101, 124
- what the owner experiences: The owner pulls down to see whether anything new has come through. New rows appear, but the headline number and the "plate reads · watchlist hits" caption sitting directly above them do not move — so the card and the list disagree on the same screen, and the number is the one the eye lands on first.
- fix: Pass a combined handler: `onRetry={() => { state.reload(); summary.reload(); }}` (keep ResourceBoundary's own `onRetry` pointed at `state.reload` if you want Try again to re-ask only the failed request).

## [minor] The Insights overlay draws its headings in Inter and every caption, label and note in the phone's default font

- lens: legibility
- where: apps/mobile/src/redesign-v2/insights/InsightsHomeScreen.tsx:416-417 (plus 120, 149, 196, 233, 300, 376, 519, 549, 555, 640)
- what the owner experiences: On the Insights panel the big figures are in one typeface and the words explaining them are in another. `8` is Inter, `total` under it is Roboto; `94%` is Inter, `12 offline` beside it is Roboto. It reads as two apps glued together, and the Roboto lines are the ones carrying the meaning.
- fix: Add `fontFamily: theme.fontFamily.medium` to `caption` (416) and `theme.fontFamily.regular` to `note` (417), and add the matching family to the ten inline styles listed. Nothing else changes.
