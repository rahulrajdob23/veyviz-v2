# Current Task

Updated 2026-07-31. Full deployment history in
`context/CURRENT_TASK.archive.md` (356 entries, not auto-loaded — see the memory map in
`CLAUDE.md`).

## OWNER REQUIREMENT, ACCEPTED AND DEFERRED — fingerprint as a credential, not a session resume

**Decided 2026-07-31 by the product owner. Do it later, but do not lose it, and do not let
intervening work make it harder.**

Today the fingerprint unlocks a session the app is already holding. That is why signing out
removes the enrolment: `useAuthController.ts:945-950` calls `runtime.biometric.disable()`
alongside `logoutCurrentSession()`, and it has to — the sealed refresh token is revoked by that
logout, so an enrolment left behind would point at dead authority and reproduce the loop that
`a73e70ed` fixed.

**What the owner actually wants:** the fingerprint replaces typing a username and password at the
sign-in screen, the way banking apps behave. Enable it once; from then on arriving at sign-in
offers the fingerprint and that alone gets them in. Signing out must therefore **keep** the
enrolment.

That is a different mechanism, not a tweak:

- a durable, device-bound credential that is safe to survive an explicit sign-out — not a copy of
  a session that logout revokes;
- server-side device registration, so the phone can present that credential and be issued a fresh
  session without a password;
- an explicit "forget this phone" control, both on the device and server-side, because a
  credential that outlives sign-out must be revocable;
- a decision on what sign-out then means — end this session but keep this phone trusted.

Needs server work, so it is blocked behind the same hold as the rest. **Design the auth work in
the meantime so it can carry this** — treat "the owner had to type a password again" as a product
failure, not merely a safe fallback.

## SESSION 2026-07-31 (second half) — six more commits, `1991ea3d..8e9ae9cd`, gate green

Gate run by hand on the committed tree: typecheck 0 errors · contract **694/694** ·
render **569/569 across 80 suites** · both design gates exit 0. Branch is **191 commits**
ahead of `codex/product-readiness-integration`, which is fully contained in it.

Two more workflow waves (17 + 9 agents, 0 errors), same shape: implement, Codex reviews
read-only, the implementer verifies each finding before acting.

| commit     | what changed for the owner                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `f3f51a9d` | the app stops looking calm when it has lost the connection — plus a failed refresh that said nothing, a request that never gave up, and the stale warning that scrolled off screen |
| `e60b73ce` | a network blip stops looking like a site the owner lost                                                                                                                            |
| `fdaca2f7` | switching business stops destroying that business's fingerprint; three more sign-out doors now ask                                                                                 |
| `1cad7834` | the sheets obey Android's "Remove animations"                                                                                                                                      |
| `09238c16` | a camera half on screen now asks for a picture                                                                                                                                     |
| `8e9ae9cd` | a clip from last July stops reading the same as one from this July                                                                                                                 |

### Things worth not re-learning

- **`scope-restore`'s repair pass never ran** — its prompt was lost to a harness fault, so
  Codex's four findings sat unacted until the next wave picked them up. If a lane reports
  "no task was given to this subagent", that is what happened; re-run that lane rather than
  assuming the findings were judged.
- **Focused tests are not the gate.** Both waves' lanes passed their own suites and the full
  render run still failed: two lanes had both touched the biometric surface, one renamed a
  method (`isEnabled` → `isEnabledOrAssumed`, deliberately — a storage read that fails must
  assume the fingerprint IS enrolled when warning about removing it), and two test mocks
  elsewhere still injected the old shape. Product code was correct; the mocks were not.
- **A prompt-injection attempt reached an agent**, disguised as a system reminder telling it
  to answer in text only and make no further tool calls. It disregarded it and reported it.
  Nothing was compromised. Worth knowing the shape.
- **Four out-of-lane fixes were applied by hand** from the lanes' own exact patches:
  `HomeNavigator` kept a second copy of the scope-reconciliation rule that bypassed the fix
  entirely; Insights and Plates both swallowed the scope notice; camera detail had the same
  scrolling-warning defect as the four screens already fixed.

### Deliberately left, with reasons

- **A freed stream slot is not handed on.** When one of the six live streams fails to start
  the pool releases its slot, but the grid never learns, so the camera behind it keeps
  reading "Waiting its turn". Closing it means feeding session outcomes back into the
  allocator — a loop that can oscillate. **Needs device evidence, not another reading pass.**
- **One frame of whole-business figures** after two consecutive failed keystore reads. The
  alternatives were weighed and cost more than they save.
- **The server sends no truncation signal** — `.slice(0, 100)` with no "there are more" flag
  (`mobile-experience.service.ts:113`), so the client can only infer a capped list from
  `length === 100`. A business with exactly one hundred sites is permanently treated as
  possibly-incomplete, which means a genuinely removed site is never reported gone for them.
  Server-side, held.
- **v1 shell (`src/native/screens/LiveScreen.tsx`) has both live-visibility faults untouched.**
  v2 is the product; not worth a lane unless the v1 shell is going to ship.

### A second lineage exists and has the live-video codec work

Nine `codex/cft-*` branches split from this line at `9cc566ca` (2026-07-20) and carry **70
commits touching `apps/mobile`** that this branch does not have — including "use H265-capable
WebRTC runtime", "negotiate direct HEVC and fence shared transcodes", and fullscreen live
recovery after token refresh. They contain **no** v2 redesign. Deliberately not merged: 218
commits from a divergent line touching the same native files v2 just repaired. Evaluate it
separately, with its own gate run. Handoff written up in
`docs/design/mobile-v2/HANDOFF-TO-SOURCE-OF-TRUTH.md`.

## SESSION 2026-07-31 (first half) — six commits, `158dbd0d..15ccf2a9`, gate green

Gate run by hand on the committed tree, after the commits, not before and not from any
agent's report: typecheck 0 errors · contract **691/691** · render **532/532 across 77
suites** · `checkV2Tokens.mjs` and `checkV2Contrast.mjs` both exit 0.

**Still nothing seen on the phone.** The dev client on `RZ8RB02EZ6B` is the 2026-07-28
07:47 build and now predates seventeen commits.

Six lanes ran in one workflow (16 agents, 0 errors), each lane Codex-reviewed read-only
and then repaired by its own implementer, who was told to verify every finding against
the file on disk before acting on it. Five worklist items turned out to be **already
closed** by the 2026-07-30 commits and were struck before any agent was spawned: 1.1
(token renewal unmounting the navigator), 0.2 (bare "Sites" headings), 3.1 (Home metric
screen-reader labels), 3.2 (`AlertCard` High vs Critical glyph), and the oversized
biometric store entry.

| commit     | what changed for the owner                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------ |
| `ef4278bb` | a failed "Show older" stops wiping the fifty rows already on screen — Alerts, Recordings, Notifications, Reports   |
| `c0853cc0` | a search reaches into a place the owner folded; camera seven says "Waiting its turn" instead of claiming a failure |
| `e5897879` | one unreadable part of Insights stops taking the other four with it                                                |
| `8f687ebc` | signing out asks first, and says it will take the fingerprint with it                                              |
| `3fe104ad` | searching a plate searches every plate, not the fifty on screen                                                    |
| `15ccf2a9` | the one audit area nobody had ever judged is triaged — 8 packets, 1 blocker                                        |

### What Codex caught that the implementers had missed

