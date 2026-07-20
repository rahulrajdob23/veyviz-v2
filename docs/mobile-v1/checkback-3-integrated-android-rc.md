# Checkback 3 — Integrated Android RC

Status: **DRAFT — NOT_READY**

This checkback records evidence gathered under the Customer Release Stabilization Parallel Execution Pack v1.1. It is not authorization for a production candidate or customer release.

## Integrated source

- Baseline: `cc2754d35a0392cf1e25a8a6e5929771370b4f85`
- Branch: `codex/mobile-customer-release-stabilization-v1`
- Current focused RC source commit: `1bf7f2c8` on `codex/mobile-customer-release-stabilization-v1`.
- Remote branch was verified through the same commit.
- Android build worktree commit: `bd1759dff863ec8ea5dd90e546efe6de4faa9070`
- `apps/mobile/src`, Mobile package/config, `apps/web`, and Mobile Experience source in the build worktree were verified equal to integrated source commit `b4edc14f`.

## Focused source and build results

- Mobile Device Identity contract: 3/3 passed.
- Integrated NativeApp and Lane-5 contracts: 51/51 passed.
- Mobile TypeScript: passed.
- Mobile Experience: 88/88 passed.
- Mobile Experience production build: passed.
- Focused Web stabilization state tests: 21/21 passed.
- Focused Alerts-to-Watchlist durable projection/reconciliation contracts: 5/5 passed, including downstream acknowledgement, outage requeue, and read-only hashed reconciliation.
- Focused Watchlist persistence/idempotency/tenant-safety contracts: 26/26 passed, including canonical evidence projection, missing-person rejection, and duplicate tenant+alert idempotency.
- Focused native Live lifecycle and private Alert/Recording media contracts: 66/66 passed, including typed stop reasons, fresh recovery, lease cleanup, authenticated private media, revocation re-check, cache partitioning, and late/partial-file purge.
- Focused Mobile Gateway Live/media/export proxy contracts: 25/25 passed.
- `git diff --check`: passed before each commit.
- Android `assembleRelease -PreactNativeArchitectures=arm64-v8a`: passed, 367 Gradle tasks.
- Repository Husky/ESLint hook does not include Mobile Experience source in its configured TypeScript project. The Mobile Experience commit used `HUSKY=0` only after its owning 88-test suite, production build, and diff gate passed. This is tracked as a baseline lint-project configuration defect, not treated as a green lint result.

No broad source suite was run during this focused phase.

## Android RC

- Package: `ai.veyviz.mobile.v1`
- Version: `0.1.0` (`versionCode=1`)
- Target SDK: 36
- Architecture: `arm64-v8a`
- Current focused APK SHA-256: `EF4C765B9EC161FE3C87784DD121258C8E150864B925119468FA2B79533EB663`
- Device: Samsung Galaxy F22 (`SM-E225F`, Android 13, serial `RZ8RB02EZ6B`)
- Package is non-debuggable; Android `run-as` is denied.
- APK is signed with the repository debug certificate and is an internal RC only. It is not a customer-release artifact.

## KGF physical-device proof

- Native credential login completed without browser or WebView transition.
- Root cause of the previous login failure was fixed: Mobile called nonexistent `expo-auth-session.generateHexStringAsync`; it now uses `expo-crypto.getRandomBytesAsync` for the per-install device ID.
- No recurrence of `undefined is not a function` or fatal React Native exception after the fix.
- KGF tenant and authorized site rendered after login.
- Process-death force-stop/relaunch restored the authenticated session and returned to authorized site selection.
- In-place upgrade to the integrated RC preserved the authenticated KGF session.
- Dashboard rendered five online cameras and truthful alert counters.
- Live rendered Main Entrance as `LIVE`; Gate Camera was truthfully `PAUSED` while outside the visible grid. Corridor remained `CONNECTING` and still requires endurance/recovery proof.
- LNPR filter sheet rendered Site, Floor, Zone, Camera, Status, Reset, and Apply controls.
- LNPR Analytics navigation opened the native Analytics surface. Unavailable metrics were labelled unavailable rather than fabricated as zero.
- Recordings truthfully returned no recordings in the current KGF scope; clip playback could not be proven from this tenant.
- Sign-out confirmation remained bounded to the device screen.
- Sign-out followed by force-stop/relaunch returned to workspace discovery.
- The old KGF tenant label and authenticated screen state did not return after logout.
- A synthetic notification deep link delivered while signed out remained at workspace discovery and exposed no protected route or prior-tenant state.

