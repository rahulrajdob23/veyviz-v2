# UX findings for src/redesign-v2/home/HomeNavigator.tsx

Every finding below survived an adversarial verifier told to refute it.
Counts: blocker 0, major 3, minor 0

## [major] The site switcher governs three tabs, is ignored outright by Home, and is applied invisibly on Recordings

- area: cross-screen lens: consistency / repeated-cause / coverage-gaps / voice
- where: apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:114,126 (plus more/RecordingsScreen.tsx:19-21 and design-system/components/TopBar.tsx:39)
- what the owner experiences: Pick one site on Live, then go to Home: Home quietly reports every site as if nothing was picked. Go to Recordings: the list is silently cut down to that one site, with nothing anywhere on the More tab saying so — so a site with footage looks like a site with none. The control the owner used says one thing and two tabs do something else.
- suggested fix: Decide the scope is app-wide and honour it: pass `scope.kind === 'site' ? scope.siteId : undefined` into HomeNavigator.tsx:114 and :126 (both ports already take the argument), and give Home the design's 'All businesses ⌄' control in HomeHeader's sub-line so the scope is visible there too. For the More tab, either add the shared header from the finding above so the scope is visible on Recordings, or drop the scope filter at RecordingsScreen.tsx:19-21 and show everything. Silent filtering under an invisible control is the one option to remove. Also delete `scopeLabel(scope, ...)` from LiveGridScreen.tsx:419 once the top bar keeps it.

## [major] The Attention Centre stops at 50 of 78 and says nothing — no footer, no banner, no way to reach the rest

- area: home lens: scroll-layout
- where: apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:126,170-178
- what the owner experiences: The screen is titled "Needs your attention". The owner scrolls to the bottom of it, sees the last card, and believes they have seen everything. Twenty-eight alerts are behind a wall with no door and no sign on it.
- suggested fix: Give the Attention Centre its own paged loader rather than reusing Home's single page: keep a `page` state in HomeNavigator, concatenate results, and render the same `ListFooterComponent` "Show older" button NotificationsScreen already uses. No server change — the page argument is already on `getAlerts`.

## [major] The urgent badge — the design's one triage number — disappears permanently for any tenant that has ever closed an alert, and the fix is a parameter the port already accepts

- area: home lens: hierarchy
- where: apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:127 (consumed at homeProjection.ts:242-250)
- what the owner experiences: The moment the owner closes their first alert, the red "77 urgent" count vanishes from Home and the "Urgent" tile on the business page becomes a dash — forever. The number they use to decide whether to get out of bed quietly stops existing, with nothing saying why.
- suggested fix: Ask the server for the aggregate that is actually wanted: `getAlertAggregate(services.session, undefined, { status: 'new,ack' })` — the port signature is `(session, siteId?, filters?)` (veyvizPorts.ts:315-319) and the same filter string is already used one line above at HomeNavigator.tsx:126. Then delete the `closedAlerts === 0` guard at homeProjection.ts:242-247.
