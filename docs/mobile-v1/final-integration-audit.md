# Veyviz Mobile v1 Final Integration Audit

## Executive Verdict

NOT READY.

The mobile implementation is materially advanced and locally guarded, but it is not ready for internal canary, pilot tenant release, or production release until the remaining live proof inputs and data-backed evidence are supplied and verified.

## Passed Local Gates

- `/api/mobile/v1` is isolated behind the API Gateway Mobile BFF.
- Mobile backend code lives under `services/api-gateway/src/api/mobile`.
- Existing web APIs and DTOs are not intentionally reused as native mobile contracts.
- Mobile response envelopes, feature flags, route permissions, no-store headers, endpoint audit inventory, and guard matrices have local coverage.
- Dashboard and live groups are situation-first and bounded instead of compressed web dashboards.
- Stream, playback, export, and WHEP handoffs avoid raw RTSP, MediaMTX internals, storage refs, signed URLs, bucket keys, `/api/media`, and `/web-api` paths in mobile JSON.
- Native client paths are constrained to `/api/mobile/v1`, with direct/encoded web API paths and traversal rejected before fetch.
- Offline behavior does not fake mutation success and keeps sensitive handoffs out of persistent cache.
- Recording export is async, idempotent, scoped, audited, rate-limited, and processed by a disabled-by-default worker.
- Push registration stores hashed/encrypted token material, push delivery jobs do not store token snapshots, the disabled-by-default push delivery worker fails closed without a sender boundary, and `check:mobile-v1:push-provider-readiness` covers local readiness only.
- Local gates exist for performance safety, load evidence planning, native media boundary safety, web non-regression isolation, security/audit matrix, release-readiness docs, release evidence indexing, release evidence finalization, release evidence bundle index, release manifest template, release evidence manifest contract, operator proof request intake, live proof preflight, canary evidence planning, UAT evidence planning, observability evidence planning, UAT/canary/rollback discipline, and parked external proof inputs.

## Failed Or Incomplete Gates

- Real OIDC PKCE login/refresh/logout/logout-all has not been proven with operator-provided users and tenant scope.
- Android native WebView Phase 1 screen proof exists on emulator, but full Android auth/media/push/export device smoke has not been run; iOS device proof has not been run.
- The native WebRTC adapter is wired and locally lifecycle-tested, but real WHEP playback has not been proven with an operator-supplied camera stream on Android/iOS.
- Real recording playback/download/share has not been proven on device.
- FCM/APNs provider delivery, push tap, logged-out deep link, and revoked-device denial have not been proven.
- Data-backed endpoint e2e/audit proof remains pending for every mobile endpoint.
- Pilot tenant performance/load proof remains pending.
- UAT signoff, canary execution, observability evidence, rollback evidence, and monitored expansion evidence remain pending; `check:mobile-v1:uat-evidence-plan`, `check:mobile-v1:observability-evidence-plan`, and `check:mobile-v1:canary-evidence-plan` only validate the required evidence shapes.

## Web Regression Status

Local web build and focused web regression verification passed again on 2026-07-09: `pnpm --filter @veyviz/web build`, web middleware spec, API Gateway build, topology build, API domain bundle spec, and `check:mobile-v1:web-nonregression`. `/mobile-preview` is public without changing protected app routes. A final release run must still re-run web build and focused regression checks immediately before canary.

## Security Status

Local security posture is strong but not release-complete. Route metadata, HTTP guard envelopes, endpoint-family inventory, missing-permission denials, tenant allowlist denial, route-complete mutation audit redaction, notification deep-link denied paths, resource mismatch fail-closed paths, WHEP upstream header stripping, tenant/camera-bound WHEP session location checks, playback/export token-confusion denials, exact export job/recording binding, private-storage failure scrubbing, token/media/storage redaction, and no-store coverage are locally tested. Real data-backed resource-scope and audit readback proof remains required.

## Performance Status

Local boundedness proof exists through `check:mobile-v1:local-performance-safety`, and the load evidence plan is guarded by `check:mobile-v1:load-evidence-plan`. These do not replace pilot-volume load tests for dashboard, live groups, alerts, recordings, LNPR, notifications, occupancy, and operations summaries.

## Native App Readiness

Native API/client contracts are locally covered for Mobile BFF-only paths, secure storage-compatible session handling, no-store/offline cache policy, media handoff containment, native WHEP/export boundary checks, WebView bridge nonce checks, and sanitized screen-state injection. Android native WebView Phase 1 screen proof exists on emulator: `artifacts/mobile-v1/native-device-proof/latest/native-device-proof-preflight.json` reports an authorized Android emulator with `adb`/emulator/`sdkmanager` detected, and `artifacts/screens/android-emulator/native-phase1-manifest.md` now provides a hash-backed Stitch source crosswalk for A02, Dashboard, Live, Alerts, LNPR, and Recordings screenshots. Real device proof is still missing. Full Android auth/media/push/export proof and all iOS proof remain missing; iOS requires macOS or an external iOS evidence artifact.

## Remaining Blockers

- Real OIDC mobile test user, tenant, roles, and allowed site/camera/LNPR scope.
- iOS test device/simulator evidence; Android emulator Phase 1 screen proof exists, but full Android auth/media/push/export proof remains pending.
- Real camera/WHEP test stream and Android/iOS native WebRTC playback proof.
- FCM/APNs config, provider secret references, bundle IDs, and test device token path.
- Storage/export bucket canary config and native file/share target.
- Pilot tenant data-volume profile.
- UAT/canary operator window and evidence destination.
- Data-backed e2e/audit matrix evidence.

## Required Fixes Before Live Release

- Complete data-backed endpoint e2e/audit matrix.
- Complete live provider configuration, delivery, push tap, revoked-device, and canary proof.
- Complete native media/export device proof.
- Run pilot-volume performance/load tests.
- Run UAT scripts on the required role/device matrix.
- Execute canary phases with monitored rollback evidence after `check:mobile-v1:canary-evidence-plan` and `check:mobile-v1:observability-evidence-plan` remain green.

## Final Release Recommendation

Keep mobile feature flags disabled by default. Do not enable internal canary or pilot tenant exposure until the remaining proof inputs are supplied through `docs/mobile-v1/operator-proof-request.md`, a filled `artifacts/mobile-v1/operator-inputs/operator-inputs.json` validates against `tools/quality/mobile-v1-operator-inputs-template.mjs`, and `docs/mobile-v1/live-proof-preflight.md` is satisfied, every row in `docs/mobile-v1/release-evidence-index.md` has same-window evidence, `docs/mobile-v1/release-evidence-bundle-index.md` is satisfied, `tools/quality/mobile-v1-release-manifest-template.mjs` has produced only a held scaffold, `docs/mobile-v1/release-evidence-manifest-contract.md` is satisfied, `docs/mobile-v1/release-evidence-finalization.md` validates the real manifest, and the release gates in `docs/mobile-v1/release-gates.md` are green.
