## 2026-07-09 Mobile G09 Native Share And Release Evidence Gate Closure Slice

- Continued the active Mobile v1 execution-packs goal using the parallel audit results from backend/security, native, and release/docs reviewers.
- Fixed the G09 Export Complete visible `Share` action so it is a native-owned `recording.shareExport` action instead of a blocked preview route.
- Added `NativeMobileMediaHandoffRuntime.shareCompletedRecordingExport`, which verifies the export is completed through the Mobile BFF status path, then uses the existing private downloaded-export share boundary without exposing file URI, token, path, bucket, signed URL, RTSP, or MediaMTX data to the WebView.
- Extended the Stitch bridge contract and native screen bridge checker so G09 `Download Package` and `Share` are both pinned as native recording export actions.
- Fixed the release-readiness checker blind spot where `check:mobile-v1:operator-proof-request` was accidentally passed as an assertion message instead of being checked; added a regression test that fails if that command is removed from the operator proof request.
- Expanded the release evidence index/checker to require all 11 final evidence bundle areas: endpoint, load, UAT, observability, canary, web regression, native device, media, push, storage/export, and rollback.
- Expanded the operator-input template and regenerated `artifacts/mobile-v1/operator-inputs/operator-inputs.template.json` so pilot data volume includes occupancy row and operations event references.
- Verification:
  - `node --test apps\mobile\src\stitch\bridgeRuntime.contract.test.mjs` passed, `10` tests.
  - `node --test tools\quality\mobile-v1-operator-inputs-template.test.mjs tools\quality\mobile-v1-release-readiness-local-check.test.mjs` passed, `7` tests.
  - `node --test apps\mobile\src\services\mobileMediaHandoffRuntime.contract.test.mjs apps\mobile\src\services\mobileRecordingExportDownloadRuntime.contract.test.mjs` passed, `23` tests.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `pnpm --filter @veyviz/mobile test` passed, `80/80` tests plus `tsc --noEmit`.
  - `pnpm run check:mobile-v1:native-screen-bridge` passed, `1289` checks.
  - `pnpm run check:mobile-v1:release-evidence-index` passed, `82` checks.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `124` checks.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks.
- Remaining release status:
  - repo-owned gaps found by the latest parallel audits are closed and checked in this slice;
  - production release remains not ready until real OIDC, iOS/Android device, WHEP/camera, FCM/APNs, storage/export, pilot load, UAT, observability, canary, and rollback evidence are supplied and validated.
## 2026-07-10 Mobile Native APK And Exact Stitch Device Proof Slice

- Continued the active Mobile v1 execution-packs goal through native build, emulator installation, exact-screen proof, and backend integration.
- Built and installed a real Expo development APK with package id `ai.veyviz.mobile.v1`; the APK includes `react-native-webrtc`, `expo-notifications`, SecureStore, AsyncStorage, file-system, and sharing modules.
- Captured the exact imported Stitch HTML inside the Android WebView without editing the Stitch assets. Fresh proof:
  - `artifacts/screens/android-emulator/veyviz-custom-dev-a02-final-20260710.png`
  - `artifacts/screens/android-emulator/veyviz-custom-c01-dashboard-20260710.png`
  - `artifacts/screens/android-emulator/veyviz-custom-d01-live-grid-20260710.png`
  - `artifacts/screens/android-emulator/veyviz-custom-e01-alerts-20260710.png`
  - `artifacts/screens/android-emulator/veyviz-custom-f01-lnpr-20260710.png`
  - `artifacts/screens/android-emulator/veyviz-custom-g01-recordings-20260710.png`
  - browser cross-check: `artifacts/screens/browser/stitch-a02-exact-20260710.png`
- Backend integration completed in parallel:
  - logout/logout-all bearer SID/JTI revocation and fail-closed selected-site authorization;
  - bounded site/floor dashboard sections for alerts, recordings, occupancy, and operations;
  - permission-scoped alert/recording filters with signed stable cursors;
  - stable site/floor/zone camera groups with bounded pinned, recent, critical, offline, and needs-attention rails;
  - topology-backed, deduplicated, media-free mobile notification fanout.
- RCA and fixes:
  - Expo SDK 51 prebuild failed on Windows because the repo-wide `glob@10` override broke the SDK 51 package refactor; a parent-scoped `@expo/config-plugins@8.0.11>glob@7.2.3` override fixes it without weakening the global override.
  - pnpm did not hoist `@react-native/gradle-plugin`; the mobile package now declares the build plugin explicitly.
  - Metro could not traverse the external pnpm virtual store; the mobile Metro config now watches the resolved store and enables symlink resolution, with `expo-asset` declared explicitly.
  - the deep workspace exceeded Ninja's Windows path limit; the proof APK was built from a short-path staging copy of the same mobile source and dependencies.
  - the first five-tab retake used ZIP folder names instead of canonical registry ids; those captures were rejected and replaced with canonical-id retakes.
- Verification currently green:
  - custom Android `app:assembleDebug` and emulator install;
  - APK evidence `artifacts/mobile-v1/native-device/run/veyviz-mobile-v1-debug-20260710.apk` (`184797778` bytes, SHA-256 `955d05e3c525381561d62ac54cba781c30396fd37894a208589d6dee5d723985`);
  - mobile tests `104/104` plus TypeScript;
  - native screen bridge `1306` checks;
  - native media boundary `60` checks;
  - alerts `100/100`, focused API Gateway `183/183`, topology `50/50`, recordings `39/39`;
  - consolidated builds passed for shared, API Gateway, topology, alerts, recordings, and web;
  - security/audit matrix passed `20` suites and `404` tests; endpoint audit `91`, schema `66`, load plan `65`, web non-regression `39`, release readiness `132`, and final integration audit `37` checks passed;
  - scoped Mobile v1 `git diff --check` passed. The all-repo check still reports unrelated pre-existing blank-at-EOF changes in four user-owned web/Docker files, which were preserved.
- Running local proof:
  - web preview: `http://localhost:3000/mobile-preview/stitch/a02_sign_in_redesigned/code.html`;
  - Metro dev client: port `8081`;
  - emulator package: `ai.veyviz.mobile.v1`.
- Release remains held pending the parked real OIDC, iOS/Android device, WHEP camera, FCM/APNs, storage/export, pilot load, UAT, observability, canary, rollback, and same-window evidence inputs.

## 2026-07-09 Mobile Native Device Registration And Release Gate Closure Slice

- Continued the active Mobile v1 execution-packs goal by closing local native/release gaps found by the parallel reviewer.
- Native PKCE login now fails closed if `registerCurrentDevice(result.data)` fails; it no longer enters site selection with an unregistered device/session.
- Native device registration still has no hard dependency on `expo-notifications`; it uses the optional provider boundary and now rejects public `EXPO_PUBLIC_*` push-token overrides so real push tokens are not bundled into the client.
- Alert acknowledge and LNPR triage remain exact Stitch native actions, not fake-success or blocked-preview navigation. Alert acknowledge now reuses a stable idempotency key per alert while the screen is active.
- `check:mobile-v1:native-screen-bridge` now pins device-registration wiring, optional push provider use, stable alert idempotency key use, and native ack/triage action wiring.
- Release readiness now includes `check:mobile-v1:native-device-proof-tool`, and release evidence row 10 now references both that gate and `artifacts/mobile-v1/native-device-proof/latest/native-device-proof-preflight.json`.
- Parallel review result: one read-only reviewer found four P1 gaps; all four were addressed in this slice.
- Verification:
  - `node --test apps\mobile\src\services\mobileDeviceRegistrationRuntime.contract.test.mjs` passed, `5` tests.
  - `node --test apps\mobile\src\stitch\bridgeRuntime.contract.test.mjs` passed, `10` tests.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `pnpm --filter @veyviz/mobile test` passed, `79/79` tests plus `tsc --noEmit`.
  - `pnpm run check:mobile-v1:native-screen-bridge` passed, `1287` checks.
  - `pnpm run check:mobile-v1:native-device-proof-tool` passed, `32` checks.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `124` checks.
  - `pnpm run check:mobile-v1:release-evidence-index` passed, `76` checks.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks.
  - `pnpm run check:mobile-v1:native-media-boundary` passed, `43` checks.
  - `pnpm run check:mobile-v1:operator-proof-request` passed, `76` checks.
  - `pnpm run check:mobile-v1:operator-inputs-template` passed, `64` checks.
  - `git diff --check` on the touched native/release files passed with only normal CRLF warnings for `apps/mobile/App.tsx` and `apps/mobile/package.json`.
- Remaining release status:
  - repo-owned local native registration/action/release-gate gaps from this slice are closed and checked;
  - production release remains not ready until real OIDC, iOS/Android device, WHEP/camera, FCM/APNs, storage/export, pilot load, UAT, observability, canary, and rollback evidence are supplied and validated.
## 2026-07-09 Mobile Bundle Index Safe-Ref Wording Alignment Slice

- Continued the active Mobile v1 release goal by tightening release/operator proof wording from unscoped ticket references to scoped `ticket://mobile-v1/` references.
- Repaired the current release-gate and operator-proof docs after an earlier edit introduced visible text corruption in those docs. The repaired active docs are:
  - `docs/mobile-v1/release-gates.md`
  - `docs/mobile-v1/operator-proof-request.md`
- Strengthened `tools/quality/mobile-v1-release-evidence-bundle-index-check.mjs` so the bundle index and operator request must explicitly use `ticket://mobile-v1/`, `evidence://mobile-v1/`, and `artifact:artifacts/mobile-v1/` safe references.
- RCA: older historical entries in `context/CURRENT_TASK.md` contain text corruption from a prior replacement/editing mistake. I am not bulk-rewriting the full history because it risks damaging task evidence; this clean entry and `docs/mobile-v1/execution-tracker.md` are the current readable source for this slice.
- Parallel audit results:
  - doc/checker audit found the missing negative guard for unscoped ticket refs; fixed by adding `assertNotMatches` coverage in the bundle-index checker.
  - screen audit found no redesign evidence: A02 remains the native start, the five v1 tab roots are Live/Alerts/Dashboard/LNPR/Recordings, admin/Forensics/H15 are outside the primary v1 flow, and the A02/C01/D01/E01/F01/G01 Android screenshots are hash-crosswalked to exact Stitch assets.
- Verification:
  - `rg` corruption scan on the repaired docs and bundle-index checker returned no matches.
  - unscoped-ticket scan returned only the intentional negative finalizer test case in `mobile-v1-release-evidence-finalizer.test.mjs`.
  - `node --check tools\quality\mobile-v1-release-evidence-bundle-index-check.mjs` passed.
  - `node --test tools\quality\mobile-v1-release-evidence-bundle-index-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:release-evidence-bundle-index` passed, `86` checks.
  - `pnpm run check:mobile-v1:operator-proof-request` passed, `76` checks.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `121` checks.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks.
  - `pnpm run check:mobile-v1:native-screen-bridge` passed, `1115` checks.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
- Remaining release status:
  - repo-owned release evidence wording/gates for this slice are clean and enforced;
  - production release remains not ready until real OIDC/device/WHEP/push/storage/pilot/UAT/observability/canary evidence is supplied, captured, and validated in the final live manifest.
## 2026-07-09 Mobile Final Manifest Safe-Ref Hardening Slice

- Continued the active Mobile v1 release goal by hardening the final release evidence manifest validator after finding the same safe-ref prefix-smuggling class fixed in the operator-input template.
- Updated `tools/quality/mobile-v1-release-evidence-finalizer.mjs` so final manifest refs must use `artifact:artifacts/mobile-v1/`, `evidence://mobile-v1/`, or `ticket://mobile-v1/` with a concrete non-empty suffix, and must reject embedded URL schemes, path traversal, Windows separators, and forbidden evidence content in the suffix.
- Updated `docs/mobile-v1/release-evidence-manifest-contract.md` and its checker so the operator-facing contract matches the stricter finalizer.
- Added finalizer regression tests for smuggled direct URL refs, bare safe-ref prefixes, and broad non-mobile ticket refs.
- Cleaned duplicated tracker review notes from the previous operator-input slice; one copy remains in the current slice only.
- Verification:
  - `node --test tools\quality\mobile-v1-release-evidence-finalizer.test.mjs` passed, `4` tests.
  - `pnpm run check:mobile-v1:release-evidence-finalizer` passed, `38` checks.
  - `pnpm run check:mobile-v1:release-evidence-manifest-contract` passed, `72` checks.
  - `pnpm run check:mobile-v1:release-manifest-template` passed, `31` checks.
  - `node --test tools\quality\mobile-v1-release-manifest-template.test.mjs tools\quality\mobile-v1-release-evidence-manifest-contract-check.test.mjs tools\quality\mobile-v1-release-readiness-local-check.test.mjs` passed, `4` tests.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `121` checks.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks.
- Remaining release status:
  - final release manifest validation is stricter and still holds release by default;
  - production release remains not ready until real OIDC/device/WHEP/push/storage/pilot/UAT/observability/canary evidence is supplied, captured, and validated in the final live manifest.
## 2026-07-09 Mobile Operator Input Manifest Template Slice

