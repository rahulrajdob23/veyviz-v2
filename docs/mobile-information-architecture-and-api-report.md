# Veyviz Native Mobile Information Architecture And API Report

Design record only. Proposed API and workflow descriptions are not implemented capabilities on the immutable canonical backend. See `docs/mobile-v1/immutable-backend-reconciliation.md`.

## A. Executive Summary

The mobile architecture should follow this boundary:

```text
Native Android App          Native iOS App
       |                         |
       +-----------+-------------+
                   |
             API Gateway
                   |
          /api/mobile/v1 Mobile BFF
                   |
     +-------------+--------------+
     |             |              |
 Auth Service   Core Backend   Notification Service
     |             |              |
 Database      Storage/Video     FCM/APNs
     |
 Audit Logs
```

The native app must not be a smaller web dashboard. It should be an operator command center that answers three questions quickly:

1. What needs attention now?
2. Where is it happening?
3. What safe action can I take from the phone?

The correct mobile model is a hybrid:

- Stable geography for browsing: tenant, site, floor, zone, camera.
- Dynamic priority rails for action: critical alerts, offline/degraded cameras, LNPR watchlist hits, recent incidents, assigned/pinned quick live.
- Drill-down only after the first screen has already surfaced the most important current state.

The backend has meaningful mobile BFF progress under `services/api-gateway/src/api/mobile`, including dashboard, live groups, alerts, cameras, stream token handoff, recordings, LNPR, occupancy/operations summary, devices, and notifications. It is not release-ready yet. Native screens are still primarily an exact Stitch/WebView preview shell in `apps/mobile/App.tsx`, and release blockers remain around native API integration, media playback/proxy, push fanout, export progress/media delivery, full endpoint permission/audit matrix, and real tenant load testing.

## B. Current Backend Feasibility

| Area | Current support | Gap |
| --- | --- | --- |
| Auth/session | Mobile auth/session/device scaffolding exists. | Native secure-storage wiring, refresh/logout proof, full app integration. |
| Dashboard | `MobileCoreController` serves `/api/mobile/v1/dashboard`; `MobileDashboardComposerService` composes compact rails. | Real tenant load, notification count integration, full negative security matrix. |
| Live cameras | `/api/mobile/v1/live/groups` preserves stable geography and adds Needs Attention. | Native playback/proxy remains pending. |
| Stream tokens | `/api/mobile/v1/cameras/:id/stream-token` can issue short-lived handoff when enabled. | Native playback path and canary verification pending. |
| Alerts | List/detail/acknowledge exist with priority DTOs. | Full denied-path/audit matrix and mobile media facade pending. |
| Recordings | List/detail/export queue exist. | Export worker/progress/safe media delivery pending. |
| LNPR | Visits/detail/body plate history/triage exist behind feature flag. | Request-body redaction proof and full audit/permission matrix pending. |
| Occupancy | Compact summary exists through existing analytics paths. | Load testing and denied-path audit matrix pending. |
| Operations analytics | Compact overview exists. | Drill-down scope and performance proof pending. |
| Notifications | Principal-scoped list/read/resolve exists. | Push fanout and deep-link canary proof pending. |
| Search/filters | Existing list endpoints forward filters. | No unified mobile search; cursor support is inconsistent. |
| Profile/roles | `/me` exists. | Persona-specific mobile IA is not fully defined. |

## C. Recommended Mobile Information Architecture

Use five primary tabs only:

- Live
- Alerts
- Dashboard
- LNPR
- Recordings

Do not add Analytics as a sixth tab. Analytics should appear as compact decision support inside Dashboard, Alerts, LNPR, Live, and Recordings.

The app should use this mental model:

- Dashboard: situation layer, "what needs me now?"
- Live: spatial layer, "where are my cameras?"
- Alerts: work queue, "what must be reviewed or acknowledged?"
- LNPR: vehicle/security event layer.
- Recordings: evidence and playback/export layer.

Profile, settings, sessions, notification preferences, help, and cache/security controls should stay outside the bottom tabs.

