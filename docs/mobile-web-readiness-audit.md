# Veyviz Web To Native Mobile Readiness Audit

Historical web/design audit only. It is not mobile backend, device, security, UAT, canary, or store evidence. See `docs/mobile-v1/immutable-backend-reconciliation.md`.

## Executive Summary

The Veyviz backend has the right domain foundations for a native mobile client, but it is not yet safe to wire the app directly to web or platform-shaped endpoints.

Native mobile must use a versioned backend facade under `/api/mobile/v1`. The facade should reuse existing API Gateway guards and services, return phone-sized DTOs, and keep databases, storage buckets, camera streams, Redis, Mongo, GCS, MediaMTX internals, and internal AI/CCTV services behind the backend.

## Readiness Matrix

| Area | Status | Reusable foundation | Mobile gap |
| --- | --- | --- | --- |
| Login | Partial | API Gateway OIDC bearer guard, roles, permissions, tenant context, revocation checks | Native PKCE/login, refresh rotation, logout-all, mobile session/device model |
| Dashboard | Partial | `services/api-gateway/src/api/dashboard` snapshot/history/events | Phone-sized dashboard summary and mobile cache policy |
| Alerts | Partial | `services/api-gateway/src/api/alerts`, scoped camera resolution, media URL sanitization | Mobile alert detail, idempotent acknowledge contract, push/read-state linkage |
| Live cameras and stream tokens | Partial | `services/api-gateway/src/api/cameras`, `services/api-gateway/src/api/live`, camera authorization | Mobile-safe short-lived stream token/proxy contract; no RTSP/private credential leakage |
| Recordings | Partial | `services/api-gateway/src/api/recordings`, authenticated media proxy under `api/media` | Mobile recording detail, export jobs, export progress, no direct bucket URLs |
| Profile and settings | Partial | `services/api-gateway/src/api/iam` me/session surfaces | Phone-sized `/me`, selected site, feature flags, app config, mobile device/session state |
| Push notifications | Not ready | Alert/LNPR/realtime foundations exist | Device token registration, unregister, resolver, notification list/read APIs |
| Device and sessions | Not ready | IAM account sessions exist | `mobile_devices` and `mobile_sessions` equivalent contract is missing |
| Permission enforcement | Mostly ready | Global `OidcGuard`, `RolesGuard`, `PermissionsGuard`, tenant decorator | Endpoint-by-endpoint mobile tests for denials and tenant crossing |
| API versioning | Not ready | API Gateway route grouping exists | No `/api/mobile/v1` module or contract implementation yet |
| Offline and network reliability | Partial | PWA offline work separates safe cached metadata from forbidden token/media caching | Native retry, duplicate mutation, backgrounding, no-network, and cache invalidation rules |

## Existing Backend Assets To Reuse

- Auth guard stack in `services/api-gateway/src/app.module.ts` and `services/api-gateway/src/auth`.
- IAM `GET /api/iam/me` and account session endpoints in `services/api-gateway/src/api/iam`.
- Site reads in `services/api-gateway/src/api/sites`.
- Dashboard reads in `services/api-gateway/src/api/dashboard`.
- Alert reads/stats/create support in `services/api-gateway/src/api/alerts`.
- Camera registry and live access helpers in `services/api-gateway/src/api/cameras` and `services/api-gateway/src/api/live`.
- Recording metadata and media protection in `services/api-gateway/src/api/recordings` and `services/api-gateway/src/api/media`.
- LNPR/LPR reads and routing in `services/api-gateway/src/api/lpr`.
- WebSocket ticket service in `services/api-gateway/src/api/ws` for future realtime/mobile notification plumbing.

## Findings

### 1. `/api/mobile/v1` Is Required

The existing web and platform APIs are not automatically mobile-ready. Mobile apps stay installed across backend releases, so the contract needs stable versioning, explicit DTOs, and compatibility rules.

### 2. Auth Must Be Native-Aware

The gateway already knows how to validate bearer tokens and enforce tenant/permission context. Mobile still needs native login/session behavior: PKCE, refresh rotation, device-scoped logout, logout-all, token revocation, and server-owned session state.

### 3. Media Must Stay Backend-Owned

The mobile app must never receive permanent camera URLs, RTSP credentials, bucket object keys, or signed storage URLs. Stream and recording access should be short-lived, permission-checked, audited, and `no-store`.

### 4. Mobile Responses Must Be Smaller

Dashboard, alerts, cameras, recordings, and LNPR responses should carry only what the phone screen needs. Desktop admin controls, large tables, and internal diagnostic fields should stay out of mobile v1 unless explicitly contracted.

### 5. Push And Notification State Are Missing

The backend does not yet expose device token registration, unregister, notification list, notification read state, or permission-aware deep-link resolution for mobile.

### 6. Offline Rules Need Native Enforcement

Mobile may cache bounded metadata for approved read screens. It must not cache auth tokens in plain storage, stream tokens, media URLs, video bytes, audit payloads, or failed mutation success states. Mutations must be idempotent or return explicit retryable errors.

## Mobile V1 Boundary

Include:

- Sign in, MFA, site selection, profile, security, sessions, help.
- Dashboard summary.
- Live camera list, detail, and stream-token/proxy handoff.
- Alert inbox, alert detail, evidence view, and acknowledge attempt.
- LNPR visits, visit detail, plate history, and hit triage reads.
- Recordings list, recording detail, export request/progress.
- Push device registration, notifications, read state, resolver.
- Offline/error/session-expired/cache fallback states.

Exclude:

- Forensics workspace and forensics playback.
- H15 camera/site administration if it appears in a later screen pack.
- H14 user/role management.
- H16 watchlist administration.
- H17 audit-log browsing.
- Destructive recording administration.
- Tenant/user/admin configuration.

## Recommended First Implementation Slice

1. Keep exact Stitch preview assets working and scoped to mobile v1.
2. Publish `/api/mobile/v1` contract before backend code.
3. Add API Gateway mobile module under `services/api-gateway/src/api/mobile`.
4. Implement auth/session/device foundation first.
5. Add read-only profile, sites, dashboard, alerts, cameras, recordings, and LNPR.
6. Add push and notification state after device/session storage is ready.
7. Add mobile-specific tests for permissions, tenant crossing, cache headers, audit events, and retry behavior.

## Current Verdict

Veyviz is backend-ready enough to start a native mobile facade. It is not ready for direct native mobile wiring until `/api/mobile/v1` exists and the missing auth, device, push, stream-token, export, offline, audit, and contract-test pieces are implemented.