- Continued the active Mobile v1 release goal by turning the remaining operator-owned external proof blockers into a machine-readable, safe-ref-only intake template.
- Added `tools/quality/mobile-v1-operator-inputs-template.mjs` plus tests. The template stays `template-only`, keeps release `decision: hold`, and accepts only `ticket://mobile-v1/`, `evidence://mobile-v1/`, and `artifact:artifacts/mobile-v1/` references.
- Generated the safe scaffold at `artifacts/mobile-v1/operator-inputs/operator-inputs.template.json`; a future filled manifest must validate at `artifacts/mobile-v1/operator-inputs/operator-inputs.json` before live proof starts.
- Wired the new gate through `package.json`, `operator-proof-request.md`, `live-proof-preflight.md`, `external-proof-inputs.md`, `release-gates.md`, `mobile-release-readiness.md`, `final-integration-audit.md`, and the release-readiness/operator/preflight checkers.
- Independent review found and fixed three validator hardening gaps: embedded direct URL schemes after safe prefixes, bare safe-ref prefixes, and sensitive content hidden under `templateNotice`.
- Verification:
  - `node --test tools\quality\mobile-v1-operator-inputs-template.test.mjs` passed, `5` tests, including rejection of smuggled direct URLs, bare safe-ref prefixes, and sensitive content added under `templateNotice`.
  - `node --test tools\quality\mobile-v1-operator-proof-request-check.test.mjs` passed, `1` test.
  - `node --test tools\quality\mobile-v1-live-proof-preflight-check.test.mjs` passed, `1` test.
  - `node --test tools\quality\mobile-v1-release-readiness-local-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:operator-inputs-template` passed, `64` checks.
  - `pnpm run check:mobile-v1:operator-proof-request` passed, `76` checks.
  - `pnpm run check:mobile-v1:live-proof-preflight` passed, `90` checks.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `121` checks.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks.
- Remaining release status:
  - repo-owned local gates for the operator-intake shape are now enforced;
  - production release remains not ready until real OIDC/device/WHEP/push/storage/pilot/UAT/observability/canary evidence is supplied, captured, and validated in the final live manifest.
# Veyviz Mobile v1 Execution Tracker

## Objective

Deliver a production-safe native mobile integration through isolated `/api/mobile/v1` Mobile BFF endpoints without changing existing web route behavior, response shapes, permissions, sorting, or runtime behavior.

## Current Status

| Pack | Status | Evidence | Notes |
| --- | --- | --- | --- |
| 00 Repo audit and web freeze | Complete for this slice | This tracker plus `web-regression-baseline.md`, `risk-register.md`, `open-questions.md`, `release-gates.md` | Safety artifacts created before further feature work. |
| 01 Mobile API foundation | Complete for this slice | `mobile-api-foundation.ts`, `mobile-feature-flags.service.ts`, app config endpoint, focused tests | Envelope, feature flags, app config, cache/error helpers are isolated to the mobile package. |
| 02 Additive DB/schema/model support | Complete for local schema foundation | Existing `mobile_sessions`, `mobile_devices`, `mobile_notifications`, `mobile_recording_export_jobs`, `mobile_user_preferences`, `mobile_user_pins`, and `mobile_idempotency_keys` topology models are present; `check:mobile-v1:schema-foundation` pins indexes, module registration, Mobile BFF preference/pin routes, topology RPC wiring, and native preference/pin ports | Runtime preference/pin APIs are additive under `/api/mobile/v1` and do not change web behavior. |
| 03 Mobile priority scoring | Complete for this slice | `MobilePriorityService` and tests | Deterministic scoring primitive exists; no web camera sorting changed. |
| 04 Mobile camera grouping | Complete for this slice | `GET /api/mobile/v1/live/groups`, `MobileCameraGroupsService`, focused tests | Stable site/floor/zone/camera groups plus dynamic Needs Attention rail; no web sorting changed. |
| 05 Mobile dashboard composer | Complete for this slice | `MobileDashboardComposerService`, focused tests | Compact situation-first sections now back `/dashboard` and `/dashboard/summary`; no web dashboard shape changed. |
| 06 Live/camera and stream token | Partial | Read facades exist; stream-token now issues a short-lived signed mobile handoff when enabled; API Gateway now exposes authenticated mobile WHEP proxy routes for offer, session patch, and cleanup | Release blocker remains for real iOS/Android playback proof, data-backed denied-path/audit matrix, and canary gating. |
| 07 Alerts and acknowledge | Partial | Alert list/detail facade exists; idempotent acknowledge now routes through scoped alerts-service backend | Local alert permission/idempotency/resource-mismatch/mutation-audit coverage exists; live data-backed alert-scope audit readback remains pending before release readiness. |
| 08 Recordings/export | Partial | Recording read facade exists; export can create an idempotent topology-backed queued job when `MOBILE_RECORDING_EXPORT_ENABLED` is on; export status now reads an owner-scoped topology job through `GET /api/mobile/v1/recordings/:id/exports/:jobId`; completed jobs can issue a short-lived `/download-token` and stream bytes through `/download` with bearer auth plus `x-veyviz-mobile-export-download-token`; topology now has internal claim/complete/fail lifecycle RPCs; recordings-service has a disabled-by-default export worker that completes copy-only MP4 exports to private tenant-scoped storage and has a guarded watermark/transcode path behind `MOBILE_RECORDING_EXPORT_WATERMARK_ENABLED=true` and `FFMPEG_PATH` | Local recording/export denied-path and media-negative coverage is pinned; remaining blockers are real watermark/transcode canary proof, external storage config proof, native filesystem/share proof, live data-backed audit readback, and canary gating. |
| 09 LNPR/occupancy/operations | Partial | LNPR read facade and mobile triage are now gated by `MOBILE_LNPR_ENABLED`; occupancy summary and operations analytics overview exist; optional hot/cold-zone and trends sections are independently permission-gated | Release blocker remains for full permission/audit matrix and real tenant load verification. |
| 10 Auth/session/device/profile/config | Partial | Auth/session/device scaffolding exists | App config and feature gates being added. |
| 11 Web regression harness | Partial | `web-regression-baseline.md`, `check:mobile-v1:web-nonregression`, local 2026-07-09 web build/middleware/API bundle proof | Local source/doc/spec isolation gate and local focused proof pass; must still rerun web build and focused regression immediately before canary/release claims. |
| 12 Notifications/push | Partial | Device register/list plus principal-scoped notification inbox/read/resolve exist; push registration now stores HMAC token hashes plus encrypted push tokens; topology exposes notification-scoped internal push recipients plus push delivery request/claim/complete/fail lifecycle; API Gateway has a dry-run fanout planner, injected-sender processing path, disabled-by-default push delivery worker loop, and disabled-by-default FCM/APNs provider sender boundary that maps recipients to FCM/APNs provider requests and decrypts only inside the sender boundary; `check:mobile-v1:push-provider-readiness` covers local readiness only | Remaining blocker is live provider configuration, test-device token path, push tap, revoked-device, and canary proof. Parked user-owned inputs remain FCM/APNs config, test-device access/token path, and live canary window. |
| 13 Native client/offline | Partial | `apps/mobile/src/services/mobileApiClient.ts`, `veyvizPorts.ts`, `mobileScreenState.ts`, `mobileSessionRuntime.ts`, `mobileDeviceIdentity.ts`, and `mobilePkceAuthRuntime.ts` exist; mobile contract tests prove `/api/mobile/v1` scoping, preference/pin ports, site-selection preference state, live camera pin state, direct/encoded web-platform API rejection, raw/encoded/over-encoded traversal rejection, deny-by-default offline persistence, Mobile BFF-only port URLs, SecureStore-backed session persistence, refresh-failure cleanup, logout cleanup, cache allowlisting, SecureStore-backed per-install device id, and native PKCE code exchange request shape | Needs real device auth smoke and runtime verification against configured OIDC. |
| 14 Native screens/UX order | Partial | Stitch preview assets exist; typed native ports map approved use cases to `/api/mobile/v1`; WebView bridge messages now require current screen id, registered action key, and nonce before navigation; sign-in action now dispatches native PKCE instead of preview MFA navigation; `mobileScreenState.ts` now injects sanitized native-owned screen state for dashboard, live, alerts, LNPR, recordings, notifications, profile, and site selection; `check:mobile-v1:native-screen-bridge` proves A02 entry, five phase-1 tab roots, phase-2 admin/reference blocks, nonce-bound action bridge injection, sanitized screen-state injection, and key screen-to-Mobile-BFF resource mapping | Device/browser verification still needs to prove exact screens consume injected state correctly; release remains blocked on real device smoke. |
| 15 Media playback | Partial | Native media handoff runtime and exact Stitch media/export taps now call native actions; live WHEP proxying now runs through `/api/mobile/v1/cameras/:id/whep`; native WHEP session runtime can POST offers, PATCH session fragments, and DELETE cleanup through the Mobile BFF while keeping stream tokens in native memory; recording playback now requests a short-lived Mobile BFF playback token and the gateway exposes an authenticated `/api/mobile/v1/recordings/:id/playback/clip` proxy wrapper; completed export download now uses a native-only token handoff, injectable downloader boundary, and injectable Expo Sharing boundary; contract tests plus `check:mobile-v1:native-media-boundary` prove stream-token, recording playback, export download, and local share/open file URIs stay out of WebView/persistent state, export starts through the Mobile BFF job flow, export status polls only the Mobile BFF, and raw stream/storage refs are rejected | Real iOS/Android WebRTC peer adapter selection/proof, real watermark/transcode canary proof, real native share-sheet proof, real device playback, data-backed denied-path audit matrix, and canary proof remain release blockers. |
| 16 Security/permissions | Partial | `check:mobile-v1:security-audit-matrix`, `check:mobile-v1:endpoint-audit-coverage`, `check:mobile-v1:endpoint-live-evidence-plan`, `endpoint-e2e-audit-matrix.md`, `endpoint-live-evidence-plan.md`, security explorer findings plus focused auth/flag/cache/serializer tests, `mobile-security-matrix.spec.ts`, `mobile-runtime-guard-matrix.spec.ts`, `mobile-http-guard-matrix.spec.ts`, resource-mismatch specs, `audit-redaction.spec.ts`, and production `SecurityAuditInterceptor` HTTP coverage | Tenant mismatch, mobile flag blockers, sensitive-read no-store metadata, notification-read scrubbing, analytics response minimization, admin full-plate drift, route metadata drift checks, representative guard-chain denials, HTTP mobile envelope/tenant-allowlist denial, preference/pin HTTP guard and mutation audit redaction, Mobile BFF returned-resource mismatch checks, export permission-scope separation, plate/private-stream audit redaction, HTTP mutation audit context redaction, route-complete protected mutation audit fixture coverage, and live evidence intake checklist are fixed/proven under the local matrix; real data-backed resource-scope/audit e2e execution and audit readback remain pending. |
| 17 Performance/load | Partial | `check:mobile-v1:local-performance-safety`, `check:mobile-v1:load-evidence-plan`, `performance-report.md`, `load-evidence-plan.md` | Repo-owned source/contract boundedness gate and executable load evidence plan exist for dashboard/live/alerts/recordings/LNPR/notifications/analytics; real pilot-volume load proof remains blocked on external inputs. |
| 18 Release/UAT/canary | Partial | `check:mobile-v1:release-readiness-local`, `check:mobile-v1:release-evidence-index`, `check:mobile-v1:release-evidence-finalizer`, `check:mobile-v1:release-evidence-bundle-index`, `check:mobile-v1:release-manifest-template`, `check:mobile-v1:release-evidence-manifest-contract`, `check:mobile-v1:operator-inputs-template`, `check:mobile-v1:operator-proof-request`, `check:mobile-v1:live-proof-preflight`, `check:mobile-v1:canary-evidence-plan`, `check:mobile-v1:uat-evidence-plan`, `check:mobile-v1:observability-evidence-plan`, `check:mobile-v1:native-media-boundary`, `check:mobile-v1:endpoint-live-evidence-plan`, `check:mobile-v1:push-provider-readiness`, `check:mobile-v1:schema-foundation`, `check:mobile-v1:native-screen-bridge`, `release-gates.md`, `release-evidence-index.md`, `release-evidence-finalization.md`, `release-evidence-bundle-index.md`, `release-evidence-manifest-contract.md`, `mobile-v1-release-manifest-template.mjs`, `operator-proof-request.md`, `mobile-v1-operator-inputs-template.mjs`, `artifacts/mobile-v1/operator-inputs/operator-inputs.template.json`, `live-proof-preflight.md`, `uat-scripts.md`, `uat-evidence-plan.md`, `canary-rollback-plan.md`, `canary-evidence-plan.md`, `observability-evidence-plan.md`, `external-proof-inputs.md` | Local release/UAT/canary/rollback artifacts, endpoint/load/UAT/observability/canary evidence intake, operator-owned proof request packet, live proof preflight, release DoD mapping, redacted evidence bundle mapping, held manifest template generation, final manifest contract, and final manifest validation, and flag controls are checked; real UAT/canary execution remains blocked on parked external inputs. |

## 2026-07-09 Mobile Release Wording Drift Cleanup Slice