The eight findings on the shared-loader lane were **all accurate**, and the implementer
refuted none of them — a change from the earlier pattern where Codex had read pre-fix
code. Three mattered:

1. **Rows could have crossed businesses.** The new "same question" key was built from the
   site and filters only. Switching workspace leaves the screen tree mounted
   (`RedesignV2App.tsx:308-310`), so that key read identically either side of a switch,
   and a failed first fetch would have shown the previous business's alerts under the new
   one's name. The active business is now folded into the key inside `useResource` itself,
   so no future caller can forget it.
2. **"Showing saved information" was the wrong sentence for a failed older page.** Nothing
   on screen went out of date; fifty more are missing. Two different messages now, chosen
   by whether the request was adding or refreshing — and crucially **not** by the page
   number, which cannot tell "Show older" from the refresh that runs on return from an
   alert detail.
3. **Alerts refreshes pages the owner is not looking at, outside the loader**, and those
   failures were dropped silently — an alert acknowledged on another page could keep
   reading "New" with the queue looking healthy.

### Three gaps the lanes correctly refused to reach outside their files for, closed by hand

- Notifications and Reports kept their rows on a failed page but rendered nothing about
  it, so the press looked like it had done nothing. Both now carry the same notice.
- `maxSessions: 6` was hardcoded in `RedesignV2App.tsx` and `NativeApp.tsx` while the grid
  imports `DEFAULT_MAX_SESSIONS`. Both now let the pool own the number.
- The seventh tile read "Live view paused", which is not false but reads as a choice the
  owner made about a card they can see. New `over-budget` reason in `previewPolicy.ts`;
  the tile says **"Waiting its turn"**. Pinned by two new contract tests and the render
  test that previously pinned the old string.

### Open after this session, in order

1. **`state` triage blocker, not started** — `docs/design/mobile-v2/review-2026-07-31/triage/state.json`.
   The keep-last-good rule hides three failures rather than showing them; a quiet Alerts
   tab keeps its green tick and "No alerts right now" while the connection is gone. Seven
   more packets there, including: a request that never answers leaves a shimmering
   placeholder forever with nothing to press; a site renamed on the website keeps its old
   name on the phone indefinitely and can silently filter every screen to a site the owner
   no longer has; five of seven sheets ignore Android's "Remove animations"; a recording
   from last July reads the same as one from this July.
2. **Sign-out's sibling doors.** The account sheet and the lock screen's "Switch account"
   are two more explicit sign-outs that say nothing about the fingerprint, and **choosing a
   different business silently destroys that business's enrolment with no warning at all.**
   Same defect as `8f687ebc`, different entry points. Flagged loudly by that lane.
3. **Live tab, two carried forward.** Visibility is judged per ROW not per tile
   (`LiveGridScreen.tsx:59-66,585-595`), so a camera half-peeking on screen never asks for a
   picture — fixing the budget makes this bind more often, not less. And a stream that fails
   to start frees its slot in the pool but the grid does not notice until visibility changes
   on its own; closing that means a feedback loop that can oscillate, so it wants device
   evidence first, not a guess.
4. **Fingerprint as a credential alternative at sign-in.** Untouched. A redesign, not a bug.
5. **30 untriaged majors** across `docs/design/mobile-v2/review-2026-07-29/triage/*.json`.

### Pre-existing, found by the analytics lane, not caused by it

The **v1 native** Analytics screen prints the raw key `LNPR` at the owner, and both v1
plate screens drop the summary card silently where Insights now puts up an explicit
"could not load". Both documented as intentional in the code. Product decision, not a
regression — flagged rather than changed.

## SESSION 2026-07-30 — ten commits, `7a5cec06..8692b66e`, gate green

Final gate run by hand, not taken from any agent's report: typecheck 0 errors ·
contract **688/688** · render **514/514 across 77 suites** · `checkV2Tokens.mjs` and
`checkV2Contrast.mjs` both silent, exit 0.

Five commits landed first (the table below), then a Codex review of all five, then the
work that review produced. Two agent reports in this session were checked rather than
believed, and one of them was wrong — see the correction at the end of this section.

**None of this has been seen on the phone.** Every claim below is from source and from the
suites. The dev client on `RZ8RB02EZ6B` is still the 2026-07-28 07:47 build and predates all
five commits. Live video in particular must not be reported as fixed until a frame is seen.

| commit     | what changed for the owner                                                                                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `e77d188a` | live video: the app was starting cameras against a session it had deliberately thrown away, and killing streams on a stale token or one dropped request                                                                                      |
| `8b5789b9` | "Alerts" and "Recordings" opened from a camera now show that camera's, and say so                                                                                                                                                            |
| `3f4b617d` | camera Details no longer claims the camera is "not switched on for this site"                                                                                                                                                                |
| `77b076d8` | the three More lists scroll; Recordings has a way past the first fifty                                                                                                                                                                       |
| `5a431676` | the Live tab opens on the cameras themselves, and the tree can be scrolled                                                                                                                                                                   |
| `78243392` | a blind owner hears why a Home number is missing, instead of silence                                                                                                                                                                         |
| `4feac25a` | what the review itself found: a late renewal could stop the wrong stream, refusals were retried as though they were dropped requests, Recordings retried the wrong thing, and the camera-scoped screens could not actually name their camera |
| `8ef8395b` | Recordings stops offering older ones when there are none                                                                                                                                                                                     |
| `8692b66e` | opening an alert stops throwing away the pages loaded behind it, and a failed "Show older" stops skipping fifty                                                                                                                              |

### The live-video find, which is bigger than the lease bug already recorded below

`NativeLiveGridPlaybackPool.start()` read the session from SecureStore
(`sessions.loadSession()`). For a fingerprint-enrolled owner that store is **empty by
design**: `useAuthController.ts:492` wipes it on every backgrounding, and the biometric
refresh path deliberately never writes a plaintext session back
(`refreshProtectedSession` is called with `persistResult = false`,
`mobileSessionRuntime.ts:143`). The store is emptied at enrolment as well, so from the moment
the owner turns fingerprint unlock on, every camera answered "Sign in is required before
starting a live preview", which `useLiveVideoSession.ts:78` turns into "Unable to connect
right now".

The pool now takes the session from memory (`session: () => AuthSession | null`, wired from
a ref in both `RedesignV2App` and `NativeApp`). Checked while fixing: **no other v2 code path
reads `sessions.loadSession()`** — the remaining callers (`mobileMediaHandoffRuntime.ts:544`,
`mobileScreenState.ts:124,214`, `mobileNotificationTapRuntime.ts:169`,
`nativeMediaCoordinator.ts:214`) are all v1-shell paths.

Both faults recorded earlier in this file are also fixed: the lease renewal reads the current
token through one helper rather than the one pinned at negotiation, and three consecutive
failed renewals rather than one now end a session.

### Camera "Details" — answered, and it was not a capability answer

The "Not available here / This is not switched on for this site" string is
`ResourceBoundary.tsx:105`, reached from a 404. The app manufactured that 404 itself:
`getCameraDetail` asks `/cameras?cameraId=X`, the server matches X against both the registry
id and the source camera id (`cameraIdentities`, `mobile-experience.service.ts:1164`) but its
projection emits **only** the registry id (`projection.ts:75-83`), and the port then re-checked
the returned row against X and threw it away. The contract fixture had encoded the convenient
shape rather than the wire one, so no test could have caught it.

