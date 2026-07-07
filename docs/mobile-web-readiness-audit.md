# Veyviz Web To Native Mobile Readiness Audit

## Human summary

The current Veyviz web stack has many of the backend building blocks needed for a native mobile app, but it is not yet mobile-ready as a clean product API.

The web app should not be copied directly into mobile. The right path is to add a small mobile API layer that returns only what the phone needs.

## Current strengths

### Existing services cover the main business domains

The architecture inventory shows separate service packages for alerts, analytics, API gateway, recordings, reports, topology, watchlist, and web. That means the product already has the major backend domains a mobile app will need.

### API Gateway already groups major platform responsibilities

The API gateway route groups already cover dashboard/live-state reads, alerts, recordings, watchlist, topology, analytics, reports, and forensics. For mobile v1, we will use the relevant groups only: dashboard, live/cameras, alerts, recordings, LNPR/analytics, profile/settings, and notifications.

### Authorization exists and should stay backend-owned

The security review says the product uses permission strings such as `service.resource.action`, with gateway-level permission checks and tenant context forwarding. This is the right foundation. Mobile may hide buttons, but backend must still decide whether the user can see a site, camera, alert, or recording.

### Media handling has a safer direction

The media proof says human UI media reads now go through authenticated Veyviz proxy routes instead of direct GCS signed read URLs. That is good for mobile because the phone should not receive permanent raw camera/video URLs.

### Offline thinking exists in the web/PWA work

The PWA offline document already separates what can be cached from what must never be cached. It specifically says stream tokens, websocket tickets, TURN credentials, and signed recording URLs should never be cached.

## Gaps before native mobile backend wiring

### 1. No dedicated `/api/mobile/v1` layer yet

The backend has many platform APIs and internal commands, but the mobile app needs a clean mobile contract such as:

- `POST /api/mobile/v1/auth/login`
- `POST /api/mobile/v1/auth/refresh`
- `GET /api/mobile/v1/dashboard`
- `GET /api/mobile/v1/alerts`
- `GET /api/mobile/v1/cameras`
- `GET /api/mobile/v1/cameras/{id}/stream-token`
- `GET /api/mobile/v1/recordings`
- `POST /api/mobile/v1/devices/push-token`

Mobile should not call every desktop web endpoint directly.

### 2. Mobile login/session contract is not defined yet

The native app needs token-based auth, refresh token handling, logout from this device, logout from all devices, session expiry, and possibly biometric app unlock. Web session behavior is not enough by itself.

### 3. Push notification backend is not ready as a mobile contract

Mobile needs device registration, unregister, notification read state, token revocation on logout, and permission-aware alert routing.

Required endpoints:

- `POST /api/mobile/v1/devices/register`
- `DELETE /api/mobile/v1/devices/unregister`
- `POST /api/mobile/v1/notifications/read`

### 4. Mobile data shapes need to be smaller

Desktop dashboards can carry large tables and admin controls. Mobile needs small summaries:

- active alerts count
- critical alert cards
- cameras online/offline
- latest LNPR hits
- recent recordings
- notification count
- user role/site context

### 5. Network failure behavior needs explicit mobile rules

Mobile must handle slow network, dropped network, duplicate taps, app backgrounding, video buffering, and retries. Existing PWA offline thinking helps, but native mobile needs its own request/retry rules.

### 6. Mobile video access must be short-lived

The current private media proxy direction is good. Native mobile should request short-lived stream tokens or proxy URLs and never store permanent stream URLs locally.

### 7. API versioning is required

Mobile apps stay installed for months. Backend should support `/api/mobile/v1` and keep it stable while future `/api/mobile/v2` evolves.

## Mobile v1 product boundary

Native mobile v1 should be smaller than web.

Include:

- login and site selection
- dashboard summary
- live camera list and camera detail
- alert review
- evidence viewer
- LNPR review
- recordings list and export flow
- notifications
- profile, security, sessions, cache, privacy, help

Do not include:

- forensics workspace
- forensics playback route
- camera/site administration
- legal hold or retention admin
- destructive recording administration
- complex tenant/user administration

Those remain web/admin workflows unless separately approved.

## Recommended implementation order

1. Finish exact-screen mobile preview packaging.
2. Add `/api/mobile/v1/auth/*` for native login and refresh.
3. Add `/api/mobile/v1/me` for profile, role, tenant, site access, and feature flags.
4. Add `/api/mobile/v1/dashboard` with a phone-sized response.
5. Add `/api/mobile/v1/alerts` and alert detail read API.
6. Add `/api/mobile/v1/cameras` and stream-token API.
7. Add `/api/mobile/v1/lnpr` read APIs.
8. Add `/api/mobile/v1/recordings` metadata and export APIs.
9. Add push device registration and notification resolver APIs.
10. Add mobile audit logging for camera view, clip view, export, and alert action attempts.

## Readiness verdict

The web application is a good base for native mobile because the main service domains, permission model, media proxy direction, and offline thinking already exist.

It is not yet ready for direct native mobile wiring because the API surface is still web/platform-shaped. The next backend task is to create a clean `/api/mobile/v1` facade that uses the existing services but returns smaller, stable, mobile-specific responses.