- Continued the active Mobile v1 goal by removing stale release wording that still described local denied-path/audit/media-negative coverage as missing after the latest security slices.
- Updated `docs/mobile-release-readiness.md` so alert acknowledge, LNPR triage, occupancy/operations summaries, recording export/download, and WHEP proxying distinguish local source/test coverage from still-required live data-backed audit readback, device/provider proof, storage canary proof, load proof, and canary evidence.
- Updated `docs/mobile-v1/final-integration-audit.md` and its checker to require the final not-ready audit to mention the new local security proof: notification deep-link denied paths, WHEP upstream header stripping, tenant/camera-bound WHEP session location checks, playback/export token-confusion denials, exact export job/recording binding, and private-storage failure scrubbing.
- Updated `docs/mobile-v1/execution-tracker.md` and `docs/mobile-v1/risk-register.md` to remove stale ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦ÃƒÂ¢Ã¢â€šÂ¬Ã…â€œfull denied-path/audit matrix pendingÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â wording where local coverage is now pinned.
- Verification:
  - `node --test tools\quality\mobile-v1-final-integration-audit-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `115` checks.
  - `pnpm run check:mobile-v1:endpoint-audit-coverage` passed, `90` checks.
  - `git diff --check -- docs/mobile-release-readiness.md docs/mobile-v1/final-integration-audit.md docs/mobile-v1/execution-tracker.md docs/mobile-v1/risk-register.md tools/quality/mobile-v1-final-integration-audit-check.mjs tools/quality/mobile-v1-final-integration-audit-check.test.mjs context/CURRENT_TASK.md` passed with only the known CRLF warning for `context/CURRENT_TASK.md`.
- Remaining release status:
  - local docs now distinguish repo-owned proof from external/live proof more accurately;
  - production release remains not ready until real OIDC/device/WHEP/push/storage/pilot/UAT/observability/canary evidence are supplied and verified.
## 2026-07-09 Mobile Notification And Media Negative-Case Hardening Slice

- Continued Pack 16 security hardening for Mobile BFF notification and media handoff denied paths.
- Added notification deep-link denied-path coverage in `mobile-devices.service.spec.ts` for:
  - invisible alert/camera/recording/LNPR resources;
  - malformed deep-link targets with missing type/id;
  - unknown resource types;
  - permission recheck exceptions.
- Added WHEP media handoff negative coverage in `mobile-whep-proxy.service.spec.ts` and tightened service behavior so:
  - mobile `Authorization`, `Cookie`, `Host`, forwarded-host, and stream-token headers are not forwarded to MediaMTX;
  - same-origin upstream `Location` headers are rewritten only when they match the issued tenant and camera path.
- Added recording playback negative coverage in `mobile-recording-playback.service.spec.ts` for malformed/tampered/wrong-audience playback tokens and unsafe recording ids that must not reach recording/media services.
- Added export download negative coverage in `mobile-recording-exports.service.spec.ts` and tightened service behavior so completed export streams require exact returned `{ jobId, recordingId }` binding before private storage reads; storage permission/not-found failures map to generic not-found.
- `check:mobile-v1:endpoint-audit-coverage` now pins these notification and media negative cases and passes `90` checks.
- Verification:
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-devices.service.spec.ts --runInBand` passed, `22` tests.
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-whep-proxy.service.spec.ts --runInBand` passed, `11` tests.
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-recording-playback.service.spec.ts --runInBand` passed, `6` tests.
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-recording-exports.service.spec.ts --runInBand` passed, `16` tests.
  - `node --test tools\quality\mobile-v1-endpoint-audit-coverage-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:endpoint-audit-coverage` passed, `90` checks.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm run check:mobile-v1:security-audit-matrix` passed, `20` suites / `381` tests.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `115` checks.
- Remaining release status:
  - no Codex-addable in-tree gaps are currently listed in `docs/mobile-v1/risk-register.md`;
  - production release remains not ready until real OIDC/device/WHEP/push/storage/pilot/UAT/observability/canary evidence are supplied and verified.
## 2026-07-09 Mobile Route-Complete Mutation Audit Coverage Slice

- Continued Pack 16 security hardening for the isolated `/api/mobile/v1` Mobile BFF without changing existing web routes or Stitch screen assets.
- Extended `mobile-http-guard-matrix.spec.ts` so the redacted HTTP mutation audit fixture now covers every protected `POST`, `PATCH`, and `DELETE` Mobile BFF route in the current fixture, including:
  - `POST /api/mobile/v1/auth/logout`
  - `POST /api/mobile/v1/auth/logout-all`
  - `DELETE /api/mobile/v1/devices/:deviceId`
  - `POST /api/mobile/v1/cameras/:id/whep`
  - `PATCH /api/mobile/v1/cameras/:id/whep/sessions/:sessionId`
  - `DELETE /api/mobile/v1/cameras/:id/whep/sessions/:sessionId`
- Hardened `check:mobile-v1:endpoint-audit-coverage` so every protected mutation route in the HTTP matrix must have a matching mutation-audit fixture.
- Updated `endpoint-e2e-audit-matrix.md` and `risk-register.md` to distinguish locally mitigated route-complete mutation audit coverage from still-open live/data-backed audit readback.
- Verification:
  - `node --test tools\quality\mobile-v1-endpoint-audit-coverage-check.test.mjs` passed, `3` tests.
  - `pnpm run check:mobile-v1:endpoint-audit-coverage` passed, `91` checks.
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-http-guard-matrix.spec.ts --runInBand` passed, `149` tests.
  - `pnpm run check:mobile-v1:security-audit-matrix` passed, `20` suites / `381` tests; log: `logs/mobile-v1-security-audit-matrix-20260710.log`.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `124` checks; log: `logs/mobile-v1-release-readiness-local-20260710.log`.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks; log: `logs/mobile-v1-final-integration-audit-20260710.log`.
- Remaining release status:
  - local route-complete mutation audit coverage is now pinned by source gate;
  - production release remains not ready until real data-backed endpoint/audit readback, OIDC/device/WHEP/push/storage/pilot/UAT/observability/canary evidence are supplied and verified.
## 2026-07-09 Mobile Exact Stitch Screen Proof Crosswalk Slice

- Strengthened the exact-screen evidence path after the visual mismatch concern.
- `tools/mobile/import-stitch-assets.mjs` and `tools/mobile/import-additional-screens.mjs` now write SHA-256 hashes into generated asset manifests.
- Re-imported:
  - `C:\Users\rahul\Downloads\stitch_screen_upload_manager.zip` -> `82` Stitch asset files.
  - `C:\Users\rahul\Downloads\additional_screens.zip` -> `13` additional screen files.
- Fixed the additional-screens importer to avoid deleting/replacing the watched destination directory on Windows; it now syncs files against the previous manifest so Next dev-server file handles do not cause `EPERM` during import.
- `artifacts/screens/android-emulator/native-phase1-manifest.md` now provides a hash-backed crosswalk from phase-1 screen -> registry source path -> byte count -> SHA-256 -> loaded URL -> native screenshot -> UI hierarchy.
- `check:mobile-v1:native-screen-bridge` now verifies generated manifest source ZIPs, manifest hashes, registered asset file existence, on-disk byte sizes, SHA-256 matches, Android proof manifest references, and screenshot file presence in addition to the existing bridge/sanitization checks.
- `check:mobile-v1:final-integration-audit` now requires the final audit to state that Android screen proof is hash-backed to exact Stitch assets.
- Verification:
  - `node --test tools\quality\mobile-v1-native-screen-bridge-check.test.mjs tools\quality\mobile-v1-final-integration-audit-check.test.mjs` passed, `2` tests.
  - `pnpm run check:mobile-v1:native-screen-bridge` passed, `1115` checks.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `31` checks.
- Remaining release status:
  - local exact-screen proof is stronger and easier to audit;
  - production release remains not ready until live OIDC, full Android auth/media/push/export proof, iOS proof, real WHEP, push provider canary, storage/export canary, pilot load, UAT, observability, rollback, and canary evidence are supplied and verified.
## Verification Run 2026-07-09 Mobile Dashboard Notification Summary Slice

- Replaced the mobile dashboard's hardcoded notification `backend_pending` summary with a bounded unread notification read through `MobileDevicesService.listNotifications` using `{ limit: 25, unreadOnly: true }`.
- Notification visibility/resource permission rechecks remain centralized in the notification service.
- Notification read failures degrade into `notifications_unavailable` warnings and `status: unavailable` while the rest of the dashboard remains partial but usable.
- Updated `check:mobile-v1:local-performance-safety` to pin the bounded notification dashboard read and prevent regression to hardcoded `backend_pending`.
- Verification:
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-dashboard-composer.service.spec.ts src/api/mobile/mobile-devices.service.spec.ts --runInBand` passed, `2` suites / `18` tests.
  - `node --test tools\quality\mobile-v1-local-performance-safety-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:local-performance-safety` passed, `57` checks.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `115` checks.
- Release interpretation: the dashboard is less placeholder-driven locally, but live notification provider/canary proof remains required before release.
## Verification Run 2026-07-09 Mobile Binary Media Stream Throttle Slice

- Added route-specific throttles to the heavy binary media stream endpoints `recordingPlaybackClip` and `recordingExportDownload`, in addition to the existing playback/export token throttles.
- The limiter runs before feature flags and before playback/export media service calls, so exhausted buckets stop stream work early.
- Updated `check:mobile-v1:local-performance-safety` to pin the streaming route buckets and before-service ordering.
- Verification:
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-operations.controller.spec.ts --runInBand` passed, `1` suite / `23` tests.
  - `node --test tools\quality\mobile-v1-local-performance-safety-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:local-performance-safety` passed, `54` checks.
  - `pnpm --filter @veyviz/api-gateway build` passed.
- Release interpretation: this closes another local media abuse-resistance gap, while real media/device/storage/canary evidence remains required before release.
## Verification Run 2026-07-09 Mobile WHEP Payload Cap And Audit Consistency Slice

- Reconciled final-audit Android/iOS proof wording and tightened the final-audit checker so stale Android no-device wording fails after emulator proof exists.
- Added bounded Mobile WHEP proxy body handling: `64 KiB` default request/response caps, `1 MiB` absolute max, client oversize HTTP `413` with `MOBILE_VALIDATION_FAILED`, upstream oversize HTTP `502` with `MOBILE_UPSTREAM_UNAVAILABLE`, and incremental stream-size enforcement.
- Updated `check:mobile-v1:local-performance-safety` to pin WHEP cap constants and capped request/upstream read paths.
- Verification:
  - `node --test tools\quality\mobile-v1-final-integration-audit-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `30` checks.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `115` checks.
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-whep-proxy.service.spec.ts src/api/mobile/mobile-operations.controller.spec.ts --runInBand` passed, `2` suites / `30` tests.
  - `node --test tools\quality\mobile-v1-local-performance-safety-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:local-performance-safety` passed, `50` checks.
  - `pnpm --filter @veyviz/api-gateway build` passed.
- Release interpretation: this closes another local security/performance gap, but live media/device/provider/load/UAT/canary evidence remains required before release.
## Verification Run 2026-07-09 Mobile Route-Specific Rate Limit Hardening Slice

- Continued Packs 16 and 17 by adding route-specific throttling to sensitive/heavy Mobile BFF operations only.
- `MobileRouteRateLimiter` now produces the standard mobile `MOBILE_RATE_LIMITED` error envelope with HTTP 429 and `retryAfterSeconds` metadata.
- Protected routes now include auth login/refresh/logout/logout-all, alert acknowledge, stream-token, WHEP proxy, recording playback token, recording export request, export download-token, and LNPR triage. Buckets key on trusted route/principal/source-IP context, ignore attacker-controlled body/path IDs, and prune bounded in-memory state.
- Focused tests prove repeated login and stream-token requests are rejected before reaching auth/stream services once the route bucket is exhausted.
- Verification:
  - `pnpm --filter @veyviz/api-gateway exec jest src/api/mobile/mobile-api-foundation.spec.ts src/api/mobile/mobile-auth.controller.spec.ts src/api/mobile/mobile-operations.controller.spec.ts --runInBand` passed, `3` suites / `31` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `node --test tools\quality\mobile-v1-local-performance-safety-check.test.mjs` passed, `1` test.
  - `pnpm run check:mobile-v1:local-performance-safety` passed, `45` checks.
- Release interpretation: this closes a repo-owned local rate-limit hardening gap, but live pilot-volume load proof and production canary evidence remain required before release.
## Verification Run 2026-07-09 Local Web Non-Regression Proof Slice

- Continued Pack 11 with local proof only; this does not replace the final canary-time web regression rerun.
- Verified imported mobile preview/public-path isolation and normal protected web route behavior through the web non-regression gate and middleware spec.
- Verified the current web app still builds after mobile changes.
- Verified API Gateway route-bundle isolation still keeps mobile controllers in the mobile bundle.
- Verification:
  - `pnpm run check:mobile-v1:web-nonregression` passed, `39` checks.
  - `node --test tools\quality\mobile-v1-web-nonregression-check.test.mjs tools\quality\mobile-v1-release-readiness-local-check.test.mjs` passed, `2` tests.
  - `pnpm --filter @veyviz/web build` passed. Known local warnings: `next-intl` dynamic import cache warning, Node `url.parse()` deprecation warnings, and local `[auth-redis] connection unavailable` messages during static generation.
  - `pnpm --filter @veyviz/web exec jest middleware.spec.ts --runInBand` passed, `1` suite / `8` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/topology build` passed.
  - `pnpm --filter @veyviz/api-gateway exec jest api-domain.module.spec.ts --runInBand` passed, `1` suite / `5` tests.
- Remaining release requirement: rerun the web build/focused regression suite immediately before canary, because local proof can go stale as code changes.
## Verification Run 2026-07-08 Mobile HTTP Guard Envelope Slice

## Verification Run 2026-07-08 Recording Export Worker Slice

- Continued Pack 08. The full mobile release is still not complete or release-ready.
- Added topology-owned export lifecycle RPCs:
  - `mobile.recording-export.claim`;
  - `mobile.recording-export.complete`;
  - `mobile.recording-export.fail`.
- Extended `mobile_recording_export_jobs` with worker-safe lifecycle fields: attempt count, max attempts, retry-after, lease-until, worker id, started/failed timestamps.
- Added `RecordingExportWorkerService` in recordings-service:
  - disabled by default through `MOBILE_RECORDING_EXPORT_WORKER_ENABLED=false`;
  - claims one queued/stale job at a time through topology;
  - completes only copy-only MP4 jobs with `includeWatermark: false`;
  - writes exports to `tenants/{tenantId}/recording-exports/{recordingId}/{jobId}.mp4`;
  - keeps watermark jobs fail-closed with `watermark_backend_pending` unless the guarded ffmpeg path is explicitly enabled;
  - uses configured export bucket allowlist and internal service token.