### CODEX REVIEW of these five commits — read-only, 2026-07-30. No blocker; two commit

### messages overstate, and three real defects came out of it.

**Corrections to what those commit messages assert. They are read as statements of fact.**

1. **`5a431676` says unfolding the Live tab "starts no stream that was not going to start
   anyway". That is false.** A collapsed site contributed no tile rows at all, so it started
   nothing; now visible tiles stream. Viewport gating bounds the cost, it does not make it
   equal to collapsed-by-default. The owner's decision stands — but the honest wording is
   "more streams start than before, bounded by what is on screen". Related, and still open:
   the pool serves six at once and a phone can hold five or six tiles on screen, so a wide
   layout can still leave the extras reading "Unable to connect right now"
   (`LiveGridScreen.tsx:245` already admits this).
2. **`8b5789b9` says each screen states which camera it is showing. It did not.** The
   camera-name map is keyed by the registry id `/cameras` returns, while the Live tree
   addresses a camera by the source id — so the lookup found nothing and both screens fell
   back to "one camera only". **Fixed after the review**: the Live tab now hands the resolved
   name across with the jump, and declines to pass its own "Unnamed camera" stand-in.
3. **The biometric timing here was slightly wrong.** The stored session is cleared at
   _enrolment_ as well as on every backgrounding, so `loadSession()` can be empty on the
   owner's first visit to the tabs — not only after their first trip away from the app.

**Real defects the review found, all fixed:**

- **A stale lease renewal could stop a newer live session.** `renewCompatibilityLease` only
  checked that its session was still current _before_ awaiting the request; after it, the
  unscoped `stopLiveSession()` could tear down whichever session had replaced it. Now
  re-checked after the await.
- **Every refusal was retried as though it were packet loss.** 401, 403, 404 and 410 mean
  sign-in gone, access withdrawn, or a lease already released — the same answer will come
  back in two seconds and in four. Those now end the session at once; only genuinely
  transient failures get the three attempts.
- **Recordings retried the wrong thing.** "Show older" made page-two failures reachable, and
  the retry control was wired to `reload`, which collapses back to page one — throwing away
  every older page the owner had pulled in to get there. Now wired to `retry`.

**Tests strengthened after the review:** the live-grid count assertion asserted only "at
least one" where it had asserted an exact string; reopening a folded place had lost its
coverage when the expansion helpers were removed (so `5a431676`'s "nothing was weakened" was
also wrong, and is now true); and the ports test that claims to refuse an unfiltered answer
never actually served one.

~~**Left open, recorded rather than fixed:** searching or filtering does not override a branch
the owner has folded.~~ **CLOSED 2026-07-31 in `c0853cc0`** — narrowing now forces every
branch open and leaves the owner's folds intact for when they clear the box.

### ~~OPEN, NEEDS A DECISION — a first failed page blanks the whole list~~ CLOSED

**Closed 2026-07-31 in `ef4278bb`**, after the owner said to continue. The fix went where
it belonged, in `src/redesign-v2/state/useResource.ts`: callers that page now name the
question their rows answer instead of the loader's identity standing in for it. Callers
that do not page are unchanged and still fall back to loader identity. Two further faults
came out of doing it properly — see the 2026-07-31 section above for the cross-business
one, which was the more serious of the pair.

### Correction to a claim made during this session

An agent reported that Recordings "already uses the page-preserving retry, so Codex was
wrong". It does — because that was changed earlier the same day in `4feac25a`. Codex read
the code before that fix and was right at the time. Do not use this as evidence that the
review was mistaken.

### Still not done from the owner's 2026-07-30 list

- **Camera identity over the stream (item 3).** Not changed, and probably needs nothing:
  `CameraPreviewCard.tsx:112-131` already lays the name and place over the video on a scrim
  when there is a frame, and only falls back to a caption under a solid placeholder when there
  is none (`:158-163`). The owner was looking at tiles that never got a frame. Confirm on the
  phone once live video works before spending anything here.
- **Fingerprint as a credential alternative at the sign-in screen.** Untouched. Still a
  session-resume mechanism, which is the bigger reframing recorded below.

## STANDING ORDER FROM THE PRODUCT OWNER — 2026-07-29 00:20 IST

**After 03:20 IST tonight, nothing resumes until the owner explicitly authorises it.**
Model policy until then: Fable 5 and Opus alternate on the hardest work (choose by remaining
quota), Sonnet for low/medium, and **every track is reviewed by Fable after it lands**. If
Opus/Sonnet quota runs out but Fable still has balance, continue on Fable until 03:20, then
full stop. If all quota runs out, pause immediately.

## READ FIRST

1. `docs/design/mobile-v2/AUDIT-2026-07-28.md` — the 617-agent feature audit (14 blockers,
   65 major; 92 refuted findings recorded with reasons).
2. `docs/design/mobile-v2/ux-audit/` — the 305-finding UX audit, split per area AND per source
   file (`by-file/`), each finding adversarially verified. `_refuted.md` holds the 57 knocked
   down.
3. `docs/design/mobile-v2/HELD-SERVER-WORK.md` — every server/web change the owner held, with
   root causes. Server work stays held until they lift it.

## Where this stands

**CORRECTED 2026-07-29 by the critics pass — the previous wording here was false.** Not "all 14
blockers closed". Only 8 of the 14 were ever app-side; **7 of those 8 are closed and verified**,
and the other 6 are open, blocked on an operator credential or the held server deploy. Report
status and push tap-through read as finished and are not. Detail and file:line in the CRITICS
section below. Honest wording for any handoff: _"Seven of fourteen closed and verified. Three
landed half-done and read as finished. Four are open by decision or for want of a credential."_

Genuinely landed and checked: cross-tab navigation, session renewal, sign-out confirmation,
paged/acknowledging alerts, the evidence viewer, notification preferences, v2 EAS profiles, the
loud screenshot guard, and the UX pass (scrolling, Inter, card separation, safe-area sheets). **Live video has never shown a frame — needs a native dev-client rebuild, don't
claim it fixed until a frame is seen on the phone.** Fingerprint unlock default is one minute.
Critical alerts are now visually marked (triangle + soft red fill); the design's own High
orange still fails the contrast floor — open item for the token owner.

## CHECKPOINT 2026-07-29 — two workflows in flight, 242 findings captured

**Everything either workflow produced is saved to disk. Nothing lives only in a journal.**

- `artifacts/mobile-v2-2026-07-29/workflow-agent-results.json` — all 107 agent return values, 779KB.
- `artifacts/mobile-v2-2026-07-29/RAW-FINDINGS.md` — 242 unique findings, ranked.
- `artifacts/mobile-v2-2026-07-29/by-area/*.md` — the same 242 split into nine slices so one agent
  reads one small file: auth 26, state 16, home 29, alerts 32, live 24, insights 25, more 21,
  shell 50, other 19.

**These findings are PRE-VERIFICATION.** The adversarial refute pass had not finished when they were
captured, so a real share will be knocked down. 11 blockers / 133 majors / 98 minors is the raw
count, not a worklist. Verify before fixing.

### Workflow 1 — defect repair (`wf_ce29c465-a93`), tree already written

22 files, +437/−52, uncommitted. Palette and Home agents returned; the severity-sweep agent was
still running its suites at checkpoint. **Gate has NOT run. Do not trust these changes yet.**

