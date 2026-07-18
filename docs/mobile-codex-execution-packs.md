# Veyviz Native Mobile Codex Execution Packs

Historical planning record only. It does not prove implementation on the immutable canonical backend. `docs/mobile-v1/immutable-backend-reconciliation.md` supersedes all completion and readiness claims.

## Ground rule

A native mobile app is not a smaller web app.

The mobile app is a new client. It must talk to the existing backend only through safe APIs. The backend remains the source of truth. The mobile app must never directly access databases, storage buckets, camera streams, internal TCP services, Redis, Mongo, GCS, MediaMTX internals, or AI/CCTV services.

```text
Web App        Native Mobile App
   |                 |
   |                 |
   +------ API / Backend Layer ------ Database / Storage / AI / CCTV / Services
```

The goal is to let the backend safely serve both web and mobile without breaking the existing hosted web application.

---

# Pack 0 - Repo Safety And Baseline Verification

## Intent

Make sure the repo is healthy before adding or changing mobile/backend features.

## Scope

- Do not change product behavior.
- Do not change deployed infrastructure.
- Do not wire backend APIs yet.
- Verify the web app, shared package, and mobile package can be built or typechecked.

## Codex task

```text
Audit the current repository health before mobile backend integration. Run package install, shared build, web build, and mobile typecheck. Record failures exactly. Do not fix broad unrelated failures unless they directly block the mobile preview.
```

## Commands

```bash
pnpm install
pnpm --filter @veyviz/shared build
pnpm --filter @veyviz/web build
pnpm --filter @veyviz/mobile typecheck
```

## Acceptance criteria

- `pnpm-lock.yaml` is updated if new dependencies were added.
- `@veyviz/shared` builds.
- `@veyviz/web` build status is known.
- `@veyviz/mobile` typecheck status is known.
- Any failure is documented with exact command and error output.

## Guardrails

- Do not hide build errors by disabling TypeScript checks.
- Do not delete tests to make the build pass.
- Do not modify production deployment manifests.

---

# Pack 1 - Exact Screen Mobile Preview Packaging

## Intent

Finish the click-through mobile preview using the exact provided Stitch screens.

## Scope

- `apps/mobile` is the Expo/native mobile host.
- `apps/web/public/mobile-preview/stitch` serves exact static screen assets.
- No React Native recreation of screen UI.
- No copy, color, layout, spacing, or typography changes.

## Codex task

```text
Import the uploaded Stitch screen bundles into apps/web/public/mobile-preview/stitch, keep the exported file/folder names intact, and make apps/mobile load only those exact assets. Fix any typecheck errors in the mobile host without redesigning screens.
```

## Files to inspect

```text
apps/mobile/App.tsx
apps/mobile/src/stitch/screenHost.ts
apps/mobile/src/stitch/screenRegistry.ts
apps/mobile/src/stitch/types.ts
apps/web/public/mobile-preview/stitch/README.md
tools/mobile/import-stitch-assets.mjs
tools/mobile/import-additional-screens.mjs
```

## Commands

```bash
node tools/mobile/import-stitch-assets.mjs /path/to/stitch_screen_upload_manager.zip
node tools/mobile/import-additional-screens.mjs /path/to/additional_screens.zip
pnpm --filter @veyviz/mobile typecheck
pnpm --filter @veyviz/web dev
pnpm --filter @veyviz/mobile dev
```

## Acceptance criteria

- The preview starts at A02 Sign In.
- Login -> MFA -> Site Selection -> Dashboard works.
- Five tabs work: Live, Alerts, Dashboard, LNPR, Recordings.
- Analytics is not a sixth tab.
- Forensics route is not present in mobile v1.
- H15 Camera/Site Admin is not present in the mobile primary flow.
- Unsupported actions route to exact fallback/access/confirmation screens, not fake success.

## Guardrails

- Do not build replacement mobile UI components for existing screens.
- Do not add native popups for product states when an exact screen/sheet exists.
- Do not wire mobile directly to web page internals.

---

# Pack 2 - Web To Mobile Backend Readiness Audit

## Intent

Decide what the existing backend can safely support for native mobile and what needs a new mobile API facade.

## Scope

- Documentation and inventory only.
- No backend mutation yet.
- No mobile API implementation yet.

## Codex task

```text
Audit the existing backend and web application for native mobile readiness. Identify reusable APIs, APIs too heavy for mobile, missing mobile auth/session contracts, push notification gaps, stream-token/media gaps, offline/retry gaps, permission risks, and API versioning gaps.
```

## Files to inspect