- Added `StorageService.copyObject` for private server-side GCS copy.
- Verification:
  - `pnpm --filter @veyviz/topology run test -- mobile-sessions.service.spec.ts --runInBand` passed, `1` suite / `13` tests.
  - `pnpm --filter @veyviz/recordings test -- recording-export-worker.service.spec.ts recordings.service.spec.ts --runInBand` passed, `2` suites / `15` tests.
  - `pnpm --filter @veyviz/api-gateway exec jest mobile-recording-exports.service.spec.ts --runInBand` passed, `1` suite / `10` tests.
  - `pnpm run contracts:catalog` regenerated the internal RPC catalog with `253` commands.
  - `pnpm --filter @veyviz/data-authority build` passed; required because recordings build depends on its local `dist`.
  - `pnpm --filter @veyviz/topology build` passed.
  - `pnpm --filter @veyviz/recordings build` passed after the local dependency build.
- Remaining gap:
  - Copy-only export processing and a guarded watermark/transcode path now exist. Real ffmpeg/storage canary, native file/share proof, endpoint e2e/audit matrix, real device smoke, and rollout proof remain blockers.

## Verification Run 2026-07-08 Recording Export Completed Download Handoff Slice

- Continued Packs 08 and 15. The full mobile release is still not complete or release-ready.
- Added completed export download handoff:
  - `POST /api/mobile/v1/recordings/:id/exports/:jobId/download-token`;
  - `GET /api/mobile/v1/recordings/:id/exports/:jobId/download`;
  - both guarded by `recording.signed_urls.export` and `Cache-Control: no-store`.
- Added topology RPC `mobile.recording-export.download` and `MobileSessionsService.getRecordingExportDownload`:
  - owner-scoped by tenant, principal, recording id, and job id;
  - returns `exportObjectRef` only to the internal gateway RPC and only when the job is `completed`;
  - audits allow/deny decisions without exposing object refs to mobile JSON.
- Extended `MobileRecordingExportsService`:
  - issues short-lived HMAC export-download tokens after recording re-authorization, owner-scoped completed status, expiry check, and private object presence;
  - streams completed export bytes through `StorageService.createReadStream`;
  - requires bearer auth plus `x-veyviz-mobile-export-download-token`;
  - validates token tenant/subject/recording/job claims, configured bucket allowlist, tenant-scoped object key, and range reads;
  - returns private `no-store` attachment headers and never returns signed URLs, bucket/object refs, `/api/media`, `/web-api`, or storage paths in JSON.
- Updated native app boundary:
  - `veyvizPorts.requestRecordingExportDownloadToken` calls only `/api/mobile/v1/recordings/:id/exports/:jobId/download-token`;
  - `NativeMobileMediaHandoffRuntime.downloadCompletedRecordingExport` requires a configured native downloader, rechecks status, requests the token only for `completed` jobs, keeps the token method-local, and returns only scrubbed download metadata;
  - `g09-export-complete-share` now dispatches native `recording.downloadExport` instead of plain navigation.
- Verification:
  - `pnpm --filter @veyviz/topology run test -- mobile-sessions.service.spec.ts --runInBand` passed, `1` suite / `10` tests.
  - `pnpm --filter @veyviz/mobile test` passed, `55` Node contract tests plus `tsc --noEmit`.
  - `pnpm --filter @veyviz/api-gateway exec jest mobile-recording-exports.service.spec.ts mobile-operations.controller.spec.ts mobile-http-guard-matrix.spec.ts mobile-runtime-guard-matrix.spec.ts mobile-security-matrix.spec.ts --runInBand` passed, `5` suites / `195` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/topology build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `pnpm run contracts:catalog` regenerated the internal RPC catalog.
  - `git diff --check` passed with only LF-to-CRLF warnings.
- Remaining gap:
  - This proves safe completed export handoff for jobs that already have private storage output. It proves worker claim/copy/private-object completion for non-watermarked MP4 jobs; it does not prove guarded watermark/transcode canary execution, real storage canary, native file/share, or device/canary proof.

## Verification Run 2026-07-08 Native Live WHEP Session Boundary Slice

- Continued Pack 15. The full mobile release is still not complete or release-ready.
- Added `apps/mobile/src/services/mobileWhepSessionRuntime.ts`:
  - starts live WHEP sessions through `POST /api/mobile/v1/cameras/:id/whep` with `application/sdp`;
  - sends bearer auth and native-owned `x-veyviz-stream-token`;
  - accepts only Mobile BFF session `Location` headers and rejects MediaMTX/upstream locations;
  - supports `PATCH` and `DELETE` against `/api/mobile/v1/cameras/:id/whep/sessions/:sessionId`;
  - fails closed with `MOBILE_ACTION_BACKEND_PENDING` when no native WebRTC peer adapter exists.
- Wired the WHEP runtime into `NativeMobileMediaHandoffRuntime` and `App.tsx`; WHEP session ids stay native-memory-only and are not exposed to WebView state.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `52` Node contract tests plus `tsc --noEmit`.
- Remaining gap:
  - This proves native protocol handoff and safe state containment. It does not prove real iOS/Android camera playback because the repo still needs a concrete native WebRTC peer adapter/library and device smoke evidence.

## Verification Run 2026-07-08 Mobile Live WHEP Proxy Slice

- Continued Pack 15. The full mobile release is still not complete or release-ready.
- Added Mobile BFF live WHEP proxy routes:
  - `POST /api/mobile/v1/cameras/:id/whep`;
  - `PATCH /api/mobile/v1/cameras/:id/whep/sessions/:sessionId`;
  - `DELETE /api/mobile/v1/cameras/:id/whep/sessions/:sessionId`.
- Added `MobileWhepProxyService`:
  - verifies `x-veyviz-stream-token` with the same mobile stream-token secret;
  - binds token claims to authenticated subject, tenant, and route camera id;
  - calls `LiveService.issueRtspReadAccess` internally to mint fresh MediaMTX read tickets;
  - forwards SDP traffic to MediaMTX and rewrites upstream session `Location` headers back to `/api/mobile/v1`;
  - strips sensitive query params and never returns RTSP URLs, MediaMTX hosts, usernames, passwords, ticket paths, or upstream JWTs.
- Stream-token responses now report `playbackStatus: "ready"` while still avoiding URL/path-shaped response fields.
- Verification:
  - `pnpm exec jest mobile-stream-token.service.spec.ts mobile-whep-proxy.service.spec.ts mobile-operations.controller.spec.ts mobile-http-guard-matrix.spec.ts mobile-runtime-guard-matrix.spec.ts mobile-security-matrix.spec.ts api-domain.module.spec.ts --runInBand` passed, `7` suites / `186` tests.
- Remaining gap:
  - This proves the Mobile BFF proxy contract and guard matrix. It does not prove real iOS/Android media playback, data-backed endpoint e2e/audit coverage, canary, UAT, or rollback.

## Verification Run 2026-07-08 Recording Export Status / Progress Slice

- Continued Packs 08 and 15. The full mobile release is still not complete or release-ready.
- Added `GET /api/mobile/v1/recordings/:id/exports/:jobId`:
  - guarded by `recording.signed_urls.export`;
  - `Cache-Control: no-store`;
  - `MOBILE_RECORDING_EXPORT_ENABLED` gated;
  - re-authorizes the recording through `getMetadataForMobileExport`;
  - reads topology job state through `mobile.recording-export.get`.
- Added `MobileSessionsService.getRecordingExport`, scoped by tenant, principal, recording id, and job id, with sanitized read audit context.
- Native `veyvizPorts` and `NativeMobileMediaHandoffRuntime` can now poll export status and reject any backend response containing storage/media refs.
- `App.tsx` stores only the active export job id/status in memory, injects scrubbed `recording-export` state into G08, shows a small status overlay for the image-only G08 asset, and gates G08 completion until status is `completed`.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `47` Node contract tests plus `tsc --noEmit`.
  - `pnpm exec jest mobile-recording-exports.service.spec.ts mobile-operations.controller.spec.ts mobile-security-matrix.spec.ts --runInBand` passed.
  - `pnpm --filter @veyviz/topology run test -- mobile-sessions.service.spec.ts --runInBand` passed.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/topology build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
- Remaining gap:
  - This proves queue/status polling only. Export worker execution, completed-media handoff, endpoint e2e/audit matrix, real device proof, canary, and rollback remain open.

## Verification Run 2026-07-08 Mobile Recording Playback Handoff Slice

- Continued Pack 15. The full mobile release is still not complete or release-ready.
- Added `MobileRecordingPlaybackService` under `services/api-gateway/src/api/mobile`:
  - issues short-lived HMAC-signed `veyviz-mobile-recording-playback` tokens after `RecordingsService.getMetadataForForensics` re-authorizes the recording;
  - binds token claims to tenant, principal, recording id, optional camera id, `aud: "mobile-recording-playback"`, and `variant: "mp4-proxy"`;
  - rejects expired, tampered, subject-mismatched, tenant-mismatched, and recording-mismatched tokens.
- Added Mobile BFF routes:
  - `POST /api/mobile/v1/recordings/:id/playback-token`, guarded by `recording.files.read` and `Cache-Control: no-store`;
  - `GET /api/mobile/v1/recordings/:id/playback/clip`, guarded by `recording.files.read`, bearer auth, and `x-veyviz-mobile-playback-token`, streaming through the API Gateway media proxy instead of redirecting to `/api/media`.
- Updated native ports/runtime:
  - `veyvizPorts.requestRecordingPlaybackToken` calls only `/api/mobile/v1/recordings/:id/playback-token`;
  - `NativeMobileMediaHandoffRuntime.prepareRecordingPlayback` stores the token only in native in-memory handoff state and exposes only scrubbed playback state to WebView.
- Hardened audit redaction so storage refs, bucket/object keys, `gs://`/S3/GCS refs, private stream transports, and media/playback/stream URL aliases are redacted before audit context persistence.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `47` Node contract tests plus `tsc --noEmit`.
  - `pnpm exec jest audit-redaction.spec.ts mobile-recording-playback.service.spec.ts mobile-operations.controller.spec.ts mobile-http-guard-matrix.spec.ts mobile-runtime-guard-matrix.spec.ts api-domain.module.spec.ts --runInBand` passed, `6` suites / `168` tests.
- Remaining gap:
  - This proves backend token issuance/proxy wrapping and native handoff containment. It does not prove real iOS/Android media playback, real WHEP playback proof, guarded watermark/export canary proof, endpoint e2e/audit matrix, canary, UAT, or rollback.

## Verification Run 2026-07-08 Native Media And Export Action Handoff Slice

- Continued Packs 14-15 native media wiring. The full mobile release is still not complete or release-ready.
- Added `NativeMobileMediaHandoffRuntime.startRecordingExport` so recording export taps use the Mobile BFF job flow with an idempotency key and return only scrubbed export job state.
- Hardened native media handoff validation so raw stream/storage/media URL fields, bucket/object refs, proxy paths, and signed URL variants fail closed before native state is accepted.
- Added safe resource resolution from sanitized screen state:
  - live playback resolves explicit camera ids or camera-row ids from current BFF data;
  - recording playback/export resolves explicit recording ids or recording-row ids from current BFF data;
  - generic site/floor/zone/alert ids are not treated as camera or recording ids.
- Updated exact Stitch action registry and `App.tsx` so:
  - `camera.open-live` and evidence live taps call `media.prepareLivePlayback`;
  - alert/evidence recording taps call `media.prepareRecordingPlayback`;
  - export setup calls `recording.startExport`;
  - clear-cache and sign-out-all use the native session/cache runtime;
  - media/export native actions require ready current screen state from the expected resource family before calling the BFF.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `46` Node contract tests plus `tsc --noEmit`.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `git diff --check` passed with only existing LF-to-CRLF warnings.
- Review fixes:
  - image-only export setup now has a native action hotspot;
  - media/export resource resolution now fails closed unless exactly one safe camera/recording id candidate exists;
  - native media validation now rejects additional proxy/storage key variants before handoff state is accepted.
- Remaining gap:
  - Backend stream-token proxy status was superseded by the later Mobile Live WHEP Proxy Slice.
  - Recording detail still does not provide a playback handoff.
  - Export now has status polling, copy-only worker completion, and safe completed-media handoff; remaining blockers are guarded watermark/transcode canary proof, real storage canary, native file/share proof, and rollout/canary proof.
  - Real device playback, deep links, push fanout, endpoint e2e/security matrix, real tenant load, UAT, canary, and rollback proof remain release blockers.

## Verification Run 2026-07-08 Native Screen State Binding Slice

- Continued Pack 14 native screen/UX wiring. The full mobile release is still not complete or release-ready.
- Added `apps/mobile/src/services/mobileScreenState.ts`:
  - maps exact Stitch screens to Mobile BFF resources;
  - loads BFF data only through native session context;
  - returns signed-out state when no session is stored;
  - sanitizes WebView-exposed data by removing auth/refresh/push/stream tokens, stream/media/playback/signed URLs, bucket/object refs, raw transport strings, and plate-like fields.
- Added `buildScreenStateBridgeScript` in `apps/mobile/src/stitch/screenHost.ts` so exact Stitch HTML can read `window.__VEYVIZ_MOBILE_SCREEN_STATE__` or listen for `veyviz:mobile-screen-state`.
- Updated `apps/mobile/App.tsx` to inject initial loading/static state and then inject loaded sanitized state after the native BFF fetch completes.
- Added `apps/mobile/src/services/mobileScreenState.contract.test.mjs` and extended `apps/mobile/src/stitch/bridgeRuntime.contract.test.mjs`.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `37` Node contract tests plus `tsc --noEmit`.
- Review fixes:
  - fixed stale protected state injection by requiring injected state to match the mounted screen id;
  - broadened WebView-state sanitizer coverage for session ids, PKCE code/verifier fields, generic URL/href/URI keys, signed URL variants, storage paths, object refs, and plate-like text embedded in normal strings;
  - sanitized error messages before WebView exposure and returns a stable generic error when session storage fails.