- `dangerHigh` palette pair landed: light `#B54717` on `#FBE6DD`, dark `#E4632B` on `#2F211F`,
  arithmetic done with the WCAG maths lifted from `tokens.contract.test.mjs`, not estimated.
- Home blank-screen chain fixed — see below, the handoff description of this bug was wrong.
- Severity distinction applied across the five sites that collapsed High into Critical.

### Workflow 2 — commit review (`wf_c971b4d9-b5c`) — STOPPED by owner, superseded

Replaced by two narrower passes that both finished. See the CRITICS + TRIAGE sections below.

### CRITICS pass — DONE, `docs/design/mobile-v2/review-2026-07-29/CRITICS.md`

Two read-only Opus critics over the whole session at once (`wf_7d6acbaa-c5b`). Read-only; nothing
was edited. Headline: **"All 14 app-side blockers implemented and committed" at line 27 of this
file is false and must not be relied on.**

- Only **8** of the 14 were ever app-side. 6 are blocked on an operator credential (Expo, Apple)
  or on the server deploy the owner deliberately holds. Counting those 6 as done is the defect.
- Of the 8 app-side: **7 genuinely closed** (verified, several fixed at the shared chokepoint
  rather than per caller). Two are worse than the claim:
  - ~~`src/services/mobileReportDeliveryPresentation.ts:7-13` still **invents** "Report accepted
    by mail provider" from a severity hint.~~ **CLOSED — this entry was already stale when it was
    written.** Fixed in `eb9d24b4` (2026-07-29 22:14 IST), which is an ancestor of HEAD. The
    presenter now returns "Report handoff status unknown" for every severity, `ReportRow` draws no
    status pill when there is no lifecycle, and `more-reports-paging.render.test.tsx` asserts the
    invented string cannot come back. Do not re-queue it; WORKLIST 1.8 is likewise already done.
  - Push: register/unregister landed (`push/registerDeviceForPush.ts`), but **no notification-tap
    handler exists anywhere in redesign-v2**, and the two gating env vars
    (`EXPO_PUBLIC_MOBILE_PUSH_ENABLED`, `EXPO_PUBLIC_EAS_PROJECT_ID`) are absent from all three
    `eas.json` profiles — so registration returns immediately in every build this repo can make.
- Two UX-audit blockers still live: the three More lists still cannot scroll
  (`ResourceBoundary` gained the `style` prop; **none** of NotificationsScreen / RecordingsScreen /
  ReportsScreen passes `style={{ flex: 1 }}` — only `AttentionCentreScreen.tsx:157` does), and
  plate search still answers "No plates match" after looking at 50 rows
  (`PlatesNavigator.tsx:38` hard-codes page 1).

Seven cross-commit findings no per-commit reviewer could have caught (each commit correct alone):

1. **blocker** — every silent token renewal unmounts the whole navigator and dumps the owner back
   on Home. `RedesignV2App.tsx:359` lists `session` in the bootstrap deps; `:303-305` sets
   `loading`, which returns a different element type at `:361-367` than the tree at `:428-446`.
   Fix: `setLoaded((c) => c.status === 'ready' ? c : { status: 'loading' })`.
2. **major** — returning from an alert discards every loaded page.
   `AlertsNavigator.tsx:73-82` calls `reload` on refocus; `useAlerts.ts:72-79,118-121` clears the
   page cache. Happens on every alert opened, against 78 alerts / 50-row pages.
3. **major** — a failed "Show older" leaves a silent 50-alert hole. `useAlerts.ts:110-115` guards
   only on in-flight. The identical guard exists in `useRecordings.ts:53-70` and `useNotifications`,
   written two commits later, never back-applied.
4. **major** — `RecordingsScreen.tsx:26-31` consumes none of the pager built for it. It is in **no
   commit in the range and in none of the 64 by-file audit docs** — nobody has ever read it.
5. **major** — `PortfolioHomeScreen.tsx:66`'s `MetricDoor` is `accessible`, so it suppresses the
   fixed `MetricCard` label and re-emits the old form; an unknown number is spoken as silence.
6. **minor** — the warning triangle means Critical in `AlertChipRail.tsx:98` and Medium in
   `AlertCard.tsx:29-31`, one inch apart on the same screen.
7. The uncommitted Home fix makes two bare headings reachable — "Sites in Mehta Group" and
   "Sites" over empty space, the latter directly under a tile reading "Sites 2"
   (`PortfolioHomeScreen.tsx:338-341`, `BusinessOverviewScreen.tsx:145-147`). Needs an explicit
   empty branch keyed on `model.unavailable.includes('sites')`.

Also flagged: `tests/render/v2/home-navigator.render.test.tsx:433` **pins** the broken screen-reader
string in place, and `tools/checkV2Contrast.mjs:24` gained `dangerHigh` in the same unrun batch as
the colour it checks.

### TRIAGE pass — DONE for 8 of 9 areas, `docs/design/mobile-v2/review-2026-07-29/triage/*.json`

Codex refuted and merged the 242 raw findings into an actionable worklist. **206 judged: 142
confirmed, 64 killed with a citable reason, merged into 43 work packets (7 blocker, 36 major).**

| area      | conf | killed | packets | blocker | major |
| --------- | ---- | ------ | ------- | ------- | ----- | ----------------------------------- |
| alerts    | 25   | 7      | 5       | 0       | 5     |
| auth      | 18   | 8      | 4       | 1       | 3     |
| home      | 22   | 7      | 8       | 1       | 7     |
| insights  | 10   | 4      | 3       | 1       | 2     |
| live      | 5    | 10     | 5       | 0       | 5     |
| more      | 18   | 3      | 6       | 0       | 6     |
| other     | 3    | 16     | 2       | 1       | 1     |
| shell     | 41   | 9      | 10      | 3       | 7     |
| **state** | —    | —      | —       | —       | —     | **NOT RUN — 16 findings still raw** |

Each packet carries rootCause with file:line, ownerImpact in plain words, files, fix, tests.
Quality spot-checked on `more.json`: correctly merged four duplicate reports of the recordings
pager into one packet, and killed a finding by citing the server code that refutes it.

### Render-suite isolation — root cause found, Codex fix under review

`auth-controller.render.test.tsx:310` was not a leak. `FingerprintUnlockScreen.tsx:138-142` now
auto-fires `onRetry()` on mount ("the design opens the sensor dialog as the owner arrives"), so the
resting "Touch to unlock" button is a **transient render**, and the test's `findByRole` was racing
it. Suite order only shifted the timing. `useAuthController.ts:598-618` reaches
`reauthenticate-required` purely from `runtime.biometric.read()` failing — `authenticateAsync` is
not on that path at all, so the deleted `mockAuthenticate.mockResolvedValueOnce` was dead setup.
Codex's edit (3 lines, drops the press and the dead mock, keeps every assertion about the actual
subject) is **correct and is not a weakened test**. Test artifact, not a product bug.
Residual: the manual-press affordance now has no coverage. Minor — it only shows from `prompting`,
which the mount effect leaves immediately.

### Correction to the previous handoff — Home was described wrong

Not one bad rule. Two stacked, and it blanks **four** screens, not one:

1. `homeProjection.ts:149-153` deliberately drops any site with no readable name (correct — a site we
   cannot name would otherwise print an identifier; `homeProjection.contract.test.mjs:265-281` pins it).