```text
docs/mobile-web-readiness-audit.md
docs/architecture/current-boundary-inventory.md
docs/security/asvs/v5.0.0-L2/evidence/v8-authorization-review.md
docs/product-readiness/private-media-proxy-production-proof.md
docs/pwa-program/workstream-4-pwa-offline.md
services/api-gateway/src
apps/web/app/web-api
apps/web/lib
```

## Output file

```text
docs/mobile-web-readiness-audit.md
```

## Acceptance criteria

The audit clearly marks:

- Login readiness.
- Dashboard readiness.
- Alerts readiness.
- Live camera/stream token readiness.
- Recordings readiness.
- User profile/settings readiness.
- Push notification readiness.
- Device/session readiness.
- Permission enforcement readiness.
- API versioning readiness.
- Offline/network readiness.

## Guardrails

- Do not claim an API is mobile-ready unless request/response shape, auth, permissions, and error handling are known.
- Do not treat web BFF endpoints as mobile-ready by default.

---

# Pack 3 - Mobile API Contract Design

## Intent

Define stable `/api/mobile/v1` contracts before wiring the mobile app.

## Scope

- Contract design first.
- No direct database access from mobile.
- No internal service exposure to mobile.
- No breaking web API changes.

## Codex task

```text
Create the first Veyviz mobile API contract document for /api/mobile/v1. Define request/response shapes for auth, profile, dashboard, alerts, cameras, stream token, recordings, LNPR, push devices, notification read state, settings, and app version compatibility.
```

## Suggested output file

```text
docs/mobile-api-contract-v1.md
```

## Required API list

```text
POST /api/mobile/v1/auth/login
POST /api/mobile/v1/auth/refresh
POST /api/mobile/v1/auth/logout
POST /api/mobile/v1/auth/logout-all
GET  /api/mobile/v1/me
GET  /api/mobile/v1/sites
POST /api/mobile/v1/sites/select
GET  /api/mobile/v1/dashboard
GET  /api/mobile/v1/alerts
GET  /api/mobile/v1/alerts/{id}
POST /api/mobile/v1/alerts/{id}/acknowledge
GET  /api/mobile/v1/cameras
GET  /api/mobile/v1/cameras/{id}
POST /api/mobile/v1/cameras/{id}/stream-token
GET  /api/mobile/v1/recordings
GET  /api/mobile/v1/recordings/{id}
POST /api/mobile/v1/recordings/{id}/export
GET  /api/mobile/v1/lnpr/visits
GET  /api/mobile/v1/lnpr/vehicles/{plate}/history
POST /api/mobile/v1/devices/register
DELETE /api/mobile/v1/devices/unregister
GET  /api/mobile/v1/notifications
POST /api/mobile/v1/notifications/read
GET  /api/mobile/v1/app/config
```

## Acceptance criteria

Each endpoint includes:

- Purpose.
- Auth requirement.
- Permission requirement.
- Request shape.
- Response shape.
- Pagination/filter behavior where needed.
- Error shape.
- Cache/offline policy.
- Audit event requirement.

## Guardrails

- Keep responses phone-sized.
- Do not expose permanent camera or video URLs.
- Do not return desktop-only fields.
- Version all endpoints under `/api/mobile/v1`.

---

# Pack 4 - Native Mobile Authentication And Sessions

## Intent

Add safe mobile login/session behavior.

## Scope

- Token-based mobile auth.
- Refresh token flow.
- Device session tracking.
- Logout from current device.
- Logout from all devices.
- Session expiry handling.
- Backend permission checks remain mandatory.

## Codex task

```text
Design and implement the backend foundation for mobile auth under /api/mobile/v1/auth. Use token-based auth suitable for native mobile. Add refresh, logout, logout-all, session expiry, and device-session tracking. Do not weaken existing web auth.
```

## Suggested backend concepts

```text
mobile_sessions
mobile_devices
refresh_token_hash
revoked_at
last_seen_at
app_version
platform
```

## Acceptance criteria

- Login returns access token and refresh token.
- Refresh token can be rotated.
- Logout revokes current mobile session.
- Logout-all revokes all sessions for the user.
- Expired/revoked users cannot call mobile APIs.
- Tenant/site/role context is present in API evaluation.
- Web auth continues working.

## Guardrails

- Never store plaintext refresh tokens.
- Never trust mobile-hidden buttons as permission enforcement.
- Never store user passwords locally.

---

# Pack 5 - Profile, Tenant, Site, And Dashboard APIs

## Intent

Give mobile the minimum context required after login.

## Scope

- User profile.
- Allowed tenants/sites.
- Selected site.
- Feature flags.
- Dashboard summary optimized for mobile.

## Codex task

```text
Implement /api/mobile/v1/me, /api/mobile/v1/sites, and /api/mobile/v1/dashboard using existing backend services. Responses must be small and mobile-specific. Do not return desktop dashboard payloads directly.
```

