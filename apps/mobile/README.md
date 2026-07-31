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

## Verification

Use `docs/mobile-v1/verification-lanes.md`.

```powershell
pnpm --filter @veyviz/mobile test
pnpm --filter @veyviz/mobile typecheck
node --test tools/mobile/verify-release-evidence.test.mjs
node tools/mobile/verify-release-evidence.mjs
```

Passing means the local client and reconciliation guard are consistent. It does not prove deployment, credentialed UAT, live media/export, iOS, push, or store readiness.