2. `HomeNavigator.tsx:279` then tested that **post-filter** array, so "no nameable sites" read as
   "nothing at all".
3. `HomeNavigator.tsx:316` builds ONE model for all four Home screens, each with its own
   `ResourceBoundary` — so PortfolioHome, BusinessOverview, AttentionCentre and SiteOverview all blank.
4. The one line that would explain it (`unavailable: ['sites']` → "Sites could not be loaded")
   renders _inside_ the boundary it is suppressed by.

### Native rebuild is genuinely required — settled, with reasons

Not optional, no JS-reload shortcut:

- `@react-native-async-storage/async-storage@2.2.0` is in the worktree but **not** in `E:/vz`, and
  `src/services/mobileMetadataCache.ts:202` `require()`s it at runtime.
- `app.json` differs: `userInterfaceStyle` light vs dark, splash `#F3F5F9` vs `#0B0E11`.
- `plugins/withAndroidSecurity.js` differs (FLAG_SECURE).
  `E:/vz` src is ~110 files behind. Metro is NOT running, so syncing is safe.

### CORRECTION — LIVE VIDEO DOES RENDER. Owner saw frames, 2026-07-30.

**Every earlier note in this file saying live video "has never shown a frame" is wrong and must not
be repeated.** The owner has seen real streams on the Galaxy F22. What is actually wrong is
different and worse to diagnose:

- streams are **slow to start**;
- **only some** of the five cameras come up;
- a stream that does come up drops to **"Reconnecting" after a few minutes**.

#### Root cause of the drop-out — structural, confirmed by reading, NOT yet verified by Codex

`src/services/mobileWhepSessionRuntime.ts` pins the access token it started with and never updates
it:

- `:257` — `accessToken: input.session.accessToken` is captured once when the session is created.
- `grep 'active.accessToken =' returns nothing` — it is **never reassigned** for the life of the
  session.
- `:452` — `renewCompatibilityLease` sends `authorization: Bearer ${active.accessToken}`, i.e. the
  snapshot, on a PATCH that repeats every `renewAfterMs` (clamped to 5s–60s at `:438`).

The app renews its access token roughly hourly, and this session's own renewal work is now in
`RedesignV2App`. The live session never learns. **The moment the pinned token expires, the next
lease PATCH is refused and the stream is killed** — within 60 seconds of expiry, because that is
the renewal cadence. That matches "comes up, then drops to Reconnecting after a few minutes"
exactly.

**Second, independent cause — one blip kills the stream outright.** `:456-459` and `:461-463`:

```
if (!response.ok) { await this.stopLiveSession(); return; }
...
} catch { await this.stopLiveSession(); }
```

No retry, no backoff, no tolerance. A single transient failure on a mobile network permanently
stops playback. On a phone that is not an edge case, it is Tuesday.

**Not yet explained: why only SOME cameras start.** The client pool cap is not it —
`NativeLiveGridPlaybackPool.ts:17,45` allows 6 concurrent and this tenant has 5. Candidates worth
testing, in order: per-camera preview-ticket failures; server-side media capacity (coturn runs as a
single replica and carries 100% of live media); and ICE/TURN allocation limits. Needs a real
capture, not a guess.

#### CODEX VERIFICATION of the above — read-only pass, 2026-07-30. Three corrections.

**Claim A (pinned token) — PARTLY confirmed. My framing was too broad.**
Token pinning itself is real and verified: `:252-263` copies the token once, `:444-456` renews with
that copy, nothing reassigns it, and nothing upstream recreates live sessions on renewal — the pool
is memoized without `session` (`RedesignV2App.tsx:282-300`) and the video effect has no session
dependency (`useLiveVideoSession.ts:91`). But:

- **It only bites `sd_h264` streams.** Only those carry a compatibility lease; a plain `sd`
  descriptor must not have one (`:627-637`), so there is no renewal PATCH to fail.
- **My timing was wrong.** It is not "an hour after the stream starts" — it is whatever was LEFT of
  the token captured at start. A stream begun five minutes before expiry dies in about five minutes;
  one begun on a fresh token lasts about an hour. That explains why it feels erratic.
- Server advertises a 20s lease interval (`services/signaling/src/live-control-service.ts:27-29,744`);
  the client clamps to 60s (`:436-441`).

**Claim B (no retry) — confirmed, with a useful qualification.** Any non-2xx or thrown renewal calls
`stopLiveSession` and nothing reschedules. "Permanent" means until something recreates the effect —
scrolling the tile away and back, backgrounding, or fullscreen "Try again". **The grid has no video
retry at all**: its `onRetry` reloads the camera list, not the stream. There is exactly one retry in
the system, on descriptor acquisition (`nativeLiveGridPlaybackPool.ts:58-71`), and it does not help
here.

**My "single shared runtime" suspicion — REFUTED, and I had already caught this myself.** The pool
builds a new runtime inside every camera's `start` (`nativeLiveGridPlaybackPool.ts:77-83,101-107`).
Cameras do not evict each other. The pool-cap conclusion (6 allowed, 5 cameras) is correct.

#### Why only SOME cameras start — three concrete mechanisms, best candidate first

1. **Only four H.265 transcodes are configured in production.**
   `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml:1376,1386` allows four active
   `sd_h264` workers; beyond that the transcoder defers
   (`services/live-transcoder/main.py:759-781`). The server picks `sd_h264` for H.265 cameras
   (`services/api-gateway/src/api/mobile/mobile-live.service.ts:457-460`) and blocks up to 12
   seconds waiting for output. KGF's own captured evidence shows SD paths on H.265
   (`artifacts/product-readiness/rpi-edge-current-path-proof-20260707.json:45-92`).
   **Four workers, five cameras.** That is a real 4-of-5 mechanism and it matches the symptom
   exactly. Not proven on this phone — needs the capture below.
2. **Visibility is row-level, not tile-level.** A row must be ≥60% visible for 250ms
   (`LiveGridScreen.tsx:59-66,502-508`) and every camera in that row shares one verdict
   (`:585-595`). A camera visibly peeking onto the screen is treated as offscreen and never
   attempts. Some "missing" cameras were never asked for.
3. **Session reads are serialised.** Every camera calls `sessions.loadSession()` through a single
   authority queue (`mobileSessionRuntime.ts:97-99,432-438`), and chunked SecureStore reads are
   sequential (`:495-516`) with no timeout. Five starts queue behind each other. This alone can
   explain "too slow"; a hung read would block every later camera.

Budget arithmetic worth knowing: `/live/sessions` has a 15s HTTP timeout, the pool retries once, and
WHEP then gets its own 15s — so a tile can burn ~45s. The hook's own 15s "Unavailable" deadline does
NOT cancel that work, so a tile can report failure and then flip to Live later.

#### SECURITY NOTE — do not use `E:/vz/rn-fetch.js` as-is for live capture

It stores full response bodies (`rn-fetch.js:57,64`) and prints 500 characters of object responses
(`:115`). **`/live/sessions` responses contain `streamToken`.** Earlier captures in this session
printed only `/me`, `/alerts`, `/notifications`, `/recordings` and `/analytics`, so no stream token
was surfaced — but the tool must be reduced to metadata only (route, status, timing, byte count)
before it is pointed at the live path. It also currently filters `/signaling/ice` out (`:40`), which
the capture needs.