## Mobile dashboard should include

```text
activeAlertsCount
criticalAlertCard
camerasOnlineCount
camerasOfflineCount
recentLnprHits
recentRecordings
notificationCount
selectedSite
userRole
```

## Acceptance criteria

- User sees only allowed tenants/sites.
- Dashboard response is small.
- Empty state works.
- Permission denied is explicit.
- Dashboard loads under poor network conditions with clear timeout/error behavior.

## Guardrails

- Do not return full desktop tables.
- Do not return hidden/admin-only fields.

---

# Pack 6 - Alerts And Alert Actions

## Intent

Support the core mobile alert review workflow.

## Scope

- Alerts list.
- Alert detail.
- Evidence metadata.
- Acknowledge action only when backend is ready.
- Phase 2 actions remain backend-pending until implemented.

## Codex task

```text
Implement mobile alert read APIs and define alert action contracts. The list must be paginated and small. The detail API must include only mobile-needed evidence metadata. Acknowledge must be permission-checked and idempotent if implemented.
```

## Endpoints

```text
GET /api/mobile/v1/alerts
GET /api/mobile/v1/alerts/{id}
POST /api/mobile/v1/alerts/{id}/acknowledge
```

## Acceptance criteria

- Alert list paginates.
- Severity/status filters work.
- Wrong tenant/site returns 403 or not found according to security policy.
- Duplicate acknowledge does not create inconsistent state.
- Mobile never shows fake success.

## Guardrails

- Backend must check tenant, site, role, and alert permissions.
- Mobile may hide action buttons, but backend remains the authority.

---

# Pack 7 - Cameras, Live View, And Stream Tokens

## Intent

Allow mobile users to view authorized cameras safely.

## Scope

- Camera list.
- Camera detail.
- Short-lived stream token.
- No permanent raw RTSP/internal URLs.

## Codex task

```text
Implement mobile camera list/detail and stream-token APIs. The stream-token endpoint must check tenant, site, role, camera permission, user status, and subscription/license status before returning a short-lived token or proxy URL.
```

## Endpoints

```text
GET /api/mobile/v1/cameras
GET /api/mobile/v1/cameras/{id}
POST /api/mobile/v1/cameras/{id}/stream-token
```

## Acceptance criteria

- Unauthorized camera access is blocked.
- Token expires quickly.
- Token is never cached.
- Stream view is audited.
- Mobile handles buffering/failure cleanly.

## Guardrails

- No direct MediaMTX/RTSP/internal URL leakage.
- No permanent signed URLs.
- No cache of stream tokens.

---

# Pack 8 - Recordings And Evidence Export

## Intent

Support mobile evidence retrieval without advanced forensics.

## Scope

- Recordings list.
- Recording metadata.
- Export setup/progress/complete.
- No advanced forensics workspace in mobile v1.
- No clip trim or legal hold in mobile v1.

## Codex task

```text
Implement mobile recording metadata and export APIs. Do not add forensics workspace, legal hold, trim, or delete flows to mobile v1. Mobile should request export through backend and receive a safe, permission-checked result.
```

## Endpoints

```text
GET /api/mobile/v1/recordings
GET /api/mobile/v1/recordings/{id}
POST /api/mobile/v1/recordings/{id}/export
GET /api/mobile/v1/exports/{id}
```

## Acceptance criteria

- Recording list is paginated.
- Expired/restricted recordings show correct error.
- Export request is audited.
- Download URL is short-lived or proxied.
- Share/copy link is disabled unless backend supports it safely.

## Guardrails

- No direct bucket URLs.
- No advanced forensics route in mobile v1.
- No destructive delete route in mobile v1.

---

# Pack 9 - LNPR / LPR Mobile APIs

## Intent

Support standard plate review and critical hit triage.

## Scope

- Visit list.
- Plate detail.
- Critical plate hit triage.
- Vehicle history.
- Read-only watchlist in mobile v1.

## Codex task

```text
Implement mobile LNPR/LPR read APIs for visit list, plate detail, hit triage, and vehicle history. Keep watchlist mutation out of mobile v1 unless explicitly approved.
```

## Endpoints

```text
GET /api/mobile/v1/lnpr/visits
GET /api/mobile/v1/lnpr/visits/{id}
GET /api/mobile/v1/lnpr/vehicles/{plate}/history
GET /api/mobile/v1/lnpr/analytics
```

## Acceptance criteria

- Standard visit opens standard detail.
- Watchlist hit opens critical triage.
- Vehicle history is scoped by tenant/site permission.
- Watchlist add/edit/delete is not enabled in mobile v1.

## Guardrails