- RCA:
  - Native ports existed, but exact Stitch screens had no runtime state channel. This made the app navigable but not data-bound. This slice adds a safe one-way state bridge without editing raw Stitch exports or exposing tokens/media handoffs to WebView.
- Remaining gap:
  - Real OIDC/device smoke, platform deep-link verification, browser/device proof that exact screens consume injected state correctly, native media playback/proxy, push fanout, export progress/media delivery, full endpoint e2e matrix, UAT, canary, and rollback proof remain release blockers.

## Verification Run 2026-07-08 Native Session Runtime And Bridge Hardening Slice

## Verification Run 2026-07-08 Native PKCE Auth Handoff Slice

## Verification Run 2026-07-08 Stable Native Device Identity Slice

- Continued Pack 13 native auth/session/device hardening. The full mobile release is still not complete or release-ready.
- Added `apps/mobile/src/services/mobileDeviceIdentity.ts`:
  - creates a `mob_...` per-install device id;
  - stores it through the existing SecureStore-compatible native storage boundary;
  - reuses the stored id across launches;
  - replaces malformed legacy/development ids instead of binding sessions to them;
  - uses Expo AuthSession's crypto-backed `generateHexStringAsync` when a new id is required.
- Updated `apps/mobile/App.tsx` so native PKCE login calls `getOrCreateMobileDeviceInfo` before building the BFF login request. The previous `${Platform.OS}-development-device` fallback is no longer used.
- Updated `apps/mobile/src/services/mobilePkceAuthRuntime.ts` so the redirect URI defaults to `veyviz://auth/callback`, matching the existing Expo app scheme in `apps/mobile/app.json`.
- Removed public device id/platform env typings; native device identity is no longer caller/environment supplied.
- Added `apps/mobile/src/services/mobileDeviceIdentity.contract.test.mjs`.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `29` Node contract tests plus `tsc --noEmit`.
- RCA:
  - The native PKCE handoff used the correct Mobile BFF code exchange, but still passed a development fallback device id when no public env override existed. Mobile sessions need device binding that is stable on the native install and not supplied by public environment config. This slice moves device identity into the secure native storage boundary and aligns the default redirect URI with the app scheme.
- Remaining gap:
  - Real OIDC/device smoke, platform deep-link verification, runtime data/state binding for real screens, native media playback/proxy, push fanout, export progress/media delivery, full endpoint e2e matrix, UAT, canary, and rollback proof remain release blockers.

- Continued Packs 13-14 native auth/screen hardening. The full mobile release is still not complete or release-ready.
- Added `apps/mobile/src/services/mobilePkceAuthRuntime.ts`:
  - uses an injected authorization client so tests do not need a browser;
  - Expo adapter uses `expo-auth-session` with PKCE enabled and `expo-web-browser` transitively through AuthSession;
  - exchanges only `{ code, codeVerifier, redirectUri, tenantId?, device }` through `veyvizPorts.exchangeAuthorizationCode`;
  - saves successful sessions through `NativeMobileSessionRuntime`;
  - clears local auth/cache state on local validation failure, browser/auth failure, or BFF exchange failure.
- Added public Expo env typings for:
  - `EXPO_PUBLIC_MOBILE_OIDC_ISSUER`;
  - `EXPO_PUBLIC_MOBILE_OIDC_CLIENT_ID`;
  - `EXPO_PUBLIC_MOBILE_AUTH_REDIRECT_URI`;
  - optional tenant/device/app metadata hints.
- Extended the WebView bridge with an explicit `native` message type and registered `a02` Sign In as `auth.startPkceLogin`.
- Updated `apps/mobile/App.tsx` so successful native PKCE exchange saves the session and navigates to site selection; auth codes/tokens/verifiers are never sent into WebView props, injected JavaScript, DOM storage, or postMessage payloads.
- Added `apps/mobile/src/services/mobilePkceAuthRuntime.contract.test.mjs`.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `26` Node contract tests plus `tsc --noEmit`.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `git diff --check` passed with only existing LF-to-CRLF warnings.
- RCA:
  - The prior exact-preview sign-in action navigated directly to the preview MFA screen, while the real native session runtime existed separately. That preserved a release blocker: there was no browser PKCE handoff into `/api/mobile/v1/auth/login`. This slice changes sign-in to a native-only action, keeps the old password/MFA preview ports fail-closed, and proves the BFF exchange request contains only the authorization code, PKCE verifier, redirect URI, tenant hint, and device metadata.
- Remaining gap:
  - Real OIDC/device smoke, app scheme configuration, stable device identity, runtime data/state binding for real screens, native media playback/proxy, push fanout, export progress/media delivery, full endpoint e2e matrix, UAT, canary, and rollback proof remain release blockers.
- Review note:
  - `pnpm add expo-auth-session expo-web-browser` further rewrote `pnpm-lock.yaml`; review lockfile churn before commit/PR.
  - Focused read-only review was requested for this PKCE slice but had not returned before this checkpoint.

- Continued Packs 13-14 native client/screen hardening. The full mobile release is still not complete or release-ready.
- Added `apps/mobile/src/services/mobileSessionRuntime.ts`:
  - stores auth/session material through an injected secure storage adapter, with `expo-secure-store` as the Expo adapter;
  - refreshes stored sessions through the existing Mobile BFF refresh port and rotates the stored session on success;
  - clears secure auth, offline metadata cache, and in-memory temporary media handoffs on refresh failure, logout, logout-all, or explicit local clear;
  - keeps temporary media handoffs out of persistent metadata cache;
  - only offline-caches allowlisted metadata resources: `/app/config`, `/me`, and `/sites`.
- Added `apps/mobile/src/stitch/bridgeRuntime.ts` and hardened `App.tsx`/`screenHost.ts`:
  - WebView messages must include the injected nonce, current screen id, and a registered action key;
  - navigation is accepted only when the message target matches the current screen's registered action target;
  - malformed JSON, wrong-screen messages, missing nonce, unknown action keys, and forged targets are ignored.
- Added `expo-secure-store` to `@veyviz/mobile`.
- Added contract tests:
  - `apps/mobile/src/services/mobileSessionRuntime.contract.test.mjs`;
  - `apps/mobile/src/stitch/bridgeRuntime.contract.test.mjs`.
- Used two read-only subagents:
  - native runtime explorer confirmed the smallest safe slice is secure session/cache lifecycle plus validated WebView action dispatch;
  - security explorer confirmed tokens must stay out of WebView/DOM storage, refresh failure must clear auth/cache, and only app config/profile/sites metadata may be cached.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `20` Node contract tests plus `tsc --noEmit`.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `git diff --check` passed with only existing LF-to-CRLF warnings.
- Review loop:
  - Focused read-only review found that disabled bridge messages were accepted for non-disabled no-target actions and thrown refresh/logout ports could skip local cleanup. Both were fixed and covered by regression tests.
  - Bridge nonce creation now uses CSPRNG via `globalThis.crypto.getRandomValues` and fails closed if secure randomness is unavailable.
- RCA:
  - The app had BFF-only ports, but no native session manager and the WebView host trusted arbitrary JSON messages carrying a target screen id. With remote exact Stitch assets, `originWhitelist={['*']}`, and `domStorageEnabled`, the host needed a native-owned action boundary and secure session/cache lifecycle. This slice keeps tokens out of WebView state, proves local cleanup behavior, and rejects forged navigation messages without changing Stitch visuals.
- Remaining gap:
  - PKCE browser/auth-session handoff, runtime data/state binding for real screens, native media playback/proxy, push fanout, export progress/media delivery, device/emulator smoke, real endpoint e2e matrix, UAT, canary, and rollback proof remain release blockers.
- Review note:
  - `pnpm add expo-secure-store` rewrote a large portion of `pnpm-lock.yaml`; review this lockfile churn before commit/PR.

## Verification Run 2026-07-08 Native Mobile BFF Ports Slice

- Continued Packs 13-14 native client integration. The full mobile release is still not complete or release-ready.
- Replaced the throw-only `veyvizPorts.ts` boundary with a typed Mobile BFF facade:
  - PKCE `exchangeAuthorizationCode`, refresh, logout, logout-all;
  - profile, sites, site selection, dashboard;
  - alerts/detail/acknowledge;
  - cameras/live groups/detail/stream-token;
  - recordings/detail/export;
  - LNPR visits/detail/body-based plate history/triage;
  - notifications read/resolve and devices register/list/unregister.
- The legacy exact-preview password and MFA auth ports now fail closed locally with `MOBILE_ACTION_BACKEND_PENDING` and do not call the backend. Native production auth must use the PKCE code exchange flow.
- Follow-up review fixes in this slice:
  - `MobileApiClient` normalizes base URLs ending in `/api`, `/web-api`, or `/api/mobile/v1` back to origin before adding `/api/mobile/v1`.
  - Native dashboard port no longer sends unsupported `siteId` query parameters.
  - LNPR plate-history body filters are now forwarded by the Mobile BFF instead of being silently dropped.
  - LNPR triage native input uses backend-supported `notes`/`approvalNote` fields.
  - stream-token native quality values are aligned to `auto`, `sd`, and `hd`.
- Added `veyvizPorts.contract.test.mjs` and wired the mobile package test script to run both native client contract suites.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `5` Node contract tests plus `tsc --noEmit`.
  - `pnpm exec jest mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-stream-token.service.spec.ts --runInBand` passed, `3` suites / `34` tests.
  - `git diff --check` passed with only existing LF-to-CRLF warnings.
- RCA:
  - The Expo app had a safe `MobileApiClient`, but `veyvizPorts.ts` still threw for every real app use case, so screens had no typed path to the Mobile BFF. Initial review found base URL, dashboard site-query, LNPR filter, triage note, and stream quality drift. This slice creates and aligns that boundary without changing exact Stitch visuals or routing through web `/web-api`.
- Remaining gap:
  - Native screens still need runtime data/state wiring into the exact-screen host, secure storage for session material, PKCE browser/auth-session handoff, media playback/proxy, push fanout, export progress/media delivery, device/emulator smoke, UAT, canary, and rollback proof.

## Verification Run 2026-07-08 Native Client Web API Rejection Slice

- Continued Pack 13 native client/offline hardening. The full mobile release is still not complete or release-ready.
- `MobileApiClient` now fails closed before `fetch` when a caller tries to use direct `/web-api/*`, non-mobile `/api/*`, encoded `api`/`web-api` first segments, raw traversal, encoded/over-encoded traversal, or Windows-style backslash paths.
- Legitimate mobile resource paths still resolve under `/api/mobile/v1`, including callers that pass an already-prefixed `/api/mobile/v1/...` path.
- The mobile contract test now proves:
  - normal mobile resource paths are scoped to `/api/mobile/v1`;
  - direct web/platform API paths, encoded platform paths, and traversal attempts return `MOBILE_VALIDATION_FAILED`;
  - rejected legacy/traversal paths do not call `fetch`;
  - offline persistence remains limited to `/app/config`, `/me`, and `/sites`.
- Verification:
  - `pnpm --filter @veyviz/mobile test` passed, `3` Node contract tests plus `tsc --noEmit`.
- RCA:
  - The previous native client forced all requests under `/api/mobile/v1`, but a caller could still pass `/web-api/dashboard/snapshot` and receive `/api/mobile/v1/web-api/dashboard/snapshot`. Follow-up review also found that raw or encoded `..` segments could be URL-normalized outside the mobile prefix, and re-review found encoded `api`/`web-api` first segments plus over-encoded traversal variants. This slice makes the client reject those before network access.
- Remaining gap:
  - Native screens still need runtime data/state wiring, secure storage/refresh/logout/cache clearing verification, media playback/proxy, push fanout, export progress/media delivery, device/emulator smoke, UAT, canary, and rollback proof.

## Verification Run 2026-07-08 Mobile Resource Mismatch And Audit Redaction Slice

## Verification Run 2026-07-08 Mobile HTTP Mutation Audit Context Slice

- Installed the production `SecurityAuditInterceptor` in the focused mobile HTTP matrix.
- Extended mutation audit context with redacted route `params`, `query`, and `body`.
- Proved sensitive mobile POST audit contexts redact raw push token, signed storage URL/GCS signature, raw LNPR plate text, and private RTSP stream strings.
- Verification:
  - `pnpm exec jest mobile-http-guard-matrix.spec.ts common/audit-redaction.spec.ts --runInBand` passed, `2` suites / `76` tests.
  - Broad mobile/API Gateway run passed, `19` suites / `219` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `git diff --check` passed with only existing LF-to-CRLF warnings.
- Remaining gap:
  - Topology auth/device/export lifecycle audit assertions and data-backed endpoint e2e audit proof remain required before release readiness.

- Added fail-closed returned-resource checks for mobile camera detail, recording detail, LNPR detail, alert acknowledge, LNPR triage, stream-token tenant authorization, and recording export tenant metadata.
- Added `RecordingsService.getMetadataForMobileExport` so mobile export metadata lookup uses the export permission scope `recording.signed_urls.export` instead of the read permission scope `recording.files.read`.
- Extended audit redaction for mobile-sensitive values:
  - direct and embedded plate aliases: `plateText`, `licensePlate`, `plateNumber`, `vehiclePlate`;
  - private stream strings containing `rtsp://`, `rtmp://`, or `mediamtx`.
