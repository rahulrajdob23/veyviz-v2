# Veyviz Mobile (`apps/mobile`)

Recovered Expo/React Native client for the exact Veyviz Phase 1 Stitch screens.

## Release Status

`NO_GO`. Additive mobile backend work was authorized on 2026-07-13, but deployment and distribution remain blocked.

The branch contains additive mobile API, owner-command, one-hop mobile-experience, WHEP, and authenticated recording-export streaming source. Do not interpret source presence or local tests as deployment proof. Immutable production images, default-off rollout proof, two-tenant live UAT, credentialed Galaxy F22 workflows, iOS/stores, push, canary, and rollback remain pending.

## Boundaries

- Host exact recovered Stitch screens; do not redesign them in native components.
- Use only public HTTPS mobile API routes. Never access databases, storage, internal services, camera transports, MediaMTX, RTSP, object refs, or signed URLs directly.
- Keep tokens in device SecureStore/in-memory handoff state only; never expose them to Stitch/WebView state.
- Fail closed when a capability or tenant is disabled.
- Preserve Product owner authority, permission/resource checks, audit, legal acceptance, media privacy, and tenant isolation.

## Local Development

Required origins:

```text
EXPO_PUBLIC_STITCH_ASSET_BASE_URL
EXPO_PUBLIC_API_BASE_URL
```

Example:

```powershell
pnpm install
$env:EXPO_PUBLIC_STITCH_ASSET_BASE_URL = 'http://<reachable-host>:3000/mobile-preview/stitch'
$env:EXPO_PUBLIC_API_BASE_URL = 'https://<approved-api-host>'
pnpm --filter @veyviz/mobile dev
```

Use HTTPS for API/auth/media workflows. A local screen host does not establish backend or release evidence.

## Verification

Use `docs/mobile-v1/verification-lanes.md`.

```powershell
pnpm --filter @veyviz/mobile test
pnpm --filter @veyviz/mobile typecheck
node --test tools/mobile/verify-release-evidence.test.mjs
node tools/mobile/verify-release-evidence.mjs
```

Passing means the local client and reconciliation guard are consistent. It does not prove deployment, credentialed UAT, live media/export, iOS, push, or store readiness.
