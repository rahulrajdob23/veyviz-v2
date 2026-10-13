# Veyviz Mobile (`apps/mobile`)

The Veyviz Expo/React Native client. The interface is the v2 redesign under `src/redesign-v2/`; it is native throughout and is the only interface (DECISIONS.md MOBILE-003). This started life as a recovered client that hosted the Phase 1 Stitch screens in a WebView — that shell, and the Stitch source it hosted, were retired on 2026-07-31.

## Release Status

`NO_GO`. Additive mobile backend work was authorized on 2026-07-13, but deployment and distribution remain blocked.

The branch contains additive mobile API, owner-command, one-hop mobile-experience, WHEP, and authenticated recording-export streaming source. Do not interpret source presence or local tests as deployment proof. Immutable production images, default-off rollout proof, two-tenant live UAT, credentialed Galaxy F22 workflows, iOS/stores, push, canary, and rollback remain pending.

## Boundaries

- Build screens natively, against the v2 design system in `src/redesign-v2/design-system/`. The old rule here said the opposite — host the Stitch screens exactly, do not redesign them in native components — and it described a shell that no longer exists.
- Use only public HTTPS mobile API routes. Never access databases, storage, internal services, camera transports, MediaMTX, RTSP, object refs, or signed URLs directly.
- Keep tokens in device SecureStore/in-memory handoff state only.
- Fail closed when a capability or tenant is disabled.
- Preserve Product owner authority, permission/resource checks, audit, legal acceptance, media privacy, and tenant isolation.

## Local Development

Required origin:

```text
EXPO_PUBLIC_API_BASE_URL
```

Example:

```powershell
pnpm install
$env:EXPO_PUBLIC_API_BASE_URL = 'https://<approved-api-host>'
pnpm --filter @veyviz/mobile dev
```

Use HTTPS for API/auth/media workflows. Running the app locally does not establish backend or release evidence.

## Building An Installable App

There is no one-command release build, and the reason is an operator gap, not a missing script:
store distribution needs a Play Console entry and an Apple Developer Program membership, neither of
which has been supplied. An Expo account exists (`eas whoami` answers), but no EAS project has been
created for this app yet — `eas project:info` reports `EAS project not configured` — so `app.json`
carries no `extra.eas.projectId` and nothing can be built through EAS. `eas.json` already declares
the three profiles (`development-simulator`, `preview`, `production`); `submit.production` is
deliberately empty until those exist. Nothing in CI compiles the app, so **the app is not
compile-proven anywhere** — treat "tests pass" as saying nothing about whether it builds.

**Only the `production` profile points at `https://hub.veyviz.com`, and that host does not answer
yet.** The repo-wide rename to `hub.veyviz.com` landed in source under an explicit "no deploy", so
the edge cutover has not happened: the name resolves but the TLS handshake is reset before any
certificate is presented. An app built from that profile cannot reach the API at all, and no
installable build may be produced from it until the cutover is proven live — `/api/healthz` 200,
tenant OIDC discovery, mobile login, signaling. `development-simulator` and `preview` were moved to
`https://staging.veyviz.com`, which is the only environment and does serve;
`tools/buildProfiles.contract.test.mjs` is what holds each profile to the host it claims. This
paragraph said "all three" long after two of them had moved.

The one path that does work today produces an Android APK for internal proof only. It is signed
with a debug certificate and must never be handed to a customer.

```powershell
# 1. Copy this app to a SHORT path. Building inside the monorepo worktree fails:
#    the React Native CMake step exceeds the Windows path-length limit and dies
#    with an error that does not mention paths. E:\vz is the working convention.
#    Copy src/, plugins/, tools/, tests/, assets/, App.tsx, app.json,
#    app.config.js, index.js, package.json, eas.json, babel.config.js and the
#    jest configs. app.config.js is not optional: without it Expo resolves
#    app.json alone, so the copy carries no push credential wiring and none of
#    its refusals - prebuild and gradle both succeed and nothing says why the
#    APK cannot receive a notification.
#    Do NOT copy apps/mobile/metro.config.js across with it — it resolves the pnpm
#    workspace root as ../.., which from a drive-root folder is the drive itself,
#    and Node's ESM loader rejects the resulting paths. Use a plain
#    getDefaultConfig(__dirname) there instead.

# 2. Install dependencies IN THE COPY. It is a standalone npm project outside the
#    pnpm workspace, so it has no node_modules until this runs.
npm install

# 3. Generate the native project. --no-install because step 2 already did it.
npx expo prebuild --platform android --clean --no-install

# 4. Compile. PowerShell cannot execute the ./gradlew shell script; use the .bat.
cd android; .\gradlew.bat assembleRelease
# output: android/app/build/outputs/apk/release/app-release.apk
```

Record the SHA-256 of any APK put on a device. Two builds of "the same" commit are not
interchangeable evidence.

## Push Notifications (Android Only)

There is no Apple developer account, so nothing here configures an iOS or APNs credential.
Android needs two credentials and neither is committed:

- **The Firebase android config.** `app.config.js` reads its location from `GOOGLE_SERVICES_JSON`
  and puts it on `android.googleServicesFile`. That is the name EAS Build gives a file-type
  environment variable — EAS writes the file onto the build machine and sets the variable to where
  it landed. Locally, export the same variable pointing at your own copy before `expo prebuild`.
- **The Google service-account key for FCM V1.** This one never enters a build at all: it is
  uploaded once to EAS with `eas credentials` so Expo's push service can call FCM on our behalf.
  `eas.json` has no field for it, and the one service-account path it does define
  (`submit.<profile>.android.serviceAccountKeyPath`) is the Play Store upload key, which is a
  different credential for a different, unauthorised job.

Both paths are supplied out of band and must never be written into a tracked file.
`tools/pushCredentials.contract.test.mjs` fails if one is, or if the credential's own contents are.

**Push is still off, and turning it on is more than config.** The app only registers a handset when
`EXPO_PUBLIC_MOBILE_PUSH_ENABLED` is `true` _and_ `EXPO_PUBLIC_EAS_PROJECT_ID` is set
(`src/redesign-v2/push/registerDeviceForPush.ts`). No EAS project exists yet — `eas project:info`
reports `EAS project not configured` — so there is no project id to set, and no build profile sets
either variable. Switching push on without the Firebase config — or without the project id, or with
the variable pointed at the service-account key instead — now fails the config read rather than
producing an app that asks for notification permission and then receives nothing. Registering a
handset is also not delivery: the server side is `no-send`, and no notification has ever been sent.

## Verification

Use `docs/mobile-v1/verification-lanes.md`.

```powershell
pnpm --filter @veyviz/mobile test
pnpm --filter @veyviz/mobile typecheck
node --test tools/mobile/verify-release-evidence.test.mjs
node tools/mobile/verify-release-evidence.mjs
```

Passing means the local client and reconciliation guard are consistent. It does not prove deployment, credentialed UAT, live media/export, iOS, push, or store readiness.
