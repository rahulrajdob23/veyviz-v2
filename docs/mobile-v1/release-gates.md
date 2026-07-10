# Veyviz Mobile v1 Release Gates

Status: not release-ready.

Source of truth for this slice: `docs/mobile-codex-execution-packs.md` Pack 13 plus `docs/mobile-v1/execution-tracker.md`. These gates must all pass before mobile v1 can move beyond an internal/pilot canary.

## Go / No-Go

| Gate | Required evidence | Current status |
| --- | --- | --- |
| Web non-regression | Web build plus focused regression checks still pass after mobile changes | Partial; `check:mobile-v1:web-nonregression` guards local isolation, pending final release run |
| Mobile API contract | `/api/mobile/v1` contract, envelope, feature-flag, no-store, resource-scope, tenant-denial, local endpoint-audit inventory, and audit tests pass | Partial; live data-backed e2e/audit matrix pending |
| Native app contract | Mobile app uses only `/api/mobile/v1`; auth, refresh, logout, cache clearing, path rejection, offline behavior, and native media boundary checks pass | Partial; real device smoke pending |
| Auth and device proof | Real OIDC PKCE login, refresh, logout, logout-all, disabled-user denial, and stable per-install device identity pass on iOS and Android | Blocked pending device proof |
| Media proof | Live WHEP playback and recording playback/export download work on iOS and Android without exposing stream/storage refs | Partial; native WebRTC adapter, lifecycle teardown, selection handles, download, and share boundaries are wired locally. Blocked pending real camera/device playback and share proof |
| Push proof | Device registration, push fanout, push tap while logged in/out, permission recheck, and revoked-device denial pass | Partial; `expo-notifications` and BFF-resolved cold/warm tap handling are wired locally, while `check:mobile-v1:push-provider-readiness` covers sender readiness. Blocked pending live provider configuration/canary proof plus parked FCM/APNs/test-device inputs |
| Performance proof | Dashboard, live groups, alerts, recordings, LNPR, occupancy, and operations summaries stay bounded at real tenant volumes | Partial; local boundedness gate exists, real tenant load proof remains blocked |
| UAT proof | Operators complete the approved mobile v1 workflow without fake success or web-only fallback paths | Partial; UAT script set and UAT evidence plan exist, real device/operator run pending |
| Canary proof | Feature flags remain off by default, then pass internal allowlist and pilot-tenant canary with monitored rollback path | Partial; canary/rollback plan, canary evidence plan, and observability evidence plan exist, execution evidence pending |
| External proof | OIDC, device, push, camera/WHEP, storage/export, and canary evidence refs are supplied outside the repo | Blocked pending inputs |

## Backend Gates