For multi-site tenants, the selected site should remain visible on root screens. Users should be able to switch site without returning to onboarding.

## D. Screen-By-Screen Presentation Logic

### Dashboard

Show first:

- Highest priority active alert.
- Offline/degraded critical cameras.
- LNPR restricted/watchlist hits.
- Recent high-severity incidents.
- Quick Live cameras from assigned/pinned/recent context.
- Compact summaries after urgent cards.

Group by priority rail first, then include site/floor/zone/camera context on every card. Hide large tables, admin controls, detailed analytics charts, and raw diagnostic fields behind drill-down.

API:

- `GET /api/mobile/v1/dashboard`
- Optional query: `siteId`

Cache:

- `no-store`; do not persist dashboard cards offline.

### Live

Show first:

- Needs Attention rail.
- Stable site/floor/zone/camera hierarchy.
- Camera health and last-seen status.

Stable order:

- `siteDisplayOrder`, site name.
- `floorDisplayOrder`, floor label.
- `zoneDisplayOrder`, zone label.
- `cameraDisplayOrder`, camera name/id.

Dynamic priority may copy cameras into Needs Attention, but must not reshuffle the stable camera hierarchy.

API:

- `GET /api/mobile/v1/live/groups`
- `GET /api/mobile/v1/cameras`
- `GET /api/mobile/v1/cameras/:id`
- `POST /api/mobile/v1/cameras/:id/stream-token`

Cache:

- Camera/live state should not be persisted offline for release v1.
- Stream tokens are always `no-store`.

### Alerts

Show first:

- Critical and high active alerts.
- Assigned alerts.
- Recent unacknowledged alerts.
- Alerts grouped by site/floor/zone/camera when location matters.

Filters:

- Site, floor, zone, camera, severity, status, alert type, time window.

API:

- `GET /api/mobile/v1/alerts`
- `GET /api/mobile/v1/alerts/:id`
- `POST /api/mobile/v1/alerts/:id/acknowledge`

Too much data:

- Cursor/page through list.
- Default to active/unacknowledged.
- Collapse repeated alerts into grouped incidents when backend aggregation is available.

### LNPR

Show first:

- Watchlist/restricted hits.
- Recent unresolved hits.
- Standard visits after critical hits.

Privacy:

- Mask plate text unless explicit full-plate permission exists.
- Do not put raw plate text in URL paths.

API:

- `GET /api/mobile/v1/lnpr/visits`
- `GET /api/mobile/v1/lnpr/visits/:id`
- `POST /api/mobile/v1/lnpr/plates/history`
- `POST /api/mobile/v1/lnpr/hits/:id/triage`

Cache:

- `no-store`.

### Occupancy

Show first:

- Threshold breaches.
- Busy/cold zones that need operational attention.
- Floor-level summary before camera-level details.

API:

- `GET /api/mobile/v1/occupancy/summary`

Hidden by default:

- Large analytics tables, detailed historical series, admin configuration.

### Operations Analytics

Show first:

- Current anomalies.
- Queue breaches.
- Service health signals.
- Short trend summary only if permission allows.

API:

- `GET /api/mobile/v1/analytics/overview`

Mobile should not become a full reporting surface. Show summary cards and route deep investigation to web when needed.

### Camera Health

Show first:

- Offline critical cameras.
- Degraded cameras.
- Cameras with recent alert bursts.

Use dashboard and live groups instead of a separate first-class tab in v1.

### Recordings

Show first:

- Event-linked recordings.
- Recent recordings for selected camera/floor/site.
- Export status where applicable.

Filters:

- Site, floor, zone, camera, alert, time range, event type.

API:

- `GET /api/mobile/v1/recordings`
- `GET /api/mobile/v1/recordings/:id`
- `POST /api/mobile/v1/recordings/:id/export`

Pending gap:

- Export progress and safe media delivery are not complete release gates yet.

### Notifications

Show first:

- Critical unread notifications.
- Deep-link target after backend re-authorizes the referenced resource.