#### CAMERA DETAIL — three defects, owner-reported 2026-07-30, all confirmed in code

1. **"Alerts" from a camera shows every alert, not that camera's.**
   `LiveNavigator.tsx:289-293` calls `navigateAcrossTabs(nav, 'Alerts', 'AlertsList')` and passes no
   camera. The helper already takes a `params` argument (`:53-58`) — it is simply never given one.
2. **"Recordings" has the identical defect**, exactly as the owner predicted.
   `LiveNavigator.tsx:300-303`, same helper, same missing argument.
3. **"Details" says "Not available here".** That string is `ResourceBoundary.tsx:105` —
   `title="Not available here"`, `body="This is not switched on for this site."` — i.e. the
   **capability-denied** state, not a routing failure. So the app believes camera detail is not
   switched on for this site. Establish whether that is a real capability answer from the server or
   the app misreading one, before touching the navigation.

#### Live tab — owner's UX decisions, 2026-07-30

1. **Nothing may be folded on arrival. Every camera card must be revealed.**
   `LiveGridScreen.tsx:461-463` starts with an empty `expanded` set and the comment calls
   collapsed-by-default "both the design and the reason" tiles stay cheap. **The owner has
   overruled that.** Safe to do: streaming is gated on _visibility_ (`decidePreview`'s `visible`
   plus FlatList viewability), not on expansion, so revealing everything does not start more
   streams than are on screen. Check that claim before relying on it.
2. **Cannot scroll to cameras in other zones.** Unverified whether this is a real scroll defect or
   just an artefact of everything being collapsed. Determine which; do not assume (1) fixes it.
3. **Camera identity sits on a black background.** The owner wants it laid over the stream itself,
   transparent — their words: "a far better design". Keep it legible over bright and dark frames.
4. **Search bar and the dropdown headers eat the screen**, leaving little room for the actual
   camera cards. Reclaim that space for the streams.

#### Fingerprint — the owner's actual expectation, and it is bigger than the bug

**Fingerprint must be an alternative to typing a username and password at the sign-in screen** —
the way every other app does it. Enable it once; from then on, arriving at sign-in offers the
fingerprint and that alone gets the owner in. It is not merely a way to resume a session the app
already holds.

This reframes the in-flight fix. The loop being repaired is necessary but not sufficient: closing
it still leaves fingerprint as a session-resume mechanism rather than a credential alternative.
Design the resumed-authority work so it can carry the sign-in-screen case, and treat "password was
required again" as a product failure and not just a security fallback.

### TWO ROOT CAUSES FOUND ON DEVICE — 2026-07-29, owner-reported

Both were captured from the app's own traffic with `E:/vz/rn-fetch.js install` then `dump`, which
wraps XHR and never reads or sends the Authorization header.

#### 1. Analytics/Insights is dead because the server rejects the request — HTTP 400, before any data

The screen exists and is complete. Insights opens, scopes to one site, offers 24h / 7 days /
30 days, and `insights/` holds `InsightsHomeScreen.tsx` (29.6K) plus `analyticsProjection.ts`
(24.3K) covering all five sections the owner remembers — overview, alerts, cameras, occupancy, lpr.
It renders "Could not load" because the call never returns data:

```
GET /api/mobile/v1/analytics?siteId=kgf-studio&window=7d  ->  400
{"type":".../constraint-violation","title":"problem.title.invalidRequestPayload","status":400,
 "detail":"problem.detail.validationFailed","errors":[{"path":[],"code":"unrecognized_keys"}]}
```

Every other call on the same screen returns 200 (`/me`, `/alerts`, `/alerts/aggregate`,
`/notifications`). Only analytics 400s.

`path: []` means the unrecognised key is at the **root of the request envelope**, not inside the
query. The app sends exactly the two keys the contract allows —
`veyvizPorts.ts:589-594` sends `{ siteId, window }`, and `MobileV1AnalyticsQuerySchema`
(`libs/contracts/src/mobile-v1.ts:43-48`) accepts exactly `siteId` and `window`. The envelope
`mobileAnalyticsRequestSchema` (`services/mobile-experience/src/contracts.ts:79-81`) is `.strict()`
over `internalToken, tenantId, principal, sourceIp, requestId, query`. Alerts uses the _same_
base shape and works, so whatever extra root key is being added is analytics-specific.

**Candidate cause, traced but NOT proven — do not act on it without closing the hole below.**
The gateway builds its payload from `mobileExperienceBaseSchema`
(`libs/contracts/src/api-gateway-commands.ts:281-288`), which extends
`internalRpcEnvelopeSchema` (`libs/contracts/src/rpc-envelope.ts:11-20`). That envelope carries
**`correlationId`, `causationId` and `idempotencyKey`** and is `.passthrough()`. The
mobile-experience side is `.strict()` over six keys that include none of those three
(`services/mobile-experience/src/contracts.ts:64-81`). A `correlationId` arriving at a strict
envelope that does not list it produces exactly this error at exactly this path.

**Why that is not yet the answer:** `/notifications` and `/alerts` go through the _same_
`requestBaseShape` and the same `.strict()`, and both returned 200 in the same capture. If a
stray `correlationId` were the whole story they would fail too. So either analytics takes a
different route into the service, or the deployed gateway differs from this branch on this one
command. One of the two must be established before anyone edits a schema.

The second possibility is already a known blocker: **the server running `app.veyviz.com` is not
this branch's code** (audit blocker 12, held). Settle it by diffing the deployed gateway's
analytics forward against `api-gateway-commands.ts:682-684` and `contracts.ts:79-81`.

**Do not "fix" this app-side by loosening the contract.** The app is sending what the contract
says it should.

Also visible in the same capture: `siteId=kgf-studio` is being sent, which is the **tenant** id,
while the header reads "Showing KGF Studio Vennala". Worth checking whether the app is passing a
tenant id where a site id belongs — separate from the 400, and it would still be wrong after it.

Second-order defect regardless of the above: `veyvizPorts.ts:939` is
`if (!overview || !alerts || !cameras || !occupancy || !lpr) return undefined;` — **one missing
section discards all five.** The server already degrades per-section with
`unavailableAnalyticsSection(reason)`, so the app throws away four good sections to punish one bad
one. That is app-side and worth fixing on its own.

#### 2. Fingerprint unlock loops — scan, then password, then scan again

Owner-reported and reproducible. The session stored behind the fingerprint is **too big for the
store it is put in.** Metro logged it verbatim during this run:

```
WARN  Value being stored in SecureStore is larger than 2048 bytes and it may not be stored successfully.
```

`biometricStore.ts:56-66` (`toStoredSession`) puts the **access token and the refresh token** behind
the fingerprint. This account's `/me` carries a long permission list, so its Keycloak access token
alone runs to several KB; expo-secure-store documents a 2048-byte limit
(`node_modules/expo-secure-store/build/SecureStore.js:95`).

The failure is silent, and the loop follows exactly:

1. `enable()` writes an oversized value. `expo-secure-store` warns rather than throwing, so the
   `catch` at `biometricStore.ts:91` never fires and enrolment reports success.
2. Next unlock, `read()` gets `null` back, treats it as "the entry itself is gone"
   (`biometricStore.ts:122-125`), and calls `invalidate()`.