- `MOBILE_API_V1_ENABLED` is disabled by default and tenant-allowlisted before any live exposure.
- Optional mobile features stay independently gated: push, LNPR, recording export, recording export worker, stream token, WHEP playback, and analytics summaries.
- Exact feature flags required for release control: `MOBILE_API_V1_ENABLED`, `MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_PUSH_ENABLED`, `MOBILE_STREAM_TOKEN_ENABLED`, `MOBILE_RECORDING_EXPORT_ENABLED`, `MOBILE_LNPR_ENABLED`, `MOBILE_OCCUPANCY_ANALYTICS_ENABLED`, and `MOBILE_OPERATIONS_ANALYTICS_ENABLED`.
- Every mobile endpoint returns the standard `{ data, meta }` or `{ error }` envelope.
- Sensitive reads and all auth/device/media/export mutation flows are `Cache-Control: no-store`.
- Tenant isolation, resource-scope denial, wrong-role denial, missing-permission denial, audit writes, and sensitive-data redaction pass for every mobile endpoint against data-backed fixtures.
- `pnpm run check:mobile-v1:endpoint-audit-coverage` passes and confirms local endpoint-family coverage is inventoried while live data-backed e2e/audit readback remains pending.
- `pnpm run check:mobile-v1:endpoint-live-evidence-plan` passes and confirms the live endpoint/audit evidence intake checklist is complete without storing secrets or raw production data in source.
- `pnpm run check:mobile-v1:load-evidence-plan` passes and confirms the live pilot-volume performance evidence checklist is complete without storing secrets, tokens, media refs, bucket/object keys, or raw plate data in source.
- `pnpm run check:mobile-v1:load-tooling` passes and confirms the checked-in k6 mixed pilot covers all eight bounded mobile surfaces with fixed thresholds; a real run must then pass `check:mobile-v1:load-summary` before its artifact can enter the final manifest.
- `pnpm run check:mobile-v1:canary-evidence-plan` passes and confirms phase-by-phase canary, rollback, monitor, feature-flag, and safe artifact evidence requirements are complete without storing secrets or production payloads in source.
- `pnpm run check:mobile-v1:uat-evidence-plan` passes and confirms real-device UAT artifact shape, device matrix, no-go conditions, request/audit IDs, and safe redaction requirements are complete without storing secrets or production payloads in source.
- `pnpm run check:mobile-v1:observability-evidence-plan` passes and confirms mobile rollout monitors, log queries, audit readback, web smoke, rollback signals, and safe artifact requirements are complete without storing secrets or production payloads in source.
- `pnpm run check:mobile-v1:release-evidence-index` passes and confirms every release Definition of Done row is mapped to current proof, missing live proof, safe artifact paths, and a not-release-ready status until all rows have same-window evidence.
- `pnpm run check:mobile-v1:release-evidence-finalizer` passes and confirms the final manifest validator rejects missing DoD rows, missing evidence areas, unsafe refs, secrets, raw media/plate/provider payload hints, and non-same-window evidence before any release status change.
- `pnpm run release:mobile-v1:promote:check -- --manifest artifacts/mobile-v1/release-final/manifest.json` is the only local mobile-promotion gate; it requires a real `advance` manifest, dereferences all required evidence, rejects templates, and is intentionally separate from ordinary web deployment.
- `pnpm run check:mobile-v1:release-evidence-bundle-index` passes and confirms the redacted artifact bundle maps all final evidence refs and 13 DoD row summaries before the manifest is assembled.
- `pnpm run check:mobile-v1:release-manifest-template` passes and confirms the generated final manifest scaffold stays held, safe, and structurally compatible with the finalizer.
- `pnpm run check:mobile-v1:release-evidence-manifest-contract` passes and confirms the final manifest contract mirrors the finalizer-required evidence areas, 13 DoD rows, safe refs, required checks, and forbidden content list.
- `pnpm run check:mobile-v1:operator-inputs-template` passes and confirms the operator-input scaffold stays template-only, held, safe-ref-only, and written to `artifacts/mobile-v1/operator-inputs/operator-inputs.template.json` when generated.
- `pnpm run check:mobile-v1:operator-proof-request` passes and confirms parked operator-owned blockers are concrete asks with safe `ticket://mobile-v1/`, `evidence://mobile-v1/`, and `artifact:artifacts/mobile-v1/` references before live proof resumes.
- `pnpm run check:mobile-v1:live-proof-preflight` passes and confirms live proof must not start until OIDC, device, WHEP, recording, storage, push, pilot-volume, UAT, monitoring/audit, and canary/rollback refs exist safely.
- `pnpm run check:mobile-v1:push-provider-readiness` passes and confirms push remains disabled/fail-closed without explicitly enabled sender/provider configuration, while live FCM/APNs delivery remains pending.
- `pnpm run check:mobile-v1:web-nonregression` passes and confirms mobile remains isolated from web routes plus final web regression proof remains required.
- `pnpm run check:mobile-v1:schema-foundation` passes and confirms additive mobile preferences, pins, and idempotency storage are registered without touching web schemas.
- Mobile BFF responses fail closed if downstream services return a different tenant, camera, recording, alert, LNPR visit, notification, or device identity than the mobile request expects.
- Mobile stream, playback, and export routes never expose RTSP, MediaMTX internals, storage refs, signed URLs, `/api/media`, `/web-api`, bucket names, object keys, or permanent media URLs.

## Native Gates

- Native app calls only `/api/mobile/v1`; direct or encoded `/api/*`, `/web-api/*`, traversal, and Windows-style path drift stay rejected before fetch.
- Auth material stays in secure native storage, not WebView state or offline metadata cache.
- Refresh failure, logout, logout-all, and cache clear remove auth material, cached sensitive state, push/device session state as applicable, and in-memory media handoffs.
- Offline mode marks reads stale and never reports fake mutation success.
- Exact Stitch screens consume sanitized native-owned state for dashboard, live, alerts, LNPR, recordings, notifications, profile, and site selection on real devices.
- Media/export handoffs stay native-owned and method-local where required; WebView-visible state remains token-free and URL-free.
- `pnpm run check:mobile-v1:native-screen-bridge` passes and confirms the exact-screen registry, A02 entry, five phase-1 tab roots, action nonce/current-screen binding, phase-2 admin/reference blocks, sanitized state injection, and approved screen-to-Mobile-BFF resource mapping remain locally proven.
- `pnpm run check:mobile-v1:native-media-boundary` passes and continues to reject local source/doc drift for WHEP, recording playback, export download, method-local tokens, no WebView/offline token persistence, and no RTSP/MediaMTX/storage refs.
- `pnpm run check:mobile-v1:native-device-proof-tool` passes and confirms the native device proof probe, redaction, Android/iOS device detection, generated preflight artifact path, and docs wiring exist. It does not replace real iOS/Android proof.

## Release Rule

Do not mark mobile v1 production-ready while any blocker remains open in performance, real device smoke, media playback/export, push fanout, endpoint e2e/audit matrix, UAT, canary, rollback, or external proof inputs.