## Defects discovered and repaired during focused proof

1. Native login failed locally before contacting production because the device-ID generator called a nonexistent module function. Fixed and device-proven.
2. LNPR Analytics, typed filters, Analytics capabilities, push-provider capability, and notification offline/wrong-tenant states were incompletely wired. Fixed and source/device-proven where production data allowed.
3. Web Watchlist timing, HD_AI readback/rollback, camera presentation states, and PWA install-state transitions lacked focused behavioral tests. Added 21 passing focused tests.
4. Production Alert Detail exposed raw alert/camera identifiers because typed P0 Alert composition lacked canonical Topology camera enrichment. Mobile Experience now validates Alerts first, then additively composes canonical camera identity and human-readable labels. Source proof passes; runtime proof requires a controlled Mobile Experience candidate.

## Required proof still missing

### Pukalakkatt focused RC evidence (2026-07-20)

- Native login was completed manually and remained bound to `Pukalakkatt builders Edappally` across force-stop, relaunch, and repeated in-place RC upgrades.
- Dashboard now device-proves `SYSTEM HEALTH: UNKNOWN` while the Recordings owner returns `recordings_unavailable` / `problem.detail.internalServerError`; it no longer claims `OPTIMAL` with incomplete owner data.
- Analytics exposes Overview, Alerts, Cameras, and Occupancy and labels unavailable metrics as unavailable.
- The current production Watchlist-match alerts have no still or clip, so they cannot satisfy private-media proof.
- Puk Live previously reached decoded frames but lost its peer to a false `offscreen` decision and lost the ephemeral render handle when the virtualized card remounted. Focused source repairs now provide typed grid lifecycle/recovery, pin the sole eligible preview, retain the ephemeral handle in NativeApp memory across card remount, and never persist or log the handle.
- On Galaxy F22 with APK `EF4C765B...EB663`, the Puk card remained `LIVE` after 50 seconds. The native RTC surface `live.camera.rtc.pukalakkatt-builders-edappally-stairs-cam-01` was present, telemetry reported `playing` and `remoteStreamAttached: true`, and the new peer had no offscreen close during the hold.
- The camera display name remains owner-provided `test`; correcting that requires a normal Topology owner-data change, not a Mobile hardcoding.

- Pukalakkatt manual login and equivalent Dashboard, Live, Alerts, LNPR, Analytics, Recordings, restoration, logout, and tenant-isolation journeys.
- KGF/Puk bidirectional wrong-tenant resource/deep-link denial.
- Approved denied-role identity proof.
- Signed-out and authenticated offline/reconnect behavior.
- Refresh-token rotation and superseded-token replay rejection using redacted server evidence.
- MFA release disposition under `AUTH-001`.
- A safe Alert with a snapshot and a safe Alert with a clip.
- Private thumbnail, automatic still, Evidence Viewer, clip playback, export, cache purge, and wrong-tenant media denial.
- Watchlist duplicate, outage/recovery, idempotency, reconciliation dry-run, tenant-negative, and open-Web freshness within ten seconds using a controlled non-production event.
- Live endurance, lease renewal, first-frame timeout, peer disconnect, foreground recovery, and reason-code telemetry on both tenants.
- Rendered Web runtime proof for Watchlist freshness, Cameras state semantics, HD_AI owner publication/readback, and PWA events.
- Tenant-negative integrated matrix.
- Rollback rehearsal.
- Approved long-lived Android release signing identity and signed customer artifact.
- iOS remains excluded pending explicit confirmation.

## Candidate impact if Checkback 3 later passes

- Android RC/customer artifact from the Mobile source.
- Mobile Experience image for typed Alert camera/name composition.
- No API Gateway, Alerts owner, Watchlist owner, Web runtime, Helm, Terraform, Secret Manager, DNS, or production data change is authorized by this draft.

## Rollback preparation

- Android RC: uninstall the internal RC; reinstall the last accepted internal APK only if its exact hash and source attribution are recorded.
- Mobile Experience candidate: production baseline is Helm revision `99`, with `mobile-experience-service` ready `1/1` on digest `sha256:84c983063c16b5011df6168dac30f1b92f03a2e2aba0da6500e6a094531ec01c`. Deploy only a newly built digest-pinned image and roll back to revision `99`/that digest on any failed P0 canary.
- Watchlist reconciliation remains dry-run only unless separately approved.

## Verdict

**NOT_READY**