- Verification:
  - Red run: `pnpm exec jest mobile-recording-exports.service.spec.ts recordings.service.spec.ts --runInBand` failed because mobile export used read-scope recording metadata lookup.
  - Red run: `pnpm exec jest mobile-stream-token.service.spec.ts mobile-operations.service.spec.ts --runInBand` failed because mismatched stream/detail/mutation identities were trusted.
  - Red run: `pnpm exec jest common/audit-redaction.spec.ts --runInBand` failed on plate aliases and private stream strings.
  - `pnpm exec jest mobile-stream-token.service.spec.ts mobile-operations.service.spec.ts mobile-recording-exports.service.spec.ts recordings.service.spec.ts --runInBand` passed, `4` suites / `29` tests.
  - `pnpm exec jest common/audit-redaction.spec.ts --runInBand` passed, `1` suite / `9` tests.
  - Broad mobile/API Gateway run passed, `19` suites / `215` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `git diff --check` passed with only existing LF-to-CRLF warnings.
- Remaining gap:
  - HTTP mutation audit interceptor proof and data-backed endpoint resource-scope/audit e2e coverage remain required before release readiness.

### Protected Surface Expansion

- Expanded `services/api-gateway/src/api/mobile/mobile-http-guard-matrix.spec.ts` from dashboard-only checks to the current protected Mobile BFF route surface: auth logout, profile/sites/dashboard/preferences/pins, devices, notifications, alerts, cameras/live/stream-token, recordings/export, LNPR, occupancy, and operations analytics.
- Verification now proves for every route in the matrix:
  - missing bearer auth returns the mobile error envelope with `MOBILE_UNAUTHENTICATED`;
  - Keycloak-valid but mobile-disallowed tenant access returns `MOBILE_PERMISSION_DENIED`;
  - tenant denial happens before mobile backend service calls.
- Verification:
  - `pnpm exec jest mobile-http-guard-matrix.spec.ts --runInBand` passed, `1` suite / `63` tests.
  - `pnpm exec jest common/problem.filter.spec.ts mobile-http-guard-matrix.spec.ts --runInBand` passed, `2` suites / `64` tests.
  - `pnpm exec jest mobile-http-guard-matrix.spec.ts mobile-runtime-guard-matrix.spec.ts mobile-security-matrix.spec.ts mobile-core.controller.spec.ts mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-camera-groups.service.spec.ts mobile-priority.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` passed, `16` suites / `190` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
  - `git diff --check` passed with only existing LF-to-CRLF warnings.
- Remaining gap:
  - Full data-backed resource-scope, tenant-mismatch, audit, and native e2e coverage remains required before release readiness.

- Added `services/api-gateway/src/api/mobile/mobile-http-guard-matrix.spec.ts`.
- The HTTP matrix boots a focused Nest app with `MobileCoreController` and the real guard order: `OidcGuard`, `LegalAcceptanceGuard`, `RolesGuard`, and `PermissionsGuard`.
- Fixed `ProblemDetailsFilter` so `/api/mobile/v1` exceptions return the required mobile `{ error: { code, message, requestId, retryable } }` envelope while non-mobile routes keep problem+json.
- Verified:
  - unauthenticated protected dashboard returns `MOBILE_UNAUTHENTICATED`;
  - valid Keycloak token for a mobile-disallowed tenant returns `MOBILE_PERMISSION_DENIED` before backend service calls;
  - valid allowed-tenant viewer with `dashboard.snapshots.read` reaches dashboard and preserves `Cache-Control: no-store`.
- Verification:
  - Red run: `pnpm exec jest mobile-http-guard-matrix.spec.ts --runInBand` failed on problem+json mobile guard responses.
  - `pnpm exec jest mobile-http-guard-matrix.spec.ts --runInBand` passed, `1` suite / `3` tests.
  - `pnpm exec jest common/problem.filter.spec.ts mobile-http-guard-matrix.spec.ts --runInBand` passed, `2` suites / `4` tests.
  - `pnpm exec jest mobile-http-guard-matrix.spec.ts mobile-runtime-guard-matrix.spec.ts mobile-security-matrix.spec.ts mobile-core.controller.spec.ts mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-camera-groups.service.spec.ts mobile-priority.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` passed, `16` suites / `130` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
- RCA:
  - Direct guard-chain tests do not prove native-client HTTP error shape. The global problem filter was returning problem+json for mobile guard failures. The fix is path-scoped to `/api/mobile/v1` to avoid changing web/API behavior outside the Mobile BFF.
- Remaining gap:
  - Full endpoint-by-endpoint HTTP/e2e denied-path, tenant/resource-scope, audit, and sensitive-data matrix remains pending.

## Verification Run 2026-07-08 Mobile Runtime Guard Matrix Slice

- Added `services/api-gateway/src/api/mobile/mobile-runtime-guard-matrix.spec.ts`.
- The runtime matrix runs representative protected `/api/mobile/v1` routes through the actual `OidcGuard`, `RolesGuard`, and `PermissionsGuard` over real mobile route handlers.
- Covered representative surfaces: dashboard, site selection, devices, notifications, cameras, stream token, recording export, LNPR plate history, occupancy summary, operations analytics, and LNPR triage.
- Verification:
  - `pnpm exec jest mobile-runtime-guard-matrix.spec.ts --runInBand` passed, `1` suite / `45` tests.
  - `pnpm exec jest mobile-runtime-guard-matrix.spec.ts mobile-security-matrix.spec.ts mobile-core.controller.spec.ts mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-camera-groups.service.spec.ts mobile-priority.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` passed, `15` suites / `127` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
- RCA:
  - Prior mobile security tests proved controller contracts and metadata, but not actual guard-chain behavior. This matrix proves public auth exceptions, missing-bearer denial, wrong-role denial, missing-permission denial, and allowed viewer-with-permission behavior for representative mobile routes.
- Remaining gap:
  - Full HTTP/e2e matrix and broader tenant mismatch/tenant allowlist runtime cases remain release blockers.

## Verification Run 2026-07-08 Mobile Security Matrix No-Store Slice

- Added `services/api-gateway/src/api/mobile/mobile-security-matrix.spec.ts`.
- The matrix pins every current mobile controller route path and HTTP method, separates public/authenticated-only/role-permission routes, and verifies expected role, permission, and sensitive-route `no-store` metadata.
- Red run:
  - `pnpm exec jest mobile-security-matrix.spec.ts --runInBand` failed because `GET /api/mobile/v1/cameras`, `GET /api/mobile/v1/live/groups`, and `GET /api/mobile/v1/cameras/:id` lacked `Cache-Control: no-store`.
- Fix:
  - added `@Header('Cache-Control', 'no-store')` to those three live/camera read routes.
  - added `@Header('Cache-Control', 'no-store')` to `POST /api/mobile/v1/sites/select`.
  - changed app config tenant-flag resolution so `?tenantId=` hints do not expose tenant-enabled mobile flags unless the authenticated user's tenant matches.
  - added disabled-feature tests for LNPR detail, LNPR plate history, occupancy summary, and operations analytics overview.
- Verification:
  - `pnpm exec jest mobile-security-matrix.spec.ts mobile-operations.controller.spec.ts --runInBand` passed, `2` suites / `14` tests.
  - `pnpm exec jest mobile-security-matrix.spec.ts mobile-core.controller.spec.ts mobile-operations.controller.spec.ts --runInBand` passed, `3` suites / `22` tests.
  - `pnpm exec jest mobile-security-matrix.spec.ts mobile-core.controller.spec.ts mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-camera-groups.service.spec.ts mobile-priority.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` passed, `14` suites / `82` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
- RCA:
  - Camera/live reads expose current camera state, health, grouping, and priority hints and are explicitly denied native offline persistence. They were protected by role/permission checks but cache-ambiguous at the route metadata layer. Site selection was also stateful but lacked no-store metadata, and app config accepted tenant query hints without tying tenant-specific flags to the authenticated tenant. The matrix now catches route metadata drift across the current `/api/mobile/v1` controller surface.
- Remaining gap:
  - Runtime unauthenticated/wrong-role/missing-permission/tenant matrix still needs a Nest/e2e harness; this slice proves route metadata, not every guard branch.

## Verification Run 2026-07-08 Mobile Device Permission And Notification Audit Slice

- Added controller contract coverage proving mobile device and notification routes declare explicit permission metadata:
  - device register/list/unregister require `topology.sites.read`;
  - notification inbox/read/resolve require `alerts.alerts.read`.
- Added service coverage proving device list, notification list, and notification resolve propagate request id, source IP, and user-agent into topology calls.
- Added topology coverage proving mobile read audit metadata reaches `MobileSessionsService`, and service coverage proving device list, notification list, and notification resolve write policy-audit records.
- Patched `MobileDevicesController` with the narrow route decorators, `MobileDevicesService` with the missing topology audit fields, and topology mobile-session handlers with read-side audit continuity.
- Updated contract/readiness/risk docs to reflect the exact route permission strings, response DTO shapes, audit actions, and notification `no-store` policy.
- Verification:
  - Red run: `pnpm exec jest mobile-devices.controller.spec.ts mobile-devices.service.spec.ts --runInBand` failed on missing route permission metadata and missing notification list/resolve audit fields.
  - Green run: `pnpm exec jest mobile-devices.controller.spec.ts mobile-devices.service.spec.ts --runInBand` passed, `2` suites / `15` tests.
  - Topology red run failed on missing read-side audit metadata; green run `pnpm exec jest src/services/mobile-sessions.service.spec.ts src/domains/topology/topology.service.spec.ts --runInBand` passed, `2` suites / `27` tests.
  - `pnpm exec jest mobile-core.controller.spec.ts mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-camera-groups.service.spec.ts mobile-priority.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` passed, `13` suites / `72` tests.
  - `pnpm --filter @veyviz/api-gateway build` passed.
  - `pnpm --filter @veyviz/topology build` passed.
  - `pnpm --filter @veyviz/shared build` passed.
  - `pnpm --filter @veyviz/web build` passed with known local auth Redis unavailable warnings during static generation.
  - `pnpm --filter @veyviz/mobile test` passed, `2` Node contract tests plus `tsc --noEmit`.
  - `pnpm --filter @veyviz/mobile typecheck` passed.
- RCA:
  - Prior device and notification routes were role-gated and service-scoped, but route permission metadata did not prove least privilege at the Mobile BFF boundary. Device list, notification list, and notification resolve collected request audit metadata at the API Gateway boundary but did not preserve it end-to-end into topology read-side audit records. This slice closes those gaps without changing web routes, web DTOs, or global IAM role seeding.

## Verification Run 2026-07-08 Mobile IA/API Report Slice

- Added `docs/mobile-information-architecture-and-api-report.md` as the consolidated mobile information architecture and API report.
- Confirmed the target architecture remains native Android/iOS to API Gateway to isolated `/api/mobile/v1` Mobile BFF, then backend services; native clients must not access databases, storage, internal services, RTSP/MediaMTX internals, bucket keys, or permanent media URLs.
- Confirmed the mobile UX rule:
  - Dashboard is the situation layer;
  - Live is the spatial browsing layer;
  - stable site/floor/zone/camera order preserves operator memory;
  - dynamic priority rails surface urgent work without moving cameras inside the stable hierarchy.
- Confirmed the release verdict:
  - backend BFF implementation is partially complete;
  - native app release readiness is still blocked by native API integration, secure session/cache proof, playback/proxy, push fanout, export progress/media delivery, full endpoint security matrix, real tenant load tests, UAT, canary, and rollback proof.
- No runtime code changed in this report slice.

## Agent Assignment

| Lane | Agent | Ownership | Output |
| --- | --- | --- | --- |
| Pack 00/11 web regression inventory | Pauli | Read-only repo inventory | Existing routes, sorting, response shapes, risky files. |
| Pack 16 security review | Leibniz | Read-only mobile security review | Release blockers and exact risk locations. |
| Pack 16 endpoint/security inventory | Heisenberg/Halley | Read-only endpoint and route-contract review | Found missing route-contract tests, unenforced LNPR flag, device-token lifecycle gaps, and admin full-plate inference. |
| Mobile IA/API feasibility | Jason | Read-only backend feasibility matrix | Confirmed implemented/partial/pending status per mobile surface. |
| Mobile UX priority model | Newton | Read-only mobile IA review | Confirmed stable geography plus dynamic priority rails and offline/slow-network UX rules. |
| Controller | Main Codex | Docs and mobile BFF foundation | Implementation, tests, tracker updates. |

## Verification Run 2026-07-08 Mobile Priority Context DTO Slice

- Operations alert, camera, recording, and LNPR DTOs now include phone-card context fields where available: site/floor/zone/camera ids and labels, display-order hints, `priority`, and `rail`.
- Dashboard cards now carry the same context/display-order fields plus explicit rails such as `active_alerts`, `needs_attention`, and `lnpr_hits`.
- Live camera groups now preserve stable site/floor/zone/camera ordering through display-order fields, while the dynamic `needsAttention` rail carries priority ordering separately.
- The unsafe `GET /api/mobile/v1/lnpr/plates/:plateText/history` route has been removed; plate history remains available only through `POST /api/mobile/v1/lnpr/plates/history`.
- Native `MobileApiClient` now normalizes every request under `/api/mobile/v1`, even if a caller passes an unscoped or `/web-api` path.
- Native offline persistence is now deny-by-default and only allowlists `/app/config`, `/me`, and `/sites`; alerts, dashboard, live/cameras, LNPR, recordings, notifications, occupancy, and analytics are not offline-persistable.
- Contract docs now use exact controller permission strings for alerts, cameras/stream, recordings/export, dashboard, LNPR, occupancy, and operations analytics.
- Verification:
  - `node --test apps/mobile/src/services/mobileApiClient.contract.test.mjs`: failed first on namespace/offline policy, then passed after the fix.
  - `pnpm --filter @veyviz/mobile test`: passed, `2` contract tests plus `tsc --noEmit`.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
  - `pnpm exec jest mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-camera-groups.service.spec.ts mobile-priority.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` from `services/api-gateway`: passed, `12` suites / `67` tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `git diff --check`: passed; only existing LF-to-CRLF warnings were printed.
