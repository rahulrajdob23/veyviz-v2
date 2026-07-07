# Workstream 5: Security And Compliance

## Scope and baseline

This deliverable covers the current `apps/web` auth/session model, client persistence, service-worker boundaries, logout behavior, and replay audit requirements for the PWA rollout.

Primary source areas:

- `apps/web/pages/api/auth/[...nextauth].ts`
- `apps/web/middleware.ts`
- `apps/web/lib/logout.ts`
- `apps/web/app/web-api/[...path]/route.ts`
- `apps/web/app/web-api/reports/recipients/route.ts`
- `apps/web/store/analytics.ts`
- `apps/web/app/settings/page.tsx`
- `apps/web/lib/pwa/*`
- `apps/web/public/sw.js`

## Security posture summary

- Auth remains cookie/JWT-based through `next-auth` with Keycloak and middleware enforcement.
- The PWA must be shell-cached, not data-cached by default.
- Sensitive tickets, tokens, stream credentials, and signed URLs remain online-only.
- User-scoped local state must be cleared on logout.
- Replay of queued writes must be explicit and auditable.

## Cache and data classification

### Class A: never cache or persist locally

- Access tokens, refresh tokens, ID tokens
- NextAuth session artifacts
- WHEP stream tokens and websocket tickets
- Signed recording URLs
- TURN / live credentials
- IAM and permission payloads
- Cross-tenant admin data snapshots

Policy:

- No service-worker cache
- No IndexedDB persistence
- No localStorage/sessionStorage persistence

### Class B: shell-safe cache only

- Hashed JS/CSS
- Manifest
- Logos, icons, floorplan static assets
- Offline fallback HTML

Policy:

- Service-worker cache allowed
- Build-versioned cache names only

### Class C: user-scoped offline read cache

- Dashboard summaries
- Alerts list snapshots
- Analytics summary slices
- Recording metadata
- Documentation/help content

Policy:

- Store in IndexedDB only
- Scope by tenant + user
- Apply explicit freshness windows
- Clear on logout/account switch

### Class D: approved offline queued writes

- Report-recipient list updates
- Polygon ROI bulk-replace writes for the inventory drawing workflow

Policy:

- Queue in IndexedDB only
- Replay only after reconnect with active authenticated session
- Mark requests with replay headers
- Record audit trail for replay

## Auth and session rules in PWA mode

1. Middleware remains authoritative for route access. Standalone mode does not bypass auth.
2. The app must never rely on cached authenticated HTML for cold start or after logout.
3. Expired or invalid session state must redirect to `/login` even when launched from an installed surface.
4. Token refresh remains inside the existing `next-auth` JWT callback. No token material is copied into IndexedDB or service-worker caches.
5. Service worker must not intercept or store `/api/auth/*`, `/api/*`, or `/web-api/*`.

## Local persistence rules

### Current implementation decisions

- `veyviz-analytics-persistence` moved to `sessionStorage` rather than `localStorage`.
- Notification-recipient drafts move to `sessionStorage` and clear old localStorage remnants.
- Offline queues and snapshots for report-recipient updates and polygon ROI replace use IndexedDB with user scope.

### Prohibited storage patterns

- Do not store bearer tokens or cookies in IndexedDB/localStorage.
- Do not store full authenticated HTML documents.
- Do not store reusable live-stream credentials, websocket tickets, or signed URLs.
- Do not store cross-tenant shared caches.

## Service-worker restrictions

The production service worker in this rollout is allowed to:

- Precache offline shell assets
- Cache same-origin hashed static assets
- Serve an offline fallback page for navigation failures

The production service worker is not allowed to:

- Cache `/web-api/*`
- Cache `/api/auth/*`
- Cache `/api/live/*`
- Cache response bodies from signed URL endpoints
- Cache navigations containing user-specific HTML

## Logout and account-switch cleanup rules

Logout must clear:

- `vv_force_login`
- notification draft state
- analytics session cache
- IndexedDB PWA storage
- service-worker runtime caches with the `veyviz-pwa-` prefix

Logout must not:

- Unregister arbitrary service workers used for development tooling globally
- Leave tenant-scoped offline queues behind

## Replay audit requirements

Queued replays must:

- include an explicit replay marker header
- resolve to a named action in the internal audit stream
- include tenant, actor, request id, user agent, and replay-specific context

Current implementation in this pass:

- sends `x-pwa-replay: 1`
- records `web.pwa.queue.replay` through the reports-recipient and polygons BFF routes when `INTERNAL_SERVICE_TOKEN` is configured

## Tenant and user isolation rules

- Offline keys are derived from tenant + user identity
- Queue replay only processes the current user scope
- Logout clears local state before redirect
- Shared devices should always require sign-in to recover protected data

## Device-loss and shared-device considerations

- Installed PWA mode does not change the shared-device threat model
- Offline state must be minimal, scoped, and cleared on logout
- Admin routes should continue to prefer desktop and online-only workflows
- Browser profile encryption and OS device controls remain external operational requirements

## Residual risks

| Risk                                                                                               | Severity | Status                       |
| -------------------------------------------------------------------------------------------------- | -------- | ---------------------------- |
| Cached operational summaries may still expose low-sensitivity tenant context on an unlocked device | Medium   | Accepted with logout cleanup |
| Standalone browser behavior differs across Safari/Chromium                                         | Medium   | Requires QA signoff          |
| Replay audit depends on internal audit token configuration                                         | Medium   | Operational follow-up        |
| Other admin mutations still use page-local online-only flows                                       | Low      | Intentional for this phase   |

## Signoff posture

- Sensitive API traffic caching: blocked by design
- Token/session duplication into client storage: blocked by design
- Logout cleanup: implemented for new PWA state and tightened for existing client state
- Replay audit trail: implemented for the approved queued write flows
- Offline mutation support remains restricted to low-volume bounded admin changes, not general CRUD
