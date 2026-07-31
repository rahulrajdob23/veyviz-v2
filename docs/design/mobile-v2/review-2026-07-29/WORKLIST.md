# Worklist — 2026-07-29

One ordered list. Everything below is already verified against source: the triage packets in
`triage/*.json` were refuted-by-default before they were written, and the critics' findings in
`CRITICS.md` each cite a line that was opened. The raw 242 in `RAW-FINDINGS.md` are **not** a
worklist and are not repeated here.

Two independent passes converged on the same top item, from different directions — the
cross-commit critic found it by composing two commits, the shell triage found it from the raw
findings. That agreement is the strongest signal in this document.

**Nothing in wave 0 or 1 may be started until the gate is green and the 23 files in the tree are
committed.** They are unreviewed and unverified; building on them buries them.

---

## Wave 0 — clear the tree first

| #   | What                                                                                                                                                                                                                                        | Where                                                                             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 0.1 | Gate the 23 uncommitted files: typecheck, contract, render, `checkV2Tokens.mjs`, `checkV2Contrast.mjs`                                                                                                                                      | —                                                                                 |
| 0.2 | Close the two defects the critics found _inside_ that uncommitted work: the bare "Sites in Mehta Group" / "Sites" headings over empty space, and the test at `home-navigator.render.test.tsx:433` that pins the broken screen-reader string | `home/PortfolioHomeScreen.tsx:338-341`, `home/BusinessOverviewScreen.tsx:145-147` |
| 0.3 | Commit in small batches. Never `git add -A`.                                                                                                                                                                                                | —                                                                                 |
| 0.4 | Decide the pre-existing `bridgeRuntime.contract.test.mjs:643` failure — it asserts `App.tsx` holds a static `import { NativeApp }`, and `App.tsx` uses a lazy `require()`. Fails at HEAD too; not caused by this session.                   | `src/stitch/bridgeRuntime.contract.test.mjs:643`                                  |

## Wave 1 — blockers (8)

Ordered by how badly a real owner is hurt, not by area.

| #   | What the owner experiences                                                                                                                             | Root cause                                                                                                                                                                                                                                                                                        | Source                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 1.1 | Roughly once per token lifetime, mid-task, the app blanks and returns to Home with everything reset. Not caused by anything they did.                  | `RedesignV2App.tsx:359` has `session` in the bootstrap deps; `:305` sets `loading`; `:361-367` returns a different element type than the tree at `:428-446`, so React unmounts the navigator. Fix: `setLoaded((c) => c.status === 'ready' ? c : { status: 'loading' })`                           | CRITICS 2.1 **and** `triage/shell.json` — both, independently |
| 1.2 | Pick a site anywhere in the app, go to Home or Business, and the numbers are still for the whole business.                                             | `triage/home.json`                                                                                                                                                                                                                                                                                | home                                                          |
| 1.3 | Alert totals are stated even when the app could not work out which cameras are in scope — a guessed number where the rule is to withhold.              | `triage/other.json`                                                                                                                                                                                                                                                                               | other                                                         |
| 1.4 | Insights states camera and alert counts it does not have, and clips its own charts.                                                                    | `triage/insights.json`                                                                                                                                                                                                                                                                            | insights                                                      |
| 1.5 | A screen-reader owner cannot operate the account sheet or the scope sheet at all.                                                                      | `triage/auth.json`                                                                                                                                                                                                                                                                                | auth                                                          |
| 1.6 | Sign-in actions sit under the phone's own navigation bar — unreachable on the one screen with no way around it.                                        | `triage/shell.json`                                                                                                                                                                                                                                                                               | shell                                                         |
| 1.7 | On the v1 shell, tabs and the dashboard button do not respond.                                                                                         | `triage/shell.json`                                                                                                                                                                                                                                                                               | shell                                                         |
| 1.8 | **DONE in `eb9d24b4`, before this worklist was written.** The app said "Report accepted by mail provider" with a green tick when nothing told it that. | `src/services/mobileReportDeliveryPresentation.ts` now returns "Report handoff status unknown" for every severity. Rendered at `more/notificationProjection.ts:73,109` and `more/components/ReportRow.tsx:23`. **App-side fallback only — needs no server.** Say "Report handoff status unknown". | CRITICS 1(a)                                                  |

## Wave 2 — majors that lose the owner's work or hide data (highest of the 36)

