# Critics' report — 2026-07-29

Two read-only critics were pointed at the whole session at once, rather than at one
commit or one file at a time: a **cross-commit critic** (does the finished app hold
together, given everything that landed?) and an **audit-closure critic** (are the
fourteen blockers actually closed, or just claimed?).

Everything below was checked against the tree as it stands right now: HEAD `a2dcecb6`,
plus 23 uncommitted files in `apps/mobile` and 2 held server files in
`services/mobile-experience`. Every file and line number in this document was opened
and confirmed while writing it.

---

## 1. Is "all blockers closed" claim true?

**No. Of the fourteen blockers, seven are genuinely closed, three are half-done in a way
that reads as finished, and four are not started at all — and all fourteen are counted
inside one number in the handoff.**

The sentence at `context/CURRENT_TASK.md:27` reads "All 14 app-side blockers are
implemented and committed". That sentence is the problem. Taken at face value it says
the app is ready for the next stage; taken apart, four of the fourteen were never
touched by any commit in the session range, and three more stopped halfway.

### Genuinely closed (7)

These were checked, not taken on trust. Several were closed better than the audit asked
for — the fix went to the one place all callers route through instead of to every caller.

- **Cross-tab taps now work.** A real parent stack named `Tabs` was added, so all eight
  places that navigate between tabs resolve without any of them being edited.
  `apps/mobile/src/redesign-v2/navigation/RootNavigator.tsx`
- **The login renews itself.** Also correctly separates "your phone lost signal" from
  "the server said no", so a flat network no longer demands a password.
  `apps/mobile/src/redesign-v2/auth/useAuthController.ts`
- **One tap no longer signs the owner out** from the account icon. Two-step confirmation,
  in the account sheet and the workspace switcher. (One residual — see below.)
  `apps/mobile/src/redesign-v2/RedesignV2App.tsx:422`
- **"Sign in again" now has a button on it**, on all nine screens, via one fallback in
  the shared boundary rather than nine edits.
  `apps/mobile/src/redesign-v2/design-system/components/ResourceBoundary.tsx:64`
- **Home no longer prints page one of 78 alerts as a site's total.** It states the count
  only when the rollup and the loaded pages agree, and withholds it otherwise.
  `apps/mobile/src/redesign-v2/home/HomeNavigator.tsx:267`
- **A production build now ships the new interface**, in all three build profiles.
  `apps/mobile/eas.json:17,36,55`
- **The alerts list scrolls properly** and its site picker now actually filters the list.
  `apps/mobile/src/redesign-v2/alerts/AlertsListScreen.tsx:161`,
  `apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx`

### Not closed, but counted as closed (7)

**a) The app still tells the owner a report was delivered when nobody told it that.**
The severity ladder the audit quoted is still there, word for word: a report published at
"warning" is shown to the owner as "will retry automatically", and anything with no
severity at all is shown as **"Report accepted by mail provider"** with a green tick.
That outcome is invented from a display hint. The server half of this is legitimately
held by the owner — but the audit asked for a neutral fallback in the app that needed no
server at all, and it was never written. This breaks the standing rule that a withheld
answer beats a guessed one.

> `apps/mobile/src/services/mobileReportDeliveryPresentation.ts:7-13` (unchanged since
> `1e595f1e`, long before this session) · rendered live in v2 at
> `apps/mobile/src/redesign-v2/more/notificationProjection.ts:73,109` and
> `apps/mobile/src/redesign-v2/more/components/ReportRow.tsx:23`

**b) Push registration landed; tapping a notification still goes nowhere — and in every
build this repo can currently produce, registration does nothing.** The register/unregister
half is wired. The half that owns _tapping the notification and landing on the camera_ does
not exist anywhere in the new interface. And registration is gated behind two environment
variables that appear in none of the three build profiles, so it returns immediately
without doing anything — the same silent-downgrade-by-missing-variable defect that
blocker 2 was about, reintroduced one layer down.

> `apps/mobile/src/redesign-v2/push/registerDeviceForPush.ts:37` ·
> `EXPO_PUBLIC_MOBILE_PUSH_ENABLED` and `EXPO_PUBLIC_EAS_PROJECT_ID` absent from all of
> `apps/mobile/eas.json` · no `NativePushCoordinator` / notification-tap listener anywhere
> under `apps/mobile/src/redesign-v2` (grep returns nothing)

**c) The three More lists still cannot be scrolled.** The mechanism to fix this was built
and then used by exactly one screen. Notifications, Recordings and Reports each still hand
the boundary a list with no height, so the list believes it already fits everything, and
"Show older" sits below the bottom edge where no gesture reaches it. The comment inside the
shared component names the three screens as its intended callers, which is precisely how
this survived review: the file that was edited is correct, the three files that needed the
one-line follow-up were never opened.