- RCA:
  - The previous response-minimization slice made the BFF safer, but list cards still risked becoming too sparse or too desktop-shaped for native mobile. Code review also found the native client could accidentally bypass the mobile namespace or persist sensitive GET responses. This slice makes the priority/population model executable in DTOs and tests: stable geography for browsing, dynamic rails for action, no raw plate values in URL paths, forced mobile namespace, and deny-by-default offline persistence.

## Verification Run 2026-07-08 Mobile Core Cache Contract Slice

- Added controller contract coverage for mobile core routes:
  - site and dashboard endpoints declare exact backend permission metadata;
  - dashboard and dashboard summary are `Cache-Control: no-store`.
- Tightened device controller cache coverage:
  - device list now declares `Cache-Control: no-store` alongside device register/unregister and notification routes.
- Updated the API contract and release readiness docs so dashboard and device list are treated as sensitive no-store mobile reads.
- Verification:
  - Red run: `pnpm exec jest mobile-core.controller.spec.ts mobile-devices.controller.spec.ts --runInBand` failed on missing no-store metadata for dashboard and device list.
  - Green run: `pnpm exec jest mobile-core.controller.spec.ts mobile-devices.controller.spec.ts --runInBand` passed, `2` suites / `7` tests.
- RCA:
  - The native client was fixed to avoid offline persistence, but the server still lacked no-store metadata on two read surfaces that can reveal current security state. This closes that server/client contract gap without changing any web route.

## Implementation Rules

- Mobile backend code lives under `services/api-gateway/src/api/mobile`.
- Existing web routes, DTOs, serializers, dashboard shapes, live endpoints, and camera sorting are frozen unless the user explicitly approves a web change.
- Feature flags must keep mobile rollout dark by default.
- Unsupported backend actions must return explicit `MOBILE_ACTION_BACKEND_PENDING`; never fake success.

## Verification Inventory

- `pnpm --filter @veyviz/api-gateway build`
- `pnpm --filter @veyviz/topology build`
- `pnpm --filter @veyviz/mobile typecheck`
- `pnpm --filter @veyviz/web build`
- `pnpm exec jest <focused mobile specs> --runInBand` from `services/api-gateway`
- `pnpm run release:docker:verify` before live release readiness claims

## Verification Run 2026-07-08

- `pnpm exec jest api-domain.module.spec.ts mobile-auth.service.spec.ts mobile-auth.controller.spec.ts mobile-feature-flags.service.spec.ts mobile-priority.service.spec.ts --runInBand` from `services/api-gateway`: passed, 5 suites / 18 tests.
- `pnpm --filter @veyviz/api-gateway build`: passed.

## Verification Run 2026-07-08 Mobile Grouping/Dashboard Slice

- `pnpm exec jest api-domain.module.spec.ts mobile-priority.service.spec.ts mobile-camera-groups.service.spec.ts mobile-dashboard-composer.service.spec.ts --runInBand` from `services/api-gateway`: passed, 4 suites / 12 tests.
- `pnpm --filter @veyviz/api-gateway build`: passed.
- `pnpm --filter @veyviz/mobile typecheck`: passed.
- `git diff --check`: passed; only existing CRLF warnings were printed.

## Verification Run 2026-07-08 Mobile LNPR Triage Slice

- `POST /api/mobile/v1/lnpr/hits/:id/triage` now validates the mobile decision body, attaches authenticated actor metadata, and calls the existing permission-scoped `LprAuthorityRoutingService.recordLprVisitDecision` path.
- Invalid mobile triage decisions return `MOBILE_VALIDATION_FAILED` without calling the backend.
- `pnpm exec jest mobile-operations.service.spec.ts lpr.controller.spec.ts lpr-authority-routing.service.spec.ts --runInBand` from `services/api-gateway`: passed, 3 suites / 14 tests.
- `pnpm --filter @veyviz/api-gateway build`: passed.
- RCA: the first new mobile operations test expected the wrong masked-plate length; the existing serializer preserves the first two and last two characters, so the expectation was corrected from `KA********34` to `KA******34`.

## Verification Run 2026-07-08 Mobile Alert Acknowledge Slice

- `POST /api/mobile/v1/alerts/:id/acknowledge` now requires an `idempotencyKey`, forwards the authenticated actor and optional note through `AlertsService.acknowledge`, and returns the acknowledged mobile alert payload only after backend confirmation.
- API Gateway uses the internal `alerts.acknowledge` command with tenant, locale, and resolved camera scope.
- `alerts-service` persists `status: ack`, acknowledgement timestamp, actor metadata, note, and idempotency key; already acknowledged alerts return idempotently without another mutation.
- Camera-scope denial is enforced before mutation by the alerts-service app layer.
- Verification:
  - `pnpm exec jest mobile-operations.service.spec.ts alerts.service.spec.ts internal-command-contracts.spec.ts --runInBand` from `services/api-gateway`: passed, 3 suites / 12 tests.
  - `pnpm exec jest app.service.acknowledge.spec.ts alerts.service.spec.ts --runInBand` from `services/alerts`: passed, 2 suites / 7 tests.
  - `pnpm --filter @veyviz/contracts build`: passed.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `pnpm --filter @veyviz/alerts build`: passed.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
  - `git diff --check`: passed; only existing CRLF warnings were printed.
- RCA:
  - The first API Gateway test/build run failed because `@veyviz/contracts` local `dist` declarations were stale after adding `alerts.acknowledge`; rebuilding `@veyviz/contracts` refreshed the consumed package types.
  - API Gateway build also exposed an inferred optional return path from mobile acknowledge validation; explicit mobile envelope types were added so controller wrapping always receives `{ meta }`.

## Verification Run 2026-07-08 Mobile Stream Token Slice

- `POST /api/mobile/v1/cameras/:id/stream-token` now resolves the requested camera through the permission-scoped live camera list before issuing a token.
- The endpoint calls `LiveService.authorizeStreamAccess` and maps live-view denial to `MOBILE_PERMISSION_DENIED`.
- The token is signed server-side, short-lived, audience-scoped to `mobile-stream`, clamped to a maximum 300 second TTL, and contains tenant, agent, camera, selected variant, issue time, expiry, and jti claims.
- The mobile response includes token, expiry, transport, selected quality/variant, camera id, agent id, and `playbackStatus: "proxy_pending"` only.
- The mobile response does not advertise an unimplemented `/api/mobile/v1/live/whep` path.
- Mobile alert DTOs no longer return web BFF media paths; snapshot-bearing alerts expose `snapshotAvailable: true` until a mobile media facade exists.
- The response and tests forbid RTSP URLs, MediaMTX URLs, service usernames/passwords, base URLs, read URLs, and permanent stream URLs.
- Verification:
  - `pnpm exec jest mobile-stream-token.service.spec.ts --runInBand` from `services/api-gateway`: passed, 1 suite / 4 tests.
  - `pnpm exec jest mobile-stream-token.service.spec.ts api-domain.module.spec.ts --runInBand` from `services/api-gateway`: passed, 2 suites / 9 tests.
  - `pnpm exec jest mobile-operations.service.spec.ts --runInBand` from `services/api-gateway`: passed, 1 suite / 5 tests.
  - Post-review `pnpm exec jest mobile-stream-token.service.spec.ts api-domain.module.spec.ts mobile-operations.service.spec.ts mobile-dashboard-composer.service.spec.ts --runInBand` from `services/api-gateway`: passed, 4 suites / 17 tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
  - `pnpm --filter @veyviz/shared build`: passed.
  - `pnpm --filter @veyviz/topology build`: passed.
  - `pnpm --filter @veyviz/web build`: passed.
  - `git diff --check`: passed; only existing CRLF warnings were printed.
- RCA:
  - The first stream-token test run failed because the new service did not exist yet. The service was added with a fail-closed signing-secret check and live-service authorization.
  - The second red run exposed missing `aud` and `variant` claims in the signed token. The token payload was corrected to include `aud: "mobile-stream"` and the selected playback variant.
  - Code review found the token response advertised an unimplemented mobile WHEP path; the concrete path was removed and the response now reports `playbackStatus: "proxy_pending"`.
  - Code review found mobile alert DTOs could inherit `/web-api/media` snapshot paths; the DTO now reports `snapshotAvailable` without exposing web BFF URLs.

## Verification Run 2026-07-08 Mobile Notification Inbox Slice

- Added additive topology `mobile_notifications` model with tenant, principal, optional device, resource reference, read state, created timestamp, and TTL fields.
- `GET /api/mobile/v1/notifications` now reads principal-scoped notifications from topology and re-authorizes referenced alert, camera, recording, and LNPR resources through existing mobile detail paths before returning them.
- `POST /api/mobile/v1/notifications/read` now marks only current tenant/principal rows as read, idempotently, through topology and writes a mobile notification audit event.
- `POST /api/mobile/v1/notifications/resolve` now reloads the notification owner row and re-checks the referenced resource before returning a target.
- Notification DTOs return only mobile-safe fields and scrub push-token hashes, media URLs, bucket/storage URLs, web BFF paths, and LNPR plate text from title/body.
- Mobile alert detail now requires exact alert id matches; notification authorization can no longer succeed by falling back to a different visible alert row.
- Verification:
  - `pnpm exec jest mobile-devices.service.spec.ts mobile-operations.service.spec.ts --runInBand` from `services/api-gateway`: passed, 2 suites / 11 tests.
  - `pnpm exec jest mobile-sessions.service.spec.ts --runInBand` from `services/topology`: passed, 1 suite / 2 tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `pnpm --filter @veyviz/topology build`: passed.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
- RCA:
  - The first API Gateway notification test run failed at compile time because a private-method spy was typed as `never`; the test spy was made explicit.
  - The first topology test run passed but revealed a duplicate TTL index warning on `expiresAt`; the duplicate property-level index was removed and the explicit TTL index was kept.
  - The next API Gateway run exposed a `never[]` inference for filtered visible notifications; the DTO array type was made explicit.
  - A security review found alert notification deep-link checks could use the previous `alertDetail` fallback. `alertDetail` now returns only exact id matches.

## Verification Run 2026-07-08 Mobile Recording Export Queue Slice

- `POST /api/mobile/v1/recordings/:id/export` now queues a topology-backed export job when `MOBILE_RECORDING_EXPORT_ENABLED` is on.
- The gateway rechecks recording access through `RecordingsService.getMetadataForForensics` before queueing.
- Export requests require an `idempotencyKey`; duplicate requests return the existing tenant/principal/recording-scoped job.
- Topology stores queued export metadata in `mobile_recording_export_jobs` with a TTL expiry and omits `exportObjectRef` from mobile responses.
- Job ids use `randomUUID()`; the gateway uses the resolved `recordingId` from metadata before falling back to `id` or the route id.
- The disabled feature path still returns explicit `MOBILE_ACTION_BACKEND_PENDING` and does not call the export queue.
- Verification:
  - `pnpm exec jest mobile-operations.controller.spec.ts mobile-recording-exports.service.spec.ts mobile-operations.service.spec.ts api-domain.module.spec.ts --runInBand` from `services/api-gateway`: passed, `4` suites / `17` tests.
  - `pnpm exec jest mobile-sessions.service.spec.ts --runInBand` from `services/topology`: passed, `1` suite / `4` tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `pnpm --filter @veyviz/topology build`: passed.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
- RCA:
  - The first API Gateway export test run failed because the controller spec accessed `result.error` across a success/error union; the test now casts the disabled-path result for the error assertion.
  - The first export service test run showed the gateway preferred metadata `id` over `recordingId`; the queue now prefers `recordingId` as the canonical recording key.

## Verification Run 2026-07-08 Mobile Occupancy And Operations Summary Slice

- Added `MobileAnalyticsSummaryService`.
- `GET /api/mobile/v1/occupancy/summary` now composes a compact mobile occupancy summary from existing analytics floor-traffic and hot/cold-zone reads when `MOBILE_OCCUPANCY_ANALYTICS_ENABLED` is on.
- `GET /api/mobile/v1/analytics/overview` now composes a compact mobile operations overview from existing infrastructure, queue-breach, and trends reads when `MOBILE_OPERATIONS_ANALYTICS_ENABLED` is on.
- Both endpoints are additive under `/api/mobile/v1`, use existing analytics service permission/scoping paths, return partial data with warnings when one upstream read fails, and do not change web analytics routes.
- Verification:
  - `pnpm exec jest mobile-analytics-summary.service.spec.ts mobile-operations.controller.spec.ts api-domain.module.spec.ts --runInBand` from `services/api-gateway`: passed, `3` suites / `9` tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
- RCA:
  - This slice intentionally does not add new analytics database queries. It wraps existing gateway/domain analytics reads to avoid changing web behavior or introducing new production query risk before load testing.

## Verification Run 2026-07-08 Mobile Analytics Permission Hardening Slice

- Closed the permission-drift finding from the occupancy/operations summary review:
  - hot/cold zones are now called only when the caller has `analytics.hot_cold_zones.read`;
  - trends are now called only when the caller has `analytics.trends.read`;
  - missing optional permissions return explicit warnings with empty optional sections instead of invoking the upstream analytics reads;
  - role names, including `admin`, do not imply optional analytics access without the explicit permission.
- Verification:
  - `pnpm exec jest mobile-analytics-summary.service.spec.ts mobile-operations.controller.spec.ts mobile-recording-exports.service.spec.ts mobile-operations.service.spec.ts api-domain.module.spec.ts --runInBand` from `services/api-gateway`: passed, `5` suites / `23` tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
  - `git diff --check`: passed; only CRLF conversion warnings were printed.
