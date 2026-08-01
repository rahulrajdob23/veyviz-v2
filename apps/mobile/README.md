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
store distribution needs an Expo account/project, a Play Console entry, an Android signing key
and an Apple Developer Program membership, none of which have been supplied. `eas.json` already
declares the three profiles (`development-simulator`, `preview`, `production`); `submit.production`
is deliberately empty until those exist. Nothing in CI compiles the app, so **the app is not
compile-proven anywhere** — treat "tests pass" as saying nothing about whether it builds.

**All three profiles point at `https://hub.veyviz.com`, and that host does not answer yet.** The
repo-wide rename to `hub.veyviz.com` landed in source under an explicit "no deploy", so the edge
cutover has not happened: the name resolves but the TLS handshake is reset before any certificate
is presented, while the pre-rename host it replaced still serves normally. An app built from these
profiles today cannot reach the API at all. No installable build may be produced from them until
the cutover is proven live — `/api/healthz` 200, tenant OIDC discovery, mobile login, signaling.

The one path that does work today produces an Android APK for internal proof only. It is signed
with a debug certificate and must never be handed to a customer.

```powershell
# 1. Copy this app to a SHORT path. Building inside the monorepo worktree fails:
#    the React Native CMake step exceeds the Windows path-length limit and dies
#    with an error that does not mention paths. E:\vz is the working convention.
#    Copy src/, plugins/, tools/, tests/, assets/, App.tsx, app.json, index.js,
#    package.json, eas.json, babel.config.js and the jest configs.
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

## Verification

Use `docs/mobile-v1/verification-lanes.md`.

```powershell
pnpm --filter @veyviz/mobile test
pnpm --filter @veyviz/mobile typecheck
node --test tools/mobile/verify-release-evidence.test.mjs
node tools/mobile/verify-release-evidence.mjs
```

Passing means the local client and reconciliation guard are consistent. It does not prove deployment, credentialed UAT, live media/export, iOS, push, or store readiness.