> `apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:26`,
> `more/NotificationsScreen.tsx`, `more/ReportsScreen.tsx` — none passes `style={{ flex: 1 }}`.
> The only caller that does is `home/AttentionCentreScreen.tsx:157`.

**d) Plate search still answers "No plates match that search" after looking at fifty rows.**
Neither half of this was done. The plate list asks for page one, hard-coded, and there is no
paging, no "Show older", and no virtualisation anywhere in the Plates area. The interim
wording the audit specifically mandated — say what was actually searched — was not applied
either. An owner typing a plate they watched go through the gate is told flatly that it does
not match.

> `apps/mobile/src/redesign-v2/insights/PlatesNavigator.tsx:38` (`getLnprVisits(..., 1)`) ·
> `apps/mobile/src/redesign-v2/insights/LnprListScreen.tsx:265,281`

**e) The third sign-out button still signs you out on one tap** — and that one tap also
un-enrols the owner's fingerprint, with nothing warning them and nothing undoing it. Two of
three sign-out paths got the confirmation; the commit message reads as though all three did.
This one is a deliberately-labelled red button rather than an ambient icon, so it is a
notch below the original blocker, but the audit named this exact line.

> `apps/mobile/src/redesign-v2/more/MoreHubScreen.tsx:178` (`onPress={services.onSignOut}`,
> no confirmation state in the file) · `auth/useAuthController.ts:646` calls
> `runtime.biometric.disable()`

**f) The Expo/Apple blockers (2 of the 14) are fully open and correctly blocked on the
operator.** No Expo project id, no owner key, no iOS folder at all. These are waiting on
credentials the owner has to supply — the NO_GO list already says so — but they are not
"implemented and committed", and folding them into a single number is what makes that
sentence unsafe to rely on.

> `apps/mobile/app.json` (no `owner`, no `extra.eas.projectId`) · `apps/mobile/ios/` does
> not exist

**g) The three server blockers (3 of the 14) are open by the owner's own decision** — and
their consequences are still visible in the app today. Every attention card on Home reads
"Time unknown"; the business's real name never arrives, so the sign-in screen and the header
have nothing human to print. Holding them was the right call. Counting them as closed hides
that three of the most visible complaints cannot be fixed from the app at all.

> `docs/design/mobile-v2/HELD-SERVER-WORK.md`

**Recommended wording for the handoff:** _"Seven of fourteen blockers closed and verified.
Three landed half-done — report status, push tap-through, and the three More lists — and
read as finished in their commit messages. Four are open by decision or for want of an
operator credential."_

---

## 2. What commit-by-commit review could never have caught

Every finding here is a composition problem. Each individual commit is correct — several
are unusually well-reasoned, with comments that argue their own case convincingly. The harm
only exists where two of them meet, and no single diff ever puts those two files side by
side. Ranked by how badly a real owner is hurt.

### 1. Every silent login renewal throws the owner out of whatever they were doing, back to Home

Roughly once per token lifetime, with no warning and no action of their own to blame, the
owner watching an alert, halfway down the Live wall, or three pages into the plate list gets
a loading skeleton and then finds themselves back on Home with everything reset. For a moment
afterwards the app is answering for the whole business rather than the site they had picked,
because the remembered site is re-read from storage a beat later.

> The renewal timer fires one minute before expiry and publishes a genuinely new session
> object. `RedesignV2App.tsx:359` lists `session` in the bootstrap effect's dependencies, and
> the effect's first statement is `setLoaded({ status: 'loading' })` (`:303-305`), which
> returns a _different element type_ in the same position (`:361-367`) as the navigator tree
> (`:428-446`). React therefore unmounts the whole navigator rather than re-rendering it.
> `auth/useAuthController.ts:471-479,220`
>
> **Why per-commit review missed it:** the renewal timer is one commit (`631b911c`) and is
> correct alone. The dependency and the loading early-return predate it and are correct alone
> — re-fetching the account when the session changes is exactly right. The defect is the
> composition, across two files no diff put together.
>
> **Fix:** keep the previous payload while re-bootstrapping; only the very first load should
> blank the tree — `setLoaded((c) => c.status === 'ready' ? c : { status: 'loading' })`.

### 2. Coming back from an alert throws away every page of the queue the owner had loaded