3. `unlock()` sees `stored.status !== 'ok'`, so `useAuthController.ts:611-616` runs
   `clearAuthority({ phase: 'reauthenticate-required' })` — **password**.
4. Signing in again re-enrols — **fingerprint again**. Then repeats forever.

**Fix direction: stop putting the access token behind the fingerprint.** Only the refresh token
needs protecting; the access token is short-lived and is re-minted on resume anyway. That alone
takes the payload under the limit. Whatever the fix, `enable()` must **verify its own write by
reading it back** before it clears the unprotected copy at `biometricStore.ts:93` — a write that
cannot be read back is not an enrolment, and today nothing checks.

This also explains the standing note that every JS reload forces a full re-login.

### ON-DEVICE PASS — 2026-07-29 evening, first real run of this session's work

Built from `E:/vz` after syncing the worktree, `expo prebuild --platform android --clean`, gradle
`assembleDebug` (BUILD SUCCESSFUL, 4m36s), installed to `RZ8RB02EZ6B`, Metro with
`EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2`. Owner was signed in. Every line below was read with
`uiautomator dump` — **no claim here comes from a screenshot**, because FLAG_SECURE blocks capture
(which is itself the proof below).

**Gotcha, cost a Metro failure:** never copy `apps/mobile/metro.config.js` into `E:/vz`. That file
resolves `workspaceRoot` as `../..`, which from `E:/vz` is the drive root, and Node's ESM loader
rejects the resulting `e:` paths. `E:/vz/metro.config.js` is now a plain
`getDefaultConfig(__dirname)` with a comment saying so.

#### Proven working on the phone

- v2 is what launches. Five tabs, Inter, light theme, real data.
- Real names everywhere, no identifiers: "KGF Studio Vennala · Entrance · Main Entrance".
- Home: 536 open alerts, 409 urgent, attention list with real camera and zone names.
- Live tree: "5 of 5 online", zones expand to cameras.
- Alerts: 536 / Critical 0 / High 409 / Medium 127, severities visually and audibly distinct,
  "Showing 50 · more not loaded", and a reachable **"Show older"** control at the end of the list.
- Alert detail → **View evidence** → viewer opens with the still, "Play video", real timestamp.
- **Acknowledge works end to end**: confirm dialog ("This action is recorded"), then "Acknowledged"
  and "Alert acknowledged."
- **The screenshot guard is real.** `adb exec-out screencap` returns **0 bytes** on this build.
- Settings: theme, fingerprint unlock with "Password stays your backup", all four grace chips
  (Immediately / 1 min / 5 min / 15 min) legible on a 720x1600 phone, and the notification
  preferences carry the honest caveat "Sending notifications to this phone is not switched on yet,
  so nothing will arrive until it is."
- Reports, Notifications and Recordings all state their situation honestly — Recordings in
  particular says "Something went wrong on our side. This is not an empty result."

#### Broken on the phone

1. **Live video still shows no frame** — "Unable to connect right now" on the tile and in
   fullscreen. **But the long-standing "maybe WebRTC isn't in the binary" explanation is now dead:**
   `libjingle_peerconnection_so.so` is in the APK for all four ABIs and gradle ran 37
   `:react-native-webrtc:` tasks. `NativeLiveVideoSurface.tsx:1-19` demanded exactly this check
   before anyone blamed the network — it is done, and it clears the app. `/signaling/ice` answers
   `401 {"error":"authorization required"}` and `/api/healthz` is 200, so the endpoint is up. The
   failure is in the media path (ICE/TURN/ticket), not in this build. Next step is server-side and
   needs an authenticated capture, which cannot be taken from the phone's session by standing rule.
2. **Home says "Cameras online: —" while Live says "5 of 5 online"** — same app, same moment, two
   different answers to one question. Confirms the open `home` triage packet. The spoken form is
   "Cameras online. not available. of 5", so the app knows the total and not the count.
3. **Recordings does not load at all** — captured from the device:
   `GET /api/mobile/v1/recordings?page=1&limit=50` → **502**
   `{"title":"problem.title.error","detail":"problem.detail.internalServerError"}`.
   Server-side failure, not the app. The app's copy ("Something went wrong on our side. This is
   not an empty result.") is exactly correct, which is the honest-empty-state fix working.

**The pattern across all four broken areas is the same, and it is not the app.** Analytics 400,
Recordings 502, live video's media path, Plates waiting on the held scope fix, and the missing
business name. Every one of them is server-side. The app's own screens, projections and error
states are behaving correctly in each case — including saying "this is not an empty result" rather
than showing a cheerful empty list. Before more app-side defect work is scheduled, settling
whether `app.veyviz.com` runs this branch (audit blocker 12) would likely close several of these
at once. 4. Plates is empty ("No plate activity yet") — the held server scope fix, as diagnosed. Not an app bug. 5. No business name anywhere, so Home reads "Good evening" with nothing after it — the held server
item. Correct behaviour under the no-slug rule, still bad for the owner.

#### NOT proven — do not claim these

- **Alerts paging past 50 is untested.** The "Show older" tap landed on an alert row instead (the
  list had moved between dump and tap) and opened Alert detail. Neither proven working nor broken.
- Therefore the "returning from an alert discards every loaded page" defect is also unverified on
  device — it needs page 2 loaded first.
- Whether the evidence still image and the video actually render. FLAG_SECURE blocks capture by
  design, so only the text was read.
- The three More lists' scrolling defect could not be exercised: Notifications and Reports are
  empty and Recordings errors, so no list had enough rows.

### Device is connected and ready

Galaxy F22, serial `RZ8RB02EZ6B`, model `SM_E225F`. Installed `ai.veyviz.mobile.v1` v0.1.0 is the
**2026-07-28 07:47** build — predates every commit this session. JDK 17, Android SDK, NDK, CMake all
present. `E:/vz/sweep.js` now captures a PNG per tab beside its text dump (`screenshot()`), so design
review gets pixels instead of only strings.
`adb` takes ~2 minutes to start its server on first call here — it is not hung, wait it out.

### Codex is wired and proven for delegation

`codex-cli 0.145.0` at `C:/Users/rahul/AppData/Local/Programs/OpenAI/Codex/bin/codex`, model
`gpt-5.6-sol`. Headless smoke test passed. The MCP `mcp__codex__*` tools do NOT load in this harness —
use the CLI:
`codex exec -C <repo> -s workspace-write --color never --skip-git-repo-check -o <outfile> - < promptfile`
Useful flags: `--output-schema <FILE>` for structured output, `--json` for JSONL events,
`-m <model>`. Owner's standing instruction: **Codex implements, Opus reviews.**

## Gates — ALL GREEN at `c8843057`, run and read by hand

Typecheck 0 errors · Contract **680/680** · Render **499/499 across 76 suites** ·
`checkV2Tokens.mjs` silent, exit 0 · `checkV2Contrast.mjs` silent, exit 0 (and it now checks
`dangerHigh`). Not taken from an agent's report — every one of these was run in this session and
the output read.

**The earlier "ALL GREEN at `419280e1`" line in this file was wrong.** `419280e1` is the commit
that made `App.tsx` require `NativeApp` lazily, and two contract tests were still asserting the
old static import; they had been red from that commit onward. Fixed in `c8843057` by teaching the
assertions the lazy form while keeping both the "mounts the native coordinator" and the "no WebView
host anywhere" checks, and adding a new check that the eager import has not crept back.