| #   | What the owner experiences                                                                                                                             | Where                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2.1 | Open any alert, come back, and every page they had loaded is gone and the scroll is at the top. Every single time, against 78 alerts and 50-row pages. | `alerts/AlertsNavigator.tsx:73-82` + `alerts/useAlerts.ts:72-79,118-121`. Add `refreshInPlace`; leave `reload` for pull-to-refresh.                                            |
| 2.2 | A failed "Show older" silently skips 50 alerts. Nothing on screen says so.                                                                             | `alerts/useAlerts.ts:110-115`. The identical guard already exists in `more/useRecordings.ts:53-70` and `more/useNotifications.ts` — back-apply it.                             |
| 2.3 | Recordings stop at 50, the app says there are more, and there is nothing to press.                                                                     | `more/RecordingsScreen.tsx:26-31` consumes none of the pager built for it. Both sibling screens do it right.                                                                   |
| 2.4 | The three More lists cannot be scrolled past the first screenful.                                                                                      | `more/NotificationsScreen.tsx`, `RecordingsScreen.tsx`, `ReportsScreen.tsx` — none passes `style={{ flex: 1 }}`. `AttentionCentreScreen.tsx:157` is the only caller that does. |
| 2.5 | Plate search answers "No plates match that search" after looking at 50 rows.                                                                           | `insights/PlatesNavigator.tsx:38` hard-codes page 1. Until paging lands the copy must say what was actually searched.                                                          |
| 2.6 | One tap on the More tab's red button signs the owner out **and** un-enrols their fingerprint. No confirmation, no undo.                                | `more/MoreHubScreen.tsx:178`; `auth/useAuthController.ts:646` calls `runtime.biometric.disable()`.                                                                             |

The remaining 30 majors are in `triage/*.json` with rootCause, ownerImpact, files, fix and tests
per packet. Take them area by area, one file per agent.

## Wave 3 — the accessibility and severity findings

| #   | What                                                                                                                                                              | Where                                                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1 | A blind owner on Home hears "4" with no total, and hears silence where the app means "we could not work this out" — silence reads as zero, the reassuring answer. | `home/PortfolioHomeScreen.tsx:66` — `MetricDoor` is `accessible`, so it suppresses the fixed `MetricCard` label and re-emits the old form.                                               |
| 3.2 | The same warning triangle means Critical in the filter row and Medium in the list an inch below it.                                                               | `alerts/components/AlertChipRail.tsx:98` vs `alerts/components/AlertCard.tsx:29-31`. The working-tree sweep also gave Critical the triangle in `more/components/NotificationRow.tsx:86`. |
| 3.3 | Notification rows read out their headline and nothing else.                                                                                                       | `more/components/NotificationRow.tsx:50-55`                                                                                                                                              |

## Wave 4 — the phone

Nothing above has been seen running. The dev client on the device is the **2026-07-28 07:47**
build, which predates every commit this session.

1. Sync worktree → `E:/vz`, `npm install`, `npx expo prebuild --platform android --clean --no-install`, gradle, install to `RZ8RB02EZ6B`.
2. One sign-in, then batch every check behind it — each unlock costs two fingerprint prompts and any failure un-enrols.
3. Live video: a frame, seen. Nothing else counts.
4. Cross-tab taps · alerts past 50, acknowledge, evidence · no business name shown as a slug.
5. Read screen text with `uiautomator dump`. Never claim a result from a screenshot alone.
6. Personas, never run: anxious first-timer, daily triager, large-font older user, colour-blind owner, intermittent connectivity.

## Held, and correctly so

- `services/mobile-experience/src/mobile-experience.service.ts` + spec — the plates scope fix. This is the entire reason Plates is empty for this tenant. Anyone looking at Plates will otherwise chase an app bug that does not exist.
- The three server blockers, and the Expo/Apple credentials. Their consequences are still visible: every attention card reads "Time unknown", and the business's real name never arrives.

## Not covered by anything

The `state` area was never triaged — 16 findings still raw in `by-area/state.md`.

These files are in **no commit and in none of the 64 by-file audit documents** — no reviewer has
ever opened them: `more/RecordingsScreen.tsx`, `more/RecordingPlayerScreen.tsx`,
`alerts/components/AlertFilterSheet.tsx`, `auth/SplashScreen.tsx`, `auth/authFlow.ts`,
`auth/biometricState.ts`, `auth/biometricStore.ts`, `state/useConnectivity.ts`,
`state/accessResolution.ts`, `state/capability.ts`, `navigation/linking.ts`,
`navigation/routes.ts`, `live/useCameraDetail.ts`, `insights/useVehicleVisitDetail.ts`, and most
of `design-system/`.