This tenant has 78 open alerts against a 50-row page. The owner presses "Show older", scrolls
to alert 60, taps it, acknowledges it, presses back — and the queue is 50 rows again, scrolled
to the top, with the alert they just acted on no longer loaded. They cannot confirm their own
action without pressing "Show older" again, and it happens on **every single alert they open**.

> The focus effect calls `reload` on every re-focus; `reload` is explicitly "back to the top"
> (`useAlerts.ts:118-121`), and the loader clears the accumulated page cache whenever asked for
> page 1 (`useAlerts.ts:72-79`).
> `alerts/AlertsNavigator.tsx:73-82`
>
> **Why per-commit review missed it:** both halves landed in one commit (`f2d038a7`) but in two
> files, and the per-file pass gives one agent one file. The focus effect's own comment reasons
> carefully about keeping the _callback identity_ stable "so a fresh identity would send 'Show
> older' straight back to page one" — while the action that stable callback invokes is precisely
> the thing that sends it back to page one.
>
> **Fix:** a `refreshInPlace` that re-asks for the pages already held; point the focus effect at
> that and leave `reload` for pull-to-refresh.

### 3. Recordings still stop at 50, say so, and give the owner nothing to press

An owner looking for footage older than the fifty most recent clips reads a sentence telling
them there is more, and has nothing to tap. The recording they want is unreachable by any
gesture. This is exactly the dead-end pattern that commit `9b074caf` ("put a button on every
dead end") set out to remove — the hook was fixed and the screen was not.

> `useRecordings.ts:53-91` gained a full pager this session, including a retry that
> deliberately re-asks the failed page. `RecordingsScreen.tsx:26-31` consumes none of it:
> `onRetry={state.reload}` and no `hasMore` / `onLoadMore` / `loadingMore` at all. Both sibling
> screens do it correctly (`NotificationsScreen.tsx:77,87-95`, `ReportsScreen.tsx:49,108-116`).
>
> **Why per-commit review missed it:** `RecordingsScreen.tsx` appears in **no commit in the
> range**, so no per-commit reviewer ever opened it — and it has no file in
> `docs/design/mobile-v2/ux-audit/by-file/`, so the 305-finding UX audit never covered it either.
> Confirmed: it is absent from all 64 by-file audit documents.

### 4. A failed "Show older" leaves a silent fifty-alert hole in the queue

On a flaky connection the owner presses "Show older" twice and ends up looking at alerts 1–50
and 101–150, with fifty alerts silently missing in between and a banner reading "Showing 100".
Nothing on screen says a page was skipped. Only a pull-to-refresh recovers it.

> `alerts/useAlerts.ts:110-115` guards only on a request being in flight. When page 2 fails, the
> hold-last-good path preserves `truncated`, so "Show older" re-enables and the next press asks
> for page 3 — writing page 3 into a cache holding only page 1.
> The two sibling pagers built in the _same session_ both guard exactly this:
> `more/useRecordings.ts:53-70` ("would leave a permanent gap in the list") and
> `more/useNotifications.ts`'s `loadMore`. The lesson was never back-applied to alerts.
>
> **Why per-commit review missed it:** `useAlerts` (`f2d038a7`) predates the guard, which was
> written for recordings and notifications two commits later (`6f9ae82d`). Each diff on its own
> shows a self-consistent pager; the drift is only visible lining the three sibling hooks up.

### 5. On Home, a screen reader hears an unknown number as silence, and never hears the "of 27"

A blind owner on Home hears "Cameras online: 4" with no denominator — 4 of 5 and 4 of 400 sound
identical — and hears "Sites need attention:" followed by nothing, where the app means "we could
not work this out". Silence there reads as zero, which is the reassuring answer over the one the
app is refusing to give. The same three facts are spoken correctly on the Business overview
screen, where the tiles are not wrapped.

> `MetricCard.tsx:57` was rewritten to say the caption and to name a missing figure out loud
> ("not available"). All three Home tiles are wrapped in `MetricDoor`, which is `accessible` and
> therefore suppresses the child's label, and still builds the old form:
> ``accessibilityLabel={`${label}: ${formatCountLabel(value)}. ${destination}`}`` —
> `formatCountLabel` returns an em dash for an unknown value, which a reader skips or reads as
> "dash", and the caption never reaches the label at all.
> `home/PortfolioHomeScreen.tsx:66` · `state/resourceState.ts:92`
>
> **Why per-commit review missed it:** `MetricCard` changed in `bb85d09b`; `MetricDoor` lives in
> `PortfolioHomeScreen.tsx`, last touched two commits earlier in `0d22b5bb`. The wrapper's label
> was correct against the `MetricCard` that existed when it was written.

### 6. The same warning triangle means "Critical" in the filter row and "Medium" in the list below it

The one glyph the app teaches as "this is the grave one" is also the glyph it puts on its
second-least-urgent rows, on the same screen, an inch apart. An owner scanning a night of alerts
learns the wrong shape — and that mark is precisely what the design relies on for owners who
cannot separate the two reds.

> `alerts/components/AlertChipRail.tsx:98` gives the Critical chip alone the `attention` glyph (a
> triangle). Directly beneath it, `alerts/components/AlertCard.tsx:29-31` maps `critical` to a
> filled disc, `high` to a bare exclamation, and `medium` to Material's `warning` — a filled
> triangle. The working-tree sweep also gave the notifications list the triangle for Critical
> (`more/components/NotificationRow.tsx:86`), so the triangle now means Critical on two surfaces
> and Medium on a third.
>
> **Why per-commit review missed it:** the chip rail's mark is committed; the card's glyph map is
> in the uncommitted sweep. `AlertCard.tsx`'s own comment even states the decision — "The triangle
> stays Medium's, as it already was" — without ever mentioning that the rail above it had just
> claimed the triangle for Critical.
>
> **Fix:** give Medium a non-triangular glyph, or move Critical onto the same `attention` triangle
> everywhere and leave Medium unmarked. Note `error-outline` and `report-problem` are also
> triangles.

---

## 3. Problems the newest uncommitted fixes may have introduced

**Read this section knowing that none of it has been reviewed by anyone, and no gate has been
run over it.** 23 files in `apps/mobile` are sitting uncommitted (+515/−56 including the two held
server files). The severity sweep, the `dangerHigh` palette and the Home blank-screen fix are all
in here. They are unverified by construction.

### The Home fix makes two headings reachable with nothing under them

The change is right — Home no longer blanks four screens because no site could be named. But it
makes a state reachable that previously could not be: the Home screens now render with an empty
sites list.

- The portfolio page ends its scroll with the heading **"Sites in Mehta Group"** and blank space
  under it. `home/PortfolioHomeScreen.tsx:338-341` — a `SectionHeader` followed by
  `model.sites.map(...)` with no empty branch.
- The Business page shows a **"Sites" heading with nothing beneath it, directly under a tile that
  reads "Sites 2"**. The screen contradicts itself on one page.
  `home/BusinessOverviewScreen.tsx:145-147`
- A second bare heading: **"Needs your attention"** over nothing, because the all-clear copy only
  shows when nothing is unreadable. `home/PortfolioHomeScreen.tsx:235`

The four new render tests assert the numbers, the attention list and the doors all appear — none
asserts what the sites section looks like. This is not visible in the diff either: the diff
touches `HomeNavigator.tsx` only, and the harm lands in two files the change did not edit but did
make reachable.

> Fix: an explicit empty branch on both sites sections keyed on
> `model.unavailable.includes('sites')` — one line saying the sites could not be named, rather than
> a heading over nothing.

### The uncommitted tests pin the accessibility bug in place

`tests/render/v2/home-navigator.render.test.tsx:433` asserts
`getByLabelText('Sites need attention: —. Opens everything needing attention')` — the exact broken
string from finding 2.5 above. Fixing the screen reader label will now also require editing a test
that was written in this same unreviewed batch, which makes the wrong string look deliberate.

### The gate that proves the new colour is legible was edited by the same pass that added the colour

`tools/checkV2Contrast.mjs:24` gained `'dangerHigh'` to its checked list in the same uncommitted
batch as the `dangerHigh` palette entry itself. That is the correct one-line change and it means
the gate _would_ catch a bad pair — but **the gate has not been run since**. Right now the tree
contains both a new colour and the only tool that can prove it legible, neither exercised.

### What the uncommitted work does close

For balance: the handoff's "AlertCard still paints High and Critical identically" is **fixed in
the working tree** — `AlertCard.tsx:29-31` now differs by glyph, word and colour, and the file's
own comment correctly notes that hue alone would not separate them for every owner. Do not carry
that one forward as open.

### Also uncommitted, and deliberately so

`services/mobile-experience/src/mobile-experience.service.ts` (+ spec) — the plates scope fix. This
is the entire reason the Plates screen is empty for this tenant. Held by the owner's decision, not
an oversight, but worth naming because a reader looking at Plates will otherwise chase an app bug
that does not exist.

---

## 4. Areas nobody touched

46 of the 130 source files in the new interface were not touched by any of the twelve commits.
Most of those are fine. The ones below matter because they are also **absent from all 64 per-file
audit documents** — no commit went near them and no auditor opened them, so nothing in either
review pass could have found anything there.

| Never committed, never audited                                                                                                                                                             | Why it matters                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `more/RecordingsScreen.tsx`                                                                                                                                                                | The dead-end in finding 2.3 lives here. Nobody has ever read this file in either pass.                                                                                                                              |
| `more/RecordingPlayerScreen.tsx`                                                                                                                                                           | The screen the owner lands on to actually watch footage. Completely unexamined.                                                                                                                                     |
| `alerts/components/AlertFilterSheet.tsx`                                                                                                                                                   | The filter sheet the alerts blocker's fix depends on.                                                                                                                                                               |
| `auth/SplashScreen.tsx`                                                                                                                                                                    | The first thing anyone sees. The known white-logo-on-white problem is in `app.json`; nothing checked the screen itself.                                                                                             |
| `auth/authFlow.ts`, `auth/biometricState.ts`, `auth/biometricStore.ts`                                                                                                                     | The fingerprint-unlock state machine. One bad path un-enrols the owner's fingerprint, and that path is expensive to test on a device.                                                                               |
| `home/components/HomeHeader.tsx`                                                                                                                                                           | Handles what happens when no business name arrives — the standing "never show a slug" rule. Read it directly: it does the right thing (`:127-129`), but that is my reading, not a review.                           |
| `state/useConnectivity.ts`, `state/accessResolution.ts`, `state/capability.ts`, `state/CapabilityContext.tsx`                                                                              | Decide what the owner is allowed to see and whether the app thinks it is offline. Both are places where a wrong answer is invisible rather than loud.                                                               |
| `navigation/linking.ts`, `navigation/routes.ts`, `navigation/tabs/*.tsx` (6 files)                                                                                                         | Deep links — which is exactly where the missing notification-tap handler would have to land.                                                                                                                        |
| `live/useCameraDetail.ts`, `live/codecCapability.ts`                                                                                                                                       | Camera detail and codec negotiation, on the feature that has never shown a frame.                                                                                                                                   |
| `insights/useVehicleVisitDetail.ts`                                                                                                                                                        | Plate detail. The Plates area is empty for this tenant, so nobody has seen this screen with data at all.                                                                                                            |
| `design-system/` — `Icon.tsx`, `icons.ts`, `theme.ts`, `motion.ts`, `brand.ts`, `Avatar.tsx`, `FreshnessLabel.tsx`, `HumanLocationLabel.tsx`, `LoadingSkeleton.tsx`, `SecondaryButton.tsx` | The shared vocabulary every screen renders through. `Icon.tsx` is the file that silently falls through to Material icons for any unknown name, which is the mechanism behind the triangle collision in finding 2.6. |

One more, outside the new interface entirely: `src/services/mobileReportDeliveryPresentation.ts`
is the source of the invented "Accepted" in section 1(a), sits outside `redesign-v2`, and was
therefore outside the scope of both the per-commit and the per-file review passes.

---

## 5. What this could not check

Stated plainly, so nothing here gets read as more than it is.

- **No tests were run.** Not typecheck, not the 677 contract tests, not the 493 render tests, not
  `checkV2Tokens.mjs`, not `checkV2Contrast.mjs`. The last green gate was at `419280e1`; 23 files
  have changed since. Every claim in this document is from reading source, not from execution.
- **Nothing was checked on a real phone.** No frame of live video was seen, no tap was made, no
  screen was read aloud. The screen-reader finding in 2.5 is derived from the label strings in the
  source, not from hearing TalkBack say them. The renewal-unmounts-the-navigator finding in 2.1 is
  derived from React's remount semantics, not from watching it happen.
- **The dev client on the device predates all of this work.** The installed build is dated
  2026-07-28 07:47, before the session's commits. Nothing described here — good or bad — is in the
  app currently on the phone.
- **No server was called.** Whether the API actually returns what the projections expect was not
  re-verified; that rests on the earlier wire capture, not on anything done here.
- **The uncommitted work has no independent review of any kind.** Section 3 is one reading of it.
  It should be treated as a list of things to look at, not a list of confirmed defects.
- **The 242 raw findings in `RAW-FINDINGS.md` are pre-verification** and were deliberately not
  merged in here. Historically a large share of raw findings get knocked down on the refute pass.
  Nothing in this document depends on them.
- **Fix suggestions are untested.** Each is the smallest change that appears to address the root
  cause, written from reading. None was applied, compiled or run.
- **No source file was edited and nothing was committed.** This document is the only file written.

---

_Written 2026-07-29 against HEAD `a2dcecb6` plus 25 uncommitted files. Read-only._