Re-run before trusting anything after any further change:

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs
```

## Uncommitted

- `services/mobile-experience/src/mobile-experience.service.ts` + `.spec.ts` — the held plates
  scope fix. Ready, lintable, uncommitted on purpose (server work). This is the entire reason
  Plates is empty for the tenant. Nothing else is uncommitted.

The 22 app files from the repair pass are no longer uncommitted. They landed green, in five
commits, `c131367f..c8843057`:

| commit     | what                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------- |
| `c131367f` | `dangerHigh` palette pair + `checkV2Contrast.mjs` taught the new name                             |
| `47aab53e` | severity sweep — High vs Critical now differ by glyph and word, not only colour, across ten files |
| `26126615` | Home no longer blanks four screens when no site can be named                                      |
| `b0695b2e` | unlock test stops racing the mount effect (test-only; no production change)                       |
| `c8843057` | the two entrypoint contract assertions track the lazy require; + `WORKLIST.md`                    |

**Two defects the critics found inside that work are now committed with it and still open** —
see wave 0.2 in `WORKLIST.md`: the bare "Sites in Mehta Group" / "Sites" headings over empty
space that the Home fix made reachable, and `home-navigator.render.test.tsx:433` pinning the
broken screen-reader string.

## Next — `docs/design/mobile-v2/review-2026-07-29/WORKLIST.md`

One ordered list, waves 0–4, built from the 43 triage packets plus the 7 critics findings, with
the duplicates between them already merged. Start at wave 0.2. Wave 1.1 (token renewal unmounts
the navigator) is the item both review passes found independently and is a one-line fix.

## Owner decisions taken this session

- Fingerprint grace default: **one minute** (was "Immediately" — a glance at another app cost a
  fingerprint).
- High vs Critical: approved fixing; delivered as Critical-is-marked (glyph + soft fill), no
  invented colour. Palette entry for High orange (darkened to clear 4.5:1) remains open for the
  token owner; `dangerHigh` tone key already exists as the hook. `AlertCard` rows still paint
  High/Critical identically — same defect, separate file, open.

## REMAINING WORK, in order

1. **Review pass over this session's tracks** — the owner asked for each track reviewed after
   implementation. Not yet done for: UX fix pass (63 files), Inter sweep, render repairs. Phase-1
   blocker work WAS reviewed. Cheap: read-only agents over committed diffs.

2. **Three known-open product defects, none started:**
   - **Home hides everything when no site can be named** — `HomeNavigator`'s isEmpty rule is
     `sites.length === 0`, blanking numbers, attention list, and all three doors for a tenant
     with live cameras and 78 alerts. **Most serious one left.**
   - **`AlertCard` still paints High and Critical identically** via its own `StatusTone` union.
     Chip rail fixed; alert rows below it were not.
   - **Palette needs `dangerHigh`/`dangerHighSoft`** — design's own High orange
     (`Veyviz Mobile v2.dc.html` line 1245) darkened to clear 4.5:1 against `surface` and its own
     soft fill, same recipe tokens.ts already uses for six other accents.
     `checkV2Contrast.mjs`'s hardcoded STATUSES list must gain the new name. `dangerHigh` tone
     key already exists as the hook.

3. **Native rebuild of the dev client** — WebRTC video, SVG icons, FLAG_SECURE, and the light
   splash all need it: `cd E:/vz`, sync changed files (never `rm -rf src` while Metro watches),
   `npx expo prebuild --platform android --clean --no-install`, then build. E:/vz exists because
   long worktree paths break CMake.

4. **On-device proof** (needs the owner present — every reload costs a sign-in): Live shows a
   real frame · fingerprint is one gesture with a one-minute grace · cross-tab taps arrive ·
   alerts page past 50, acknowledge, and open evidence · no business name shown as a slug. Read
   screen text with `uiautomator dump`; never claim a result from a screenshot.

5. **Persona testing**, never done: anxious first-time owner, daily triager, large-font older
   user, colour-blind user, intermittent-connectivity user.

6. **Named but never run:** `/qa`, `/design-review`, `/careful`, `/design-consultation`,
   `/devex-review`, `/document-generate`, `/skillify`.

## Working rules — commit discipline, model caps, fixture-vs-wire

Full narrative and incident detail archived (see memory map). Standing rules still in force:

- Commit and update this file at every stage boundary (one workflow finishing, one gate
  passing) — not when convenient, not only at the end. Once a session limit hits, nothing
  further is possible.
- Set `model` on every subagent, always. Cap fan-out (≤ ~5 concurrent — six hits rate limits);
  do the arithmetic first.
- One file per agent on Sonnet — a whole area (20+ findings, 40KB context) blows its window.
  Sequential inside a directory bucket, or two agents race the same file.
- Never `git add -A` (350MB of binaries + hook wipes tree). Small batches; lint-staged OOMs.
- PowerShell here-strings break the Bash tool — use `git commit -F -` heredoc. MSYS:
  `MSYS2_ARG_CONV_EXCL='*'` for adb paths. rtk compresses aggressively — `rtk proxy` for output
  you must see verbatim. checkV2Tokens scans comments too — a hex in a comment fails the gate.
- `react-native-safe-area-context`'s EdgeInsets type resolves to `{}` under this tsconfig — use
  `design-system/safeArea.ts` (`useScreenInsets`), never the raw context.
- jest.setup.ts has no expo-notifications mock — push registration is lazily loaded so
  `requireNativeModule('ExpoBadgeModule')` doesn't throw under jest-expo.
- **Verify against the wire, never a fixture** — every mobile fixture checked here has encoded
  a shape the server never sends (latest: a refresh stub returning the session it was asked to
  renew). Capture first: `cd /e/vz && node rn-fetch.js install|dump`, `node sweep.js`,
  `node shape2.js`, `node rn-reload.js`. Captured truths (2026-07-28, tenant kgf-studio):
  `/live/cameras` nests under identity/location with sourceStatus and capabilities.live;
  `/cameras` is flat with status "unknown" ×5; alert vocab is new|ack|closed (NO "open"), rollup
  78 = new:77 ack:1, high:77 medium:1; `/lpr/visits/search` 201 total:0 (server scope bug, fix
  uncommitted); preview tickets 201.

## How to run it

```bash
cd apps/mobile && pnpm run typecheck && pnpm test && pnpm run test:render
node tools/checkV2Tokens.mjs && node tools/checkV2Contrast.mjs

# E:/vz is the short-path build workspace (CMake dies on worktree path length).
cd E:/vz && EXPO_PUBLIC_MOBILE_DESIGN_VERSION=v2 EXPO_PUBLIC_API_BASE_URL=https://app.veyviz.com \
  npx expo start --dev-client --port 8081
```

## Standing constraints

- Match score withheld end to end; never displayed, inferred, or given a field.
- Number plates are personal data; masking is the default (list shows last 2 chars only).
- Never render an internal identifier or machine key; business name absent > slug shown.
- Tenant isolation absolute. Server changes additive only. **Deploy nothing.**
- Mobile store release NO_GO until operator supplies: Play Console + app entry
  (ai.veyviz.mobile.v1), Android signing key, Expo account/project, Apple Developer Program,
  FCM/APNs. Push stays no-send; never claim a delivery.
- `kgf-studio-admin@veyviz.com` should be rotated; the session token pasted in an old
  transcript should be invalidated.