- Do not expose full watchlist mutation from mobile v1.
- Do not expose cross-tenant plate history.

---

# Pack 10 - Push Notifications And Deep Links

## Intent

Support mobile push notifications and notification tap routing.

## Scope

- Device push token registration.
- Device token deletion on logout.
- Notification read state.
- Push tap resolver.
- Permission-aware routing.

## Codex task

```text
Implement mobile device registration and notification read APIs. Add push notification payload contracts for alert, plate hit, camera, and recording events. Notification taps must resolve to the right mobile screen only after auth and permission checks.
```

## Endpoints

```text
POST /api/mobile/v1/devices/register
DELETE /api/mobile/v1/devices/unregister
GET /api/mobile/v1/notifications
POST /api/mobile/v1/notifications/read
POST /api/mobile/v1/notifications/resolve
```

## Acceptance criteria

- Logout removes or revokes device push token.
- Role changes stop restricted notifications.
- Disabled tenants/institutions stop notifications.
- Tapping a notification while logged out asks for login first.
- Resolver failure opens permission/session/API fallback.

## Guardrails

- Never route to restricted alert/camera without backend permission check.
- Never keep sending pushes to revoked sessions.

---

# Pack 11 - Offline, Retry, And Network Reliability

## Intent

Make mobile behavior safe on unstable networks.

## Scope

- Network timeout rules.
- Retry rules.
- Duplicate tap protection.
- Offline state.
- App background/foreground behavior.
- No fake success.

## Codex task

```text
Add a mobile network and retry policy. Every mobile mutation must have pending, success, failed, and retry behavior. Never show success unless backend confirms success. Never cache stream tokens or sensitive media URLs.
```

## Acceptance criteria

- No internet opens offline state.
- API timeout opens retry state.
- Duplicate taps are ignored or idempotent.
- App close during request does not create fake success.
- Video buffering errors are visible and retryable.

## Guardrails

- Do not queue risky mutations unless explicitly approved.
- Do not cache auth pages, tokens, stream tokens, or signed URLs.

---

# Pack 12 - Security, Privacy, And Audit

## Intent

Ensure native mobile does not weaken Veyviz security.

## Scope

- Secure token storage.
- HTTPS only.
- Local cache clearing.
- Device/session management.
- Audit logs.
- Permission checks.
- Sensitive video access tracking.

## Codex task

```text
Create and implement the mobile security checklist. Add or verify backend audit events for camera view, alert view/action, recording view, export, failed permission checks, login, refresh, logout, device registration, and push notification resolution.
```

## Acceptance criteria

- Tokens are stored securely on-device.
- Logout clears tokens and sensitive cache.
- Backend logs who viewed which camera and recording.
- Backend logs who exported evidence.
- Old tokens stop working after logout.
- Deleted/disabled users cannot call APIs.
- Tenant crossing is blocked.

## Guardrails

- No database access from mobile.
- No storage bucket access from mobile.
- No direct internal service calls from mobile.

---

# Pack 13 - Testing And Release Readiness

## Intent

Prove the native mobile app is ready for pilot release.

## Scope

- Backend API tests.
- Contract tests.
- Mobile UI/navigation tests.
- Device tests.
- Poor-network tests.
- Push tests.
- Security tests.
- UAT.

## Codex task

```text
Build a mobile release readiness test suite and runbook. Include backend API tests, mobile contract tests, Expo/mobile smoke tests, device matrix, poor network tests, push notification tap tests, and security permission tests.
```

## Minimum test matrix

```text
Android low/mid/high device
Recent iPhone
Older supported iPhone
Poor network
No network
App background/foreground
Push tap while logged in
Push tap while logged out
Wrong tenant camera access
Expired stream token
Logout token revocation
```

## Acceptance criteria

- All Phase 1 flows pass.
- Mobile API contract tests pass.
- Permission tests pass.
- Push notification tests pass.
- Stream token expiry tests pass.
- UAT users can complete the operator workflow.

## Guardrails

- Do not test only on one developer machine.
- Do not promote to production without staging validation.
- Do not mark release ready if backend permission tests are incomplete.

---

# Recommended first production mobile release

Ship only the operator-focused app first:

```text
1. Login
2. Site selection
3. Dashboard summary
4. Alerts list
5. Alert detail
6. Evidence viewer
7. Live camera list/detail
8. LNPR review
9. Recordings list/export
10. Push notifications
11. Profile/security/sessions/logout
```

Keep these web-only until a later release:

```text
- Forensics workspace
- Camera/site admin
- Calibration/drawing tools
- Device provisioning
- Tenant setup
- Billing
- Heavy reports
- Legal hold/retention admin
- Destructive recording admin
```