- RCA:
  - The summary endpoints were designed to reuse existing analytics service permission paths, but the first pass allowed optional secondary reads under the route's primary permission. A read-only security review also found the first helper inferred optional access from the `admin` role. The service now enforces least privilege before making each optional read for every role.

## Verification Run 2026-07-08 Mobile Security Matrix Hardening Slice

- Added controller contract coverage for mobile auth refresh/logout/logout-all, device registration/unregistration, notification read/resolve, alert acknowledge, stream-token disabled fallback, LNPR disabled fallback, recording export, and sensitive route metadata.
- Device registration forwards push tokens only when `MOBILE_PUSH_ENABLED` is enabled; push-disabled registration keeps device metadata but drops the raw push token before service handling.
- Sensitive auth/device/notification/operation mutation route tests now assert `Cache-Control: no-store` decorator metadata.
- Operation controller tests now assert required permission metadata for alert acknowledge, stream-token, recording export, and LNPR triage.
- Device registration tests prove raw push tokens are HMAC-hashed before topology calls and scrubbed from mobile responses.
- Device unregister responses now scrub topology internals and return only mobile-safe unregister status fields.
- `MOBILE_LNPR_ENABLED` is enforced for LNPR visits, visit detail, plate history, and triage before downstream LPR calls.
- Full LNPR plate visibility no longer infers access from the `admin` role; callers need explicit `analytics.lnpr.full_plate.read` or `lpr.plates.full_read`.
- Verification:
  - `pnpm exec jest mobile-devices.controller.spec.ts --runInBand` from `services/api-gateway`: passed, `1` suite / `4` tests.
  - post-push-flag `pnpm exec jest mobile-devices.controller.spec.ts --runInBand` from `services/api-gateway`: passed, `1` suite / `5` tests.
  - `pnpm exec jest mobile-devices.controller.spec.ts mobile-devices.service.spec.ts --runInBand` from `services/api-gateway`: passed, `2` suites / `11` tests.
  - `pnpm exec jest mobile-auth.controller.spec.ts --runInBand` from `services/api-gateway`: passed, `1` suite / `6` tests.
  - `pnpm exec jest mobile-operations.controller.spec.ts mobile-operations.service.spec.ts --runInBand` from `services/api-gateway`: passed, `2` suites / `16` tests.
  - `pnpm exec jest mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` from `services/api-gateway`: passed, `9` suites / `53` tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
  - `git diff --check`: passed; only CRLF conversion warnings were printed.
- RCA:
  - A read-only endpoint inventory found route-contract coverage lagging behind service-level implementation. The same review found `MOBILE_LNPR_ENABLED` was exposed through app config but not enforced by LNPR routes, and full-plate serialization still treated `admin` as sufficient. This slice adds route-contract tests and tightens the runtime guards without touching web routes or DTOs.

## Verification Run 2026-07-08 Mobile Response Minimization Hardening Slice

- Analytics summaries now use allowlisted mobile serialization for compact floor-traffic, hot/cold-zone, infrastructure, queue-breach, and trend data.
- Analytics mobile responses scrub storage/media/stream URLs, raw/debug/internal fields, tenant internals, and plate text before returning data.
- Recording list/detail and LNPR list/history tests now prove storage URLs, web media paths, bucket/object refs, RTSP paths, and unpermitted full plates do not appear in mobile output.
- Dashboard LNPR cards no longer infer full-plate visibility from `admin`; explicit full-plate permission is required across dashboard and operations serializers.
- Sensitive mobile read routes now declare `Cache-Control: no-store` for alerts, recordings, LNPR reads, notifications, occupancy summary, and operations analytics overview.
- Added `POST /api/mobile/v1/lnpr/plates/history` so native clients can request plate history without putting raw plate text in URL paths. The unsafe path-param mobile route has since been removed.
- Notification read responses now scrub topology internals and return only read status/count fields.
- Verification:
  - `pnpm exec jest mobile-analytics-summary.service.spec.ts mobile-operations.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-operations.controller.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts --runInBand` from `services/api-gateway`: passed, `6` suites / `43` tests.
  - `pnpm exec jest mobile-auth.controller.spec.ts mobile-auth.service.spec.ts mobile-devices.controller.spec.ts mobile-devices.service.spec.ts mobile-operations.controller.spec.ts mobile-operations.service.spec.ts mobile-analytics-summary.service.spec.ts mobile-dashboard-composer.service.spec.ts mobile-recording-exports.service.spec.ts api-domain.module.spec.ts --runInBand` from `services/api-gateway`: passed, `10` suites / `62` tests.
  - `pnpm --filter @veyviz/api-gateway build`: passed.
  - `pnpm --filter @veyviz/mobile typecheck`: passed.
  - `git diff --check`: passed; only existing LF-to-CRLF warnings were printed.
- RCA:
  - Read-only subagents found drift between the operations LNPR serializer and dashboard composer, missing no-store metadata on sensitive reads, URL-path plate history risk, and a future-proofing gap where topology notification read responses could leak newly-added backend fields. This slice converts those into route metadata, safer endpoint shape, and serializer regression tests.

## Security Fixes Applied In This Slice

- `/api/mobile/v1` now has disabled-by-default feature flag evaluation through `MOBILE_API_V1_ENABLED` and `MOBILE_API_V1_ALLOWED_TENANTS`.
- `GET /api/mobile/v1/app/config` reports mobile feature flag state and version/support metadata.
- Mobile auth login rejects body-supplied tenant hints that do not match token tenant claims.
- Mobile logout/logout-all reject body tenant hints that conflict with the authenticated user tenant.
- Auth and sensitive mutation endpoints set `Cache-Control: no-store`.
- Mobile LNPR responses mask `plateText` unless the caller has an explicit full-plate permission.

## Remaining Release Blockers

### Active repo-owned blockers

- Mobile notification inbox/read/resolve exists, push tokens are hash+encrypted at registration, notification-scoped dry-run fanout planning exists, notification-scoped push delivery job lifecycle exists, and a disabled-by-default FCM/APNs provider sender boundary exists. Live provider canary execution remains pending.
- Short-lived mobile stream token issuance is implemented, but native playback/proxy verification remains pending.
- Recording export queue exists behind `MOBILE_RECORDING_EXPORT_ENABLED`; remaining blockers are guarded watermark/transcode readiness, native file/share implementation proof, and in-tree canary checks.
- Occupancy and operations mobile summaries exist behind feature flags, optional secondary analytics reads are permission-gated, and local denied-path/serializer coverage exists; real tenant load testing and live data-backed audit readback remain pending.
- Full `/api/mobile/v1` endpoint-by-endpoint unauthenticated/wrong-role/missing-permission/tenant test matrix remains pending.
- Native screen integration, real device media playback, pilot-volume performance/load, UAT, canary, and rollback verification remain pending.

### Parked user-owned proof inputs

- FCM/APNs config, test-device access/token path, and live push canary window.
- Real OIDC user/scope, iOS/Android device access, real WHEP test stream, storage/export object canary config, pilot data-volume profile, UAT/canary window, and evidence destination.

## 2026-07-09 Mobile Final Evidence Manifest Exact-Bundle Gate Slice

- Continued the active Mobile v1 execution-packs goal after the release manifest contract gate failed on stale finalizer enforcement checks.
- RCA: the finalizer had already been tightened to require exact final evidence bundle artifact refs for all 11 final evidence areas, but the contract checker still looked for quoted object keys and the operator-facing contract still said final `evidenceRefs` only needed a generic safe reference.
- Fixed `tools/quality/mobile-v1-release-evidence-manifest-contract-check.mjs` so it verifies each final evidence area maps to the exact expected bundle summary path in `tools/quality/mobile-v1-release-evidence-finalizer.mjs`.
- Updated `docs/mobile-v1/release-evidence-manifest-contract.md` so final `evidenceRefs` must use exact `artifact:artifacts/mobile-v1/<area>/run/summary.json` refs; generic `ticket://mobile-v1/` and `evidence://mobile-v1/` refs remain allowed only as supporting `dodRows[].evidenceRefs`.
- This prevents a final release manifest from passing with a ticket or broad evidence link in place of a concrete same-window evidence bundle summary.
- Verification:
  - `node --check tools\quality\mobile-v1-release-evidence-manifest-contract-check.mjs` passed.
  - `node --test tools\quality\mobile-v1-release-evidence-manifest-contract-check.test.mjs tools\quality\mobile-v1-release-evidence-finalizer.test.mjs` passed, `6` tests.
  - `pnpm run check:mobile-v1:release-evidence-manifest-contract` passed, `83` checks.
  - `pnpm run check:mobile-v1:release-evidence-finalizer` passed, `42` checks.
  - `pnpm run check:mobile-v1:release-manifest-template` passed, `35` checks.
  - `pnpm run check:mobile-v1:operator-inputs-template` passed, `70` checks.
  - `pnpm run check:mobile-v1:release-readiness-local` passed, `124` checks.
  - `pnpm run check:mobile-v1:final-integration-audit` passed, `37` checks.
- Screen proof remains under `artifacts/screens/android-emulator/`; `native-phase1-manifest.md` maps A02/C01/D01/E01/F01/G01 Android screenshots to exact Stitch asset paths, byte counts, and SHA-256 hashes.
- Remaining release status:
  - repo-owned final-manifest exact-bundle gate is fixed and verified;
  - production release remains not ready until real OIDC, Android/iOS device, WHEP/camera, FCM/APNs, storage/export, pilot load, UAT, observability, canary, rollback, and same-window endpoint/audit evidence are captured into the required bundle paths and pass the finalizer.
## 2026-07-10 Mobile Release Finalizer And Promotion Fail-Closed Slice

- RCA: the final release validator checked exact reference strings and self-asserted manifest booleans, but did not open the 11 bundle summaries or 13 DoD artifacts. A fabricated `advance` manifest could therefore pass with missing evidence, reversed dates, or contradictory duplicate rows.
- Hardened the real-manifest path so it now:
  - dereferences repo-contained JSON artifacts only;
  - rejects missing, malformed, oversized, unsafe, or forbidden-content artifacts;
  - requires matching `runId`, environment, and exact release window;
  - requires passed results, owners, and approvals;
  - requires unique DoD rows `1` through `13` and matching passed row artifacts.
- Kept held template validation structural-only; a template cannot authorize promotion.
- Added `release:mobile-v1:promote:check`, a mobile-only gate that requires an explicit manifest, a real `advance` decision, and all hardened artifact checks. It is intentionally separate from ordinary web deployment.
- Verification:
  - finalizer/template/promotion tests passed, `12` tests;
  - finalizer self-test passed, `58` checks;
  - release manifest contract passed, `91` checks;
  - local release readiness passed, `128` checks;
  - missing-manifest promotion fail-closed probe passed.
- Remaining status: mobile promotion is locally fail-closed; production release remains held until real OIDC, device, WHEP, push, storage/export, pilot load, UAT, observability, canary, rollback, and same-window evidence artifacts exist and pass the real-manifest gate.

## 2026-07-10 Exact Stitch BFF Population And WebView Security RCA Slice

- Corrected the earlier proof claim: exact-screen Android captures were visually valid, but the exact HTML had not yet rendered BFF data.
- Implemented bounded display bindings for all five Phase 1 roots while preserving the source assets, DOM order, classes, and layout.
- Generated and bundled 22 inert runtime derivatives with source/runtime SHA-256 maps, compiled CSS, CSP, and no asset JavaScript or inline handlers.
- Replaced visible-text action dispatch with stable pre-hydration action ids, reduced the WebView state surface to binding strings and status metadata, restricted navigation/runtime capabilities, and generation-bound native resource selection.
- Populated runtime captures passed layout-equivalence checks against the exact source assets and are stored under `artifacts/screens/stitch-bff-populated/`.
- Verification: mobile `111/111` plus TypeScript; sanitized runtime `22/22`; native bridge `1420` checks; capture bindings Dashboard `19`, Live `10`, Alerts `16`, LNPR `13`, Recordings `13`.
- Production release is still held for external same-window OIDC/device/media/push/storage/load/UAT/canary evidence.

## 2026-07-10 Hardened Embedded Android Proof And Consolidated Gate

- Built, installed, and launched the hardened embedded Android proof APK on `emulator-5554`.
- Artifact: `artifacts/mobile-v1/native-device/run/veyviz-mobile-v1-hardened-embedded-release-proof-20260710.apk`, `108018716` bytes, SHA-256 `800ae9ed7da067d10d29949b413deea7597d1907c672b302b2093f9aa7ac8372`.
- The artifact is debug-signed for emulator proof and is not a production store-signing artifact.
- Android A02 proof: `artifacts/screens/android-emulator/veyviz-hardened-embedded-release-proof-20260710.png`.
- Five populated runtime captures passed exact-source structural layout equivalence: Dashboard `19`, Live `10`, Alerts `16`, LNPR `13`, and Recordings `13` bindings.
- Final local gates passed: mobile `111/111`; Stitch runtime `22/22`; native bridge `1420`; API Gateway `102` suites / `916` tests plus build; topology, alerts, recordings, and web builds/tests; security `404`; endpoint audit `91`; schema `66`; native media `60`; performance `57`; load plan `65`; web non-regression `39`; release readiness `132`; final integration `37`.
- RCA: simultaneous full Jest/build lanes caused two 5-second test timeouts and a preview `networkidle` timeout under CPU contention. The same tests and capture passed when rerun serially. A stale performance gate was updated to recognize the current Zod-bounded camera query and selected site/floor dashboard calls.
- Repo-owned local work for this slice is complete. Production promotion remains held for real live-environment evidence and production signing.