API:

- `GET /api/mobile/v1/notifications`
- `POST /api/mobile/v1/notifications/read`
- `POST /api/mobile/v1/notifications/resolve`
- `POST /api/mobile/v1/devices/register`

Push delivery fanout is still pending.

### Profile And Role-Based Experience

Show:

- Current identity.
- Tenant/site context.
- Session/device state.
- Feature availability.
- Notification preferences when implemented.

Role adaptation:

- Guard/operator: show active alerts, live, assigned sites.
- Supervisor/manager: show site health, trends, unresolved queues.
- Admin: keep admin operations out of mobile v1 primary flow; use web for user/watchlist/audit administration.

## E. Filtering, Grouping, Sorting, And Priority Rules

### Grouping Rules

Default physical grouping:

```text
Tenant -> Site -> Floor -> Zone -> Camera
```

Use this for Live, camera detail, camera lists, recordings, alert location context, and occupancy.

Event grouping:

- Alerts by severity, status, type, location, and recency.
- LNPR by risk status, visit state, location, and recency.
- Recordings by event/camera/time.
- Notifications by unread/risk/resource type.

### Stable Sorting

Stable ordering should be used where the user is navigating physical space:

1. Site display order, then site name.
2. Floor display order, then floor label.
3. Zone display order, then zone label.
4. Camera display order, then camera name/id.

### Dynamic Priority

Dynamic ordering should be used where the user is deciding what to act on:

1. Critical active alerts.
2. Offline/degraded critical cameras.
3. LNPR watchlist/restricted hits.
4. Recent high-severity incidents.
5. Assigned-scope work.
6. Pinned/favorite quick live.
7. Recently viewed or recently active cameras.
8. Normal summaries.

Safety signals must outrank convenience signals. A pinned camera should not outrank a critical alert unless it also has a risk signal.

### Priority Score Inputs

Use:

- Alert severity.
- Alert recency.
- Alert status.
- Camera health/offline/degraded state.
- Camera criticality.
- Site/floor/zone importance.
- Number of recent alerts.
- Occupancy threshold breach.
- LNPR watchlist/restricted status.
- Operational anomaly.
- User role and assigned scope.
- Pinned cameras.
- Recent user activity.
- Business hours/non-business hours.

Tie-break:

1. Priority score.
2. Recency.
3. Stable site/floor/zone/camera order.

## F. Required Backend/API Changes

Required before release:

- Add full endpoint negative-security matrix for unauthenticated, wrong-role, missing-permission, tenant mismatch, and feature-disabled paths.
- Finish device/notification route permission metadata and audit propagation.
- Finish native secure-storage/session/logout/cache-clearing integration.
- Finish native mobile screens that call `/api/mobile/v1` instead of only Stitch preview navigation.
- Implement safe mobile playback/proxy for live and recordings.
- Implement push delivery fanout through FCM/APNs.
- Implement export progress and safe media delivery.
- Run real tenant load tests for dashboard, live groups, alerts, LNPR, occupancy, analytics, and recordings.
- Resolve floor/site/camera display-order source of truth.
- Implement pinned/favorite/recent activity storage if Quick Live depends on it.

Avoid changing:

- Existing web dashboard DTOs.
- Existing web camera sorting.
- Existing web live/media/signed-url behavior.
- Existing web analytics table contracts.
- Existing web admin/watchlist/audit routes.

## G. Proposed Mobile API Contracts

Base path: `/api/mobile/v1`.

Common success:

```json
{
  "data": {},
  "meta": {
    "requestId": "req_123",
    "serverTime": "2026-07-08T00:00:00.000Z"
  }
}
```

Common error:

```json
{
  "error": {
    "code": "MOBILE_PERMISSION_DENIED",
    "message": "You do not have access to this resource.",
    "requestId": "req_123",
    "retryable": false
  }
}
```

Core endpoints:

| Endpoint | Purpose |
| --- | --- |
| `POST /auth/login` | Native OIDC/PKCE exchange. |
| `POST /auth/refresh` | Rotate refresh token. |
| `POST /auth/logout` | Revoke current session. |
| `POST /auth/logout-all` | Revoke all mobile sessions. |
| `GET /me` | Phone-sized identity, tenant, role, feature context. |
| `GET /sites` | Visible sites. |
| `GET /sites/selected` | Current selected site. |
| `POST /sites/select` | Select site. |
| `GET /dashboard` | Situation-first dashboard. |
| `GET /live/groups` | Stable site/floor/zone/camera hierarchy plus Needs Attention. |
| `GET /alerts` | Alert work queue. |
| `POST /alerts/:id/acknowledge` | Idempotent alert acknowledge. |
| `GET /cameras` | Camera list. |
| `POST /cameras/:id/stream-token` | Short-lived stream handoff. |
| `GET /recordings` | Recording list. |
| `POST /recordings/:id/export` | Idempotent export request. |
| `GET /lnpr/visits` | LNPR visit list. |
| `POST /lnpr/plates/history` | Plate history without URL-path plate leakage. |
| `POST /devices/register` | Device/push registration. |
| `GET /notifications` | Principal-scoped notification inbox. |
| `POST /notifications/read` | Mark read. |
| `POST /notifications/resolve` | Permission-aware deep-link resolver. |
| `GET /occupancy/summary` | Compact occupancy summary. |
| `GET /analytics/overview` | Compact operations overview. |
| `GET /app/config` | Mobile feature/config compatibility. |

Pagination:

- Prefer cursor pagination for new mobile endpoints.
- Existing wrapped services may use page/limit initially, but the mobile response should expose bounded limits and next cursor where possible.

Caching:

- Allow offline persistence only for app config, profile metadata, and site metadata.
- Use `no-store` for auth, dashboard, alerts, live/cameras, stream tokens, recordings, LNPR, notifications, occupancy, analytics, export, media, and mutations.

## H. Web App Impact And Regression Risk

Safe changes:

- Additive `/api/mobile/v1` routes.
- Mobile-specific serializers/DTOs.
- Mobile-specific feature flags.
- Mobile-specific tests.
- New topology models for mobile sessions/devices/notifications/export jobs.

Risky changes:

- Modifying shared web DTOs for dashboard, cameras, alerts, analytics, recordings, or LNPR.
- Changing shared camera sort order.
- Adding heavy dashboard aggregation to existing web endpoints.
- Returning signed storage URLs or stream internals to mobile.
- Reusing web BFF/media paths as native mobile contracts.
- Adding new DB indexes without checking production write/read load.

Required web regression protection:

- `pnpm --filter @veyviz/web build`
- Existing web route smoke tests.
- Dashboard/live/alerts/recordings/LNPR web regression checks.
- Feature flags off by default for mobile release gates.

## I. Engineering Effort Estimate

| Workstream | Effort | Estimate |
| --- | --- | --- |
| Mobile BFF completion | Large | 10-18 developer-days |
| Native API integration | Very large | 15-30 developer-days |
| Native secure auth/session storage | Medium/Large | 5-10 developer-days |
| Live/recording media playback proxy | Large | 8-15 developer-days |
| Push notification fanout | Medium/Large | 5-10 developer-days |
| Export progress and safe media delivery | Medium/Large | 5-10 developer-days |
| Priority/pinning/recent activity | Medium | 4-8 developer-days |
| Full security matrix | Large | 8-15 developer-days |
| Load/performance validation | Medium/Large | 5-12 developer-days |
| UAT/canary/release readiness | Medium | 5-10 developer-days |

Overall: very large for a production release, because the work is not only screens. It includes auth, media security, permissions, audit, offline behavior, push, performance, and web regression protection.

## J. Testing Plan

API tests:

- Contract tests for every `/api/mobile/v1` endpoint.
- Response minimization tests.
- Cache header tests.
- Feature-flag disabled-path tests.
- Pagination and filter tests.

Permission tests:

- Unauthenticated.
- Wrong role.
- Missing permission.
- Wrong tenant.
- Wrong site/floor/camera scope.
- Full plate denied/allowed.
- Stream token denied/allowed.
- Recording export denied/allowed.

Mobile tests:

- Native client always scopes to `/api/mobile/v1`.
- Offline persistence deny-by-default.
- Secure token storage.
- Logout clears auth and sensitive cache.
- Duplicate mutation prevention.
- Slow network and partial data states.

Media tests:

- No RTSP/internal URLs in responses.
- Stream token expiry.
- Recording playback authorization.
- Export job idempotency.
- Export progress and safe delivery.

Push tests:

- Device register/unregister.
- Token hashing.
- Wrong-user notification denial.
- Deep-link resolver rechecks resource authorization.
- FCM/APNs fanout and tap handling.

Performance tests:

- Dashboard with real tenant camera/event volume.
- Live groups for 50+ cameras per floor and multiple sites.
- Alerts/LNPR/recordings pagination under load.
- Analytics summaries under load.

Web regression tests:

- Web build.
- Existing dashboard/live/alerts/recordings/LNPR smoke.
- No web DTO/sorting changes.

UAT:

- Guard/operator starts shift and sees critical current state.
- Supervisor checks site health.
- User opens live camera from alert.
- User handles LNPR hit.
- User exports or requests evidence.
- Offline/poor network in the field.
- Session expiry and reauth.

## K. Recommended Phased Implementation Plan

### Phase 1: Release Boundary Lock

- Keep all backend work under `/api/mobile/v1`.
- Finish endpoint permission metadata and audit propagation.
- Keep mobile feature flags off by default.
- Freeze existing web routes and DTOs.

### Phase 2: Native Core Wiring

- Replace preview-only flow with native services calling `MobileApiClient`.
- Wire auth, MFA/session, site selection, dashboard, live groups, alerts, LNPR, recordings, notifications.
- Add secure storage and logout/cache clearing.

### Phase 3: Situation-First Dashboard

- Use priority rails as the first screen.
- Add partial-data states.
- Add no-data and too-much-data states.
- Add site switcher and scope context.

### Phase 4: Live And Media Safety

- Finish mobile playback/proxy.
- Verify stream-token expiry and no internal URL leakage.
- Do not auto-load streams on dashboard.

### Phase 5: Notifications And Offline Reliability

- Finish push fanout.
- Wire notification resolver.
- Implement offline/slow-network UI states.
- Ensure mutations never fake success.

### Phase 6: Export And Evidence

- Add export progress.
- Add safe media delivery.
- Verify recording authorization and idempotency.

### Phase 7: Security, Load, UAT, Canary

- Run full security matrix.
- Run real tenant load tests.
- Run native smoke tests on Android/iOS.
- Run web regression suite.
- Canary with feature flags.
- Prepare rollback.

## L. Open Questions / Assumptions

- What is the canonical floor model: `floorId`, `agentId`, site metadata, or another topology source?
- Which personas are in mobile v1: guard, operator, supervisor, manager, admin, viewer?
- Are pinned/favorite cameras stored today, or should mobile add a new preference model?
- Should Quick Live rank assigned cameras above pinned cameras?
- What is the expected maximum tenant shape: sites, floors per site, zones per floor, cameras per floor, alerts per hour?
- What is the accepted dashboard freshness SLA?
- Which analytics are truly useful on phone versus web-only?
- Should mobile support multi-site aggregate mode, or force selected-site context for v1?
- What exact push categories are allowed in v1?
- What is the pilot/canary tenant and device matrix?

## Final Verdict

The architecture is correct and the mobile-first prioritization direction is right. The implementation is partially complete in the backend BFF, but the mobile app is not complete and not ready for release.

The next concrete slice should be security and native readiness, not more visual preview work: close device/notification permission gaps, finish full endpoint negative-security tests, wire native screens to `/api/mobile/v1`, and prove media/push/export flows safely before any release claim.
