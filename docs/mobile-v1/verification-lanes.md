# Mobile V1 Verification Lanes

Run from `C:\vmob` in PowerShell. Passing local lanes does not change the release decision from `NO_GO`.

## Lane 0: Reconciliation And Scope

```powershell
git rev-parse HEAD
node --test tools/mobile/verify-release-evidence.test.mjs
node tools/mobile/verify-release-evidence.mjs
git diff --check
```

Pass: the verifier recognizes the authorized additive-mobile path set, retains all NO_GO blockers, and rejects unrelated product paths. This is a scope/document check, not a release gate.

## Lane 1: Mobile Client

```powershell
pnpm --filter @veyviz/mobile test
pnpm --filter @veyviz/mobile typecheck
```

Pass: the complete current mobile suite and TypeScript pass on this branch.

## Lane 2: Gateway, Contracts, And Owners

Run focused tests and builds for every changed owner. The minimum active set is:

```powershell
pnpm --filter @veyviz/api-gateway test --runInBand
pnpm --filter @veyviz/api-gateway build
pnpm --filter @veyviz/alerts test --runInBand
pnpm --filter @veyviz/alerts build
pnpm --filter @veyviz/recordings test --runInBand
pnpm --filter @veyviz/recordings build
pnpm --filter @veyviz/mobile-experience test --runInBand
pnpm --filter @veyviz/mobile-experience build
```

If a package uses a different script name, use the script declared in that package and record the exact command. Required result: typed commands, tenant/permission denials, owner errors, default-off gates, auth verification, WHEP bounds, export lifecycle/streaming, and one-hop composition all pass.

## Lane 3: Default-Off Deployment Contract

Before any rollout, prove rendered configuration keeps the mobile API, every capability, Keycloak mobile bootstrap, mobile-experience workload, export worker, and allowed-tenant list off/empty by default. Run the focused Helm/bootstrap tests and render the chart. Do not apply it during this lane.

Pass requires:

- no public exposure while disabled;
- no tenant is implicitly allowlisted;
- thin Gateway routes only to declared owners;
- mobile-experience and owner network paths are explicit and least-privilege;
- no secret value or private media/object reference is rendered.

## Lane 4: Galaxy F22

Required target: Samsung Galaxy F22 model family `SM-E225*`, attached through ADB. An emulator does not satisfy this lane.

```powershell
adb devices -l
adb shell getprop ro.product.manufacturer
adb shell getprop ro.product.model
adb shell getprop ro.build.version.release
adb shell getprop ro.build.version.sdk
node tools/mobile/mobile-native-device-proof.mjs
```

Current result: `DEVICE_DEBUG_PASS`. On 2026-07-13, package `ai.veyviz.mobile.v1` version 0.1.0 was reinstalled and launched on Samsung SM-E225F / Android 13. The host/device APK hashes matched, cold launch completed in 1053 ms, Metro bundled 796 modules, and the PID-scoped crash scan was clean.

Still required on the final candidate: credentialed PKCE login/refresh/logout, KGF/Pukalakkatt positive and negative reads/actions, real SD WHEP playback, recording playback, export download/share, offline recovery, TalkBack/font/contrast/focus, memory/CPU/battery/jank, foreground/background teardown, safe logs, and production signing.

## Lane 5: iOS, Stores, Push, And Accessibility

iOS requires macOS/Xcode, physical iPhone coverage, VoiceOver, signing, TestFlight, privacy manifest and App Store checks. Android release requires production signing and Play Console checks. Push requires FCM and APNs registration, fanout, tap, revoke/unregister, wrong-tenant/device denial, and provider evidence on both platforms.

This lane is pending.

## Lane 6: Two-Tenant Live UAT

Run credentialed KGF and Pukalakkatt admin/viewer scripts in one evidence window. Prove positive access only to the active tenant and negative access to the other tenant for dashboard, cameras, alerts, acknowledge, recordings, exports, LPR, media, notifications, and device registration. Record safe request/audit references without tokens, credentials, media URLs, object refs, raw plate text, or private payloads.

This lane is pending.

## Lane 7: Canary And Rollback

Only after all local/device/live gates pass: build with Cloud Build, validate Terraform against the approved backend, deploy digest-pinned Helm with every mobile flag still off, prove web/runtime regression safety, then allowlist the smallest internal tenant/user set. Capture monitors and rehearse disabling flags/removing allowlists.

This lane is pending and must not begin while the decision is `NO_GO`.

## Final Local Gate

```powershell
pnpm --filter @veyviz/mobile test
pnpm --filter @veyviz/mobile typecheck
node --test tools/mobile/verify-release-evidence.test.mjs
node tools/mobile/verify-release-evidence.mjs
git diff --check
```

Add the focused owner, Gateway, contracts, architecture, Helm, and build commands used by the implementation before recording the consolidated result.
