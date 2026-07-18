# Veyviz Mobile API Contract V1

Status: additive implementation contract in progress. Several endpoint families have source and focused local proof, but the complete owner integration is not deployed and the release decision is `NO_GO`. No endpoint in this document may be cited as live or release evidence without same-window deployed proof.

## Ground Rules

Base path: `/api/mobile/v1`.

The native mobile app is a backend client. It must never directly access databases, storage buckets, Redis, Mongo, MediaMTX, internal TCP services, camera streams, AI/CCTV services, or bucket object keys.

All endpoints require HTTPS. All authenticated endpoints require a bearer access token issued through the mobile auth flow unless the endpoint explicitly says otherwise.

## Common Shapes

Success:

```json
{
  "data": {},
  "meta": {
    "requestId": "req_123",
    "serverTime": "2026-07-08T00:00:00.000Z"
  }
}
```

Error:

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

Pagination:

```json
{
  "limit": 25,
  "cursor": "opaque_cursor",
  "nextCursor": "opaque_cursor_or_null"
}
```

Standard error codes:

- `MOBILE_UNAUTHENTICATED`
- `MOBILE_SESSION_EXPIRED`
- `MOBILE_PERMISSION_DENIED`
- `MOBILE_TENANT_MISMATCH`
- `MOBILE_NOT_FOUND`
- `MOBILE_CONFLICT`
- `MOBILE_RATE_LIMITED`
- `MOBILE_VALIDATION_FAILED`
- `MOBILE_ACTION_BACKEND_PENDING`
- `MOBILE_UPSTREAM_UNAVAILABLE`

Cache defaults:

- Auth, stream tokens, media URLs, websocket tickets, device registration, notification mutations, and all other mutations: `Cache-Control: no-store`.
- Lists and summaries may use bounded metadata caching only when each endpoint permits it.
- Offline reads must never invent mutation success. Unsupported actions return `MOBILE_ACTION_BACKEND_PENDING`.

Audit defaults:

- Every endpoint logs request id, tenant id, principal id, device id when known, site/camera/alert/recording/LNPR identifiers when present, allow/deny result, and reason code.
- Audit logs must not include bearer tokens, refresh tokens, stream tokens, push tokens, raw media URLs, or bucket object keys.

## Endpoint Contracts

### `POST /api/mobile/v1/auth/login`

Purpose: Exchange native OIDC/PKCE authorization result for mobile session material.

Auth: Public endpoint with PKCE verifier and authorization code. No existing bearer token required.

Permission: Tenant membership and legal/session policy must pass.

Request:

```json
{
  "code": "oidc_authorization_code",
  "codeVerifier": "pkce_verifier",
  "redirectUri": "veyviz://auth/callback",
  "device": {
    "deviceId": "client_generated_or_server_registered_id",
    "platform": "ios",
    "appVersion": "1.0.0",
    "osVersion": "18.0"
  }
}
```

Response:

```json
{
  "data": {
    "accessToken": "jwt",
    "expiresAt": "2026-07-08T00:15:00.000Z",
    "refreshToken": "opaque_refresh_token",
    "refreshExpiresAt": "2026-08-07T00:00:00.000Z",
    "sessionId": "mob_sess_123",
    "deviceId": "mob_dev_123",
    "requiresMfa": false
  },
  "meta": {}
}
```

Pagination/filter: None.

Cache/offline: `no-store`; offline login is not supported.

Audit event: `mobile.auth.login`.

### `POST /api/mobile/v1/auth/refresh`

Purpose: Rotate refresh token and issue a new access token.

Auth: Refresh token plus device/session id.

Permission: Active session, active device, tenant membership.

Request: `{ "refreshToken": "opaque", "sessionId": "mob_sess_123", "deviceId": "mob_dev_123" }`.

Response: Same token fields as login with rotated refresh token.

Pagination/filter: None.

Cache/offline: `no-store`; failed refresh clears local auth state.

Audit event: `mobile.auth.refresh`.

### `POST /api/mobile/v1/auth/logout`

Purpose: Revoke this device session.

Auth: Bearer token required.

Permission: Current session owner.

Request: `{ "sessionId": "mob_sess_123", "deviceId": "mob_dev_123" }`.

Response: `{ "data": { "revoked": true }, "meta": {} }`.

Pagination/filter: None.

Cache/offline: `no-store`; queued logout may retry, but local tokens are cleared immediately.

Audit event: `mobile.auth.logout`.

### `POST /api/mobile/v1/auth/logout-all`

Purpose: Revoke all mobile sessions for the current principal.

Auth: Bearer token required.

Permission: Current principal.

Request: `{ "exceptCurrent": false }`.

Response: `{ "data": { "revokedSessions": 3 }, "meta": {} }`.

Pagination/filter: None.

Cache/offline: `no-store`; retryable on network failure.

Audit event: `mobile.auth.logout_all`.

### `GET /api/mobile/v1/me`

Purpose: Return phone-sized identity, tenant, role, permission, selected site, and feature flag context.

Auth: Bearer token required.

Permission: Active tenant membership.

Request: Query only, optional `siteId`.

Response: User, tenant, roles, permissions, selected site, feature flags, and current mobile session summary.

Pagination/filter: None.

Cache/offline: Metadata may be cached for offline display for up to 15 minutes; token/session fields are not cached outside secure storage.

Audit event: `mobile.me.read`.

### `GET /api/mobile/v1/sites`

Purpose: List sites visible to the current mobile user.

Auth: Bearer token required.

Permission: `topology.sites.read` or equivalent scoped site permission.

Request: Optional `limit`, `cursor`, `q`.

Response: Site cards with id, name, camera count, open alert count, and selection eligibility.

Pagination/filter: Cursor pagination.

Cache/offline: Site metadata may be cached for 15 minutes.

Audit event: `mobile.sites.list`.

### `POST /api/mobile/v1/sites/select`

Purpose: Save or return selected site context for mobile.

Auth: Bearer token required.

Permission: Read access to selected site.

Request: `{ "siteId": "site_123" }`.

Response: `{ "data": { "selectedSiteId": "site_123" }, "meta": {} }`.

Pagination/filter: None.

Cache/offline: `no-store` mutation; app may retain the selected id locally after success.

Audit event: `mobile.sites.select`.

### `GET /api/mobile/v1/dashboard`

Purpose: Return a compact operator dashboard.

Auth: Bearer token required.

Permission: `dashboard.snapshots.read` plus scoped site/camera permissions.

Request: Query only. Current Mobile BFF dashboard scope is the authenticated tenant/user permission scope; native clients must use site selection and downstream scoped endpoints for site-specific drill-in until dashboard site filtering is explicitly added and tested.

Response: Situation-first mobile sections: active alert cards, offline/degraded cameras, critical events, quick live cameras, recent incidents, LNPR hits, notification status, compact source snapshot, and partial-data warnings.

Population priority: The dashboard is not a reduced desktop table. It must populate cards in this order: critical active alerts, offline/degraded cameras, LNPR watchlist or restricted hits, recent high-severity incidents, assigned-scope cameras, pinned/recently viewed cameras, then normal summary counts. The response should include enough context for mobile cards to answer `what is happening`, `where`, and `what can I safely do next`.

Card context fields: where available, cards include `siteId`, `siteName`, `siteDisplayOrder`, `floorId`, `floorLabel`, `floorDisplayOrder`, `zoneId`, `zoneLabel`, `zoneDisplayOrder`, `cameraId`, `cameraName`, `cameraDisplayOrder`, `priority: { score, band, reasons }`, and `rail` values such as `active_alerts`, `needs_attention`, `quick_live`, `lnpr_hits`, `recent`, or `normal`.

Pagination/filter: None.

Cache/offline: `no-store` in the current implementation because dashboard cards can include active alerts, LNPR hit state, camera health, and notification status. Native clients must not persist dashboard cards offline.

Audit event: `mobile.dashboard.read`.

### `GET /api/mobile/v1/occupancy/summary`

Purpose: Return a compact mobile occupancy summary for the selected scope without loading desktop analytics tables.

Auth: Bearer token required.

Permission: `analytics.floor_traffic.read` plus scoped camera/site access. Optional hot/cold-zone cards require explicit `analytics.hot_cold_zones.read`; callers without that permission, including callers with only an admin role name, receive an empty optional section plus `hot_cold_zones_permission_not_granted` in `warnings`.

Request: Optional `siteId`, `floorId`, `agentId`, `zoneId`, `cameraId`.

Response: Selected scope, compact floor-traffic summary, permitted top hot/cold zone cards, warnings when partial or optional permissions are missing, and bounded limits. No media, stream tokens, raw event dumps, or desktop table payloads.

Implementation status: Implemented behind `MOBILE_OCCUPANCY_ANALYTICS_ENABLED` using existing analytics service reads. Optional hot/cold-zone reads are permission-gated before invocation. Mobile summary serialization is allowlisted and strips storage/media/stream URLs, raw/debug/internal fields, tenant internals, and plate text before returning data. Real tenant load testing and full denied-path/audit coverage remain release blockers.

Pagination/filter: Bounded summary response; future large-detail views should use cursor pagination.

Cache/offline: `no-store` in the current implementation while denied-path and tenant load verification remain incomplete. Future short metadata caching may be allowed only after proving no sensitive fields can enter the summary.

Audit event: `mobile.occupancy.summary`.

### `GET /api/mobile/v1/analytics/overview`

Purpose: Return a phone-sized operations analytics overview for the selected scope.

Auth: Bearer token required.

Permission: `analytics.infrastructure.read` plus scoped camera/site access. Optional trends data requires explicit `analytics.trends.read`; callers without that permission, including callers with only an admin role name, receive an empty optional section plus `trends_permission_not_granted` in `warnings`.

Request: Optional `siteId`, `floorId`, `agentId`, `zoneId`, `cameraId`, `from`, `to`, `range`, `ruleIntent`.

Response: Compact infrastructure summary, top queue-breach cards, permitted compact trends summary, selected scope, and warnings when partial or optional permissions are missing. Heavy reports, desktop tables, and admin configuration remain out of mobile v1.

Implementation status: Implemented behind `MOBILE_OPERATIONS_ANALYTICS_ENABLED` using existing analytics service reads. Optional trends reads are permission-gated before invocation. Mobile summary serialization is allowlisted and strips storage/media/stream URLs, raw/debug/internal fields, tenant internals, and plate text before returning data. Real tenant load testing and full denied-path/audit coverage remain release blockers.

Pagination/filter: Bounded summary response; queue-breach cards are capped.

Cache/offline: `no-store` in the current implementation while denied-path and tenant load verification remain incomplete. Future short metadata caching may be allowed only after proving no sensitive fields can enter the summary.

Audit event: `mobile.analytics.overview`.

### `GET /api/mobile/v1/live/groups`

Purpose: Return phone-sized live camera navigation for one tenant/site without forcing the web live grid onto mobile.

Auth: Bearer token required.

Permission: `camera.registry.read` plus camera/site scope.

Request: Optional `siteId`, `floorId`, `zoneId`, `q`, `limit`. The BFF bounds `limit` to `200`.

Response: Stable `sites[] -> floors[] -> zones[] -> cameras[]` groups, `needsAttention[]` rail, empty `pinned[]` and `recentlyActive[]` placeholders until preference/activity storage is implemented, totals for online/offline/degraded cameras, and `meta.truncated` when the bounded response may not include all visible cameras.

Ordering: Site/floor/zone/camera grouping is stable by default. Dynamic priority only affects `needsAttention`; it must not constantly reorder the full camera navigation.

Priority fields: Camera cards should standardize on `siteId`, `siteName`, `siteDisplayOrder`, `floorId`, `floorLabel`, `floorDisplayOrder`, `zoneId`, `zoneLabel`, `zoneDisplayOrder`, `cameraId`, `cameraName`, `cameraDisplayOrder`, `cameraStatus`, `cameraHealthUpdatedAt`, `criticality`, `assignedScope`, `pinned`, `recentlyViewed`, `priority`, `rail`, and local counts such as active/critical alerts when available. Stable order wins for browsing; dynamic priority wins only in rails and explicit sort/filter modes.

Pagination/filter: Bounded single-page grouping; large tenants must use site/floor/zone filters or future cursor support.

Cache/offline: May use short in-memory camera metadata freshness for up to 60 seconds. Native clients must not persist camera/live-group payloads offline. Never returns stream tokens, RTSP URLs, internal MediaMTX URLs, bucket keys, or media URLs.

Audit event: `mobile.live.groups`.

### `GET /api/mobile/v1/alerts`

Purpose: List mobile alert cards.

Auth: Bearer token required.

Permission: `alerts.alerts.read` plus camera/site scope.

Request: `siteId`, `severity`, `status`, `cursor`, `limit`.

Response: Alert cards with id, title, severity, status, camera, timestamp, site/floor/zone/camera context and display-order hints, `priority`, `rail`, and `snapshotAvailable` when evidence exists. The mobile DTO does not return `/web-api` media paths.

Pagination/filter: Cursor pagination, newest first.

Cache/offline: `no-store` in the current implementation. Snapshot/media URLs remain unavailable until an authenticated `/api/mobile/v1` media proxy is implemented.

Audit event: `mobile.alerts.list`.

### `GET /api/mobile/v1/alerts/{id}`

Purpose: Return alert detail for investigation.

Auth: Bearer token required.

Permission: `alerts.alerts.read` plus alert camera/site scope.

Request: Path id only.

Response: Alert detail, source camera summary, timeline, evidence availability, allowed actions, site/floor/zone/camera context and display-order hints, `priority`, and `rail`. No web BFF media URLs.

Pagination/filter: None.

Cache/offline: `no-store` in the current implementation; future media/proxy URLs must remain `no-store`.

Audit event: `mobile.alerts.detail`.

### `POST /api/mobile/v1/alerts/{id}/acknowledge`

Purpose: Idempotently acknowledge an alert.

Auth: Bearer token required.

Permission: current implementation uses `alerts.alerts.write` plus alert camera/site scope. A narrower `alerts.acknowledge` permission may be introduced later as an alias or replacement.

Request: `{ "idempotencyKey": "uuid", "note": "optional short note" }`.

Response: Acknowledged alert id, status, timestamp, actor metadata, and optional note fields.

Pagination/filter: None.

Cache/offline: `no-store`; may queue only with idempotency key and must not show final success until backend confirms.

Audit event: `mobile.alerts.acknowledge`.

### `GET /api/mobile/v1/cameras`

Purpose: List visible cameras.

Auth: Bearer token required.

Permission: `camera.registry.read` plus scoped camera/site access.

Request: `siteId`, `status`, `cursor`, `limit`.

Response: Camera cards with id, name, site/floor/zone/camera context and display-order hints, online status, health, current alert count, stream availability, `priority`, and `rail`.

Pagination/filter: Cursor pagination.

Cache/offline: Metadata may use short in-memory freshness for 60 seconds; native clients must not persist camera payloads offline. No stream tokens.

Audit event: `mobile.cameras.list`.

### `GET /api/mobile/v1/cameras/{id}`

Purpose: Return camera detail.

Auth: Bearer token required.

Permission: `camera.registry.read` plus scoped camera/site access.

Request: Path id only.

Response: Camera summary, site/floor/zone/camera context and display-order hints, health, recent alerts, recent recordings, allowed actions, `priority`, and `rail`.

Pagination/filter: None.

Cache/offline: Metadata may use short in-memory freshness for 60 seconds; native clients must not persist camera detail payloads offline.

Audit event: `mobile.cameras.detail`.

### `POST /api/mobile/v1/cameras/{id}/stream-token`

Purpose: Issue a short-lived mobile-safe stream token or proxy handoff.

Auth: Bearer token required.

Permission: `camera.streams.read` plus scoped camera live-view access.

Request body:

```json
{
  "quality": "auto|sd|hd",
  "agentId": "optional agent narrowing hint"
}
```

Response: Camera id, agent id, signed opaque-to-client token, expiry, selected playback variant, transport, and playback status. No RTSP credentials, MediaMTX URLs, service usernames/passwords, bucket keys, web BFF paths, or permanent URLs.

Implementation status: Token issuance is implemented behind `MOBILE_STREAM_TOKEN_ENABLED`. The response marks `playbackStatus: "ready"` after stream-token authorization. Mobile BFF WHEP proxy routes are implemented, but real iOS/Android playback proof remains pending.

Pagination/filter: None.

Cache/offline: `no-store`; token expires quickly and is never persisted.

Audit event: `mobile.cameras.stream_token`.

### `GET /api/mobile/v1/recordings`

Purpose: List recording metadata.

Auth: Bearer token required.

Permission: `recording.files.read` plus camera/site scope.

Request: `siteId`, `cameraId`, `from`, `to`, `cursor`, `limit`.

Response: Recording cards with id, camera, site/floor/zone/camera context and display-order hints, time range, duration, status, alert/incident linkage when available, thumbnail availability, `priority`, and `rail`.

Pagination/filter: Cursor pagination, newest first.

Cache/offline: `no-store` in the current implementation. Media URLs are never returned or cached.

Audit event: `mobile.recordings.list`.

### `GET /api/mobile/v1/recordings/{id}`

Purpose: Return recording detail metadata.

Auth: Bearer token required.

Permission: `recording.files.read` plus recording camera scope.

Request: Path id only.

Response: Recording metadata, site/floor/zone/camera context and display-order hints, evidence status, allowed actions, `priority`, and playback/export action availability. It must not return media URLs, storage refs, bucket keys, `/api/media`, `/web-api`, or signed URL fields.

Pagination/filter: None.

Cache/offline: `no-store` in the current implementation.

Audit event: `mobile.recordings.detail`.

### `POST /api/mobile/v1/recordings/{id}/playback-token`

Purpose: Issue a short-lived native-held recording playback token.

Auth: Bearer token required.

Permission: `recording.files.read` plus recording camera scope.

Request: `{ "playbackVariant": "mp4-proxy", "ttlSeconds": 60 }`.

Response: A short-lived `veyviz-mobile-recording-playback` token bound to tenant, principal, recording id, and audience. The response must not include media URLs, storage refs, bucket keys, `/api/media`, `/web-api`, or signed URLs.

Cache/offline: `no-store`. The native app stores the token only in in-memory playback handoff state.

Audit event: `mobile.recordings.playback_token`.

### `GET /api/mobile/v1/recordings/{id}/playback/clip`

Purpose: Stream recording media through the Mobile BFF after bearer auth plus playback-token verification.

Auth: Bearer token required and `x-veyviz-mobile-playback-token` required.

Permission: `recording.files.read` plus recording camera scope.

Response: Binary stream with private `no-store` media headers. The endpoint must not redirect to `/api/media` or expose object refs/signed URLs.

Cache/offline: `private, no-store`; not persisted offline.

Audit event: `mobile.recordings.playback_stream`.

### `POST /api/mobile/v1/recordings/{id}/export`

Purpose: Request an audited export job.

Auth: Bearer token required.

Permission: `recording.signed_urls.export` plus recording camera scope.

Request: `{ "idempotencyKey": "uuid", "format": "mp4", "includeWatermark": true }`.

Response: Export id and queued/running/completed/failed status.

Implementation status: Queue creation is implemented behind `MOBILE_RECORDING_EXPORT_ENABLED`. The gateway rechecks recording access before queueing, topology stores an idempotent tenant/principal/recording-scoped job, and mobile responses omit storage object references, signed URLs, bucket keys, and media locations. Topology owns internal worker lifecycle RPCs for claim, complete, and fail. Recordings-service has a disabled-by-default worker that can complete copy-only MP4 jobs into private tenant-scoped storage. Jobs requesting watermarking fail closed with `watermark_backend_pending` unless the guarded ffmpeg watermark/transcode path is explicitly enabled with `MOBILE_RECORDING_EXPORT_WATERMARK_ENABLED=true`.

Pagination/filter: None.

Cache/offline: `no-store`; if export backend is unavailable, return `MOBILE_ACTION_BACKEND_PENDING`.

Audit event: `mobile.recordings.export_request`.

### `GET /api/mobile/v1/recordings/{id}/exports/{jobId}`

Purpose: Poll an owner-scoped recording export job.

Auth: Bearer token required.

Permission: `recording.signed_urls.export` plus recording camera scope.

Response: Scrubbed job status, progress, format, watermark flag, timestamps, expiry, and sanitized failure reason. It must not return `exportObjectRef`, bucket/object refs, signed URLs, or media paths.

Cache/offline: `no-store`.

Audit event: `mobile.recordings.export_status_read`.

### `POST /api/mobile/v1/recordings/{id}/exports/{jobId}/download-token`

Purpose: Issue a short-lived native-held token for an already completed export.

Auth: Bearer token required.

Permission: `recording.signed_urls.export` plus recording camera scope.

Response: Short-lived `veyviz-mobile-recording-export-download` token and scrubbed readiness metadata only. The token is issued only after re-authorizing recording access, owner-scoped job lookup, `status === completed`, unexpired job, and server-side presence of a private export object reference.

Cache/offline: `no-store`. The native app must not persist this token or expose it to WebView state.

Audit event: `mobile.recordings.export_download_read`.

### `GET /api/mobile/v1/recordings/{id}/exports/{jobId}/download`

Purpose: Stream completed export bytes through the Mobile BFF.

Auth: Bearer token required and `x-veyviz-mobile-export-download-token` required.

Permission: `recording.signed_urls.export` plus recording camera scope.

Response: Binary attachment stream with private `no-store` headers. The gateway validates token claims, owner scope, completed job state, configured bucket allowlist, and tenant-scoped object key before reading storage.

Cache/offline: `private, no-store`; not persisted offline.

Implementation status: Server-streamed completed export handoff is implemented for jobs that have a private `exportObjectRef`. Copy-only worker execution can now create that ref for non-watermarked MP4 jobs. A guarded ffmpeg watermark/transcode path exists but still needs real storage/ffmpeg canary evidence. Native filesystem/share implementation, device proof, storage canary proof, and canary evidence remain release blockers.

Audit event: `mobile.recordings.export_download_stream`.

### `GET /api/mobile/v1/lnpr/visits`

Purpose: List LNPR visits and hits.

Auth: Bearer token required.

Feature flag: Requires `MOBILE_LNPR_ENABLED`.

Permission: `analytics.lnpr.read` or equivalent LPR read permission plus camera/site scope. Full plate text requires explicit `analytics.lnpr.full_plate.read` or `lpr.plates.full_read`; role names alone do not unmask plates.

Request: `siteId`, `plate`, `hitOnly`, `from`, `to`, `cursor`, `limit`.

Response: Visit cards with visit id, plate display policy, camera/site/floor/zone context and display-order hints, timestamp, direction, confidence, hit status, `priority`, and `rail`. List cards omit heavy decision history; detail/triage responses may include authorized visit decisions.

Pagination/filter: Cursor pagination.

Cache/offline: `no-store` in the current implementation; sensitive plate policy follows tenant rules.

Implementation status: Implemented behind `MOBILE_LNPR_ENABLED`; responses return masked or explicitly permitted plate summaries only.

Audit event: `mobile.lnpr.visits.list`.

### `POST /api/mobile/v1/lnpr/plates/history`

Purpose: Return authorized plate history.

Auth: Bearer token required.

Feature flag: Requires `MOBILE_LNPR_ENABLED`.

Permission: `analytics.lnpr.read` plus scope and plate-history policy. Full plate text requires explicit full-plate permission.

Request: Body `{ "plateText": "KA01AB1234", "from": "...", "to": "...", "limit": 25, "cursor": "..." }`. Native clients must use this body-based route so raw plate text is not placed in URL paths, browser/client history, edge access logs, or route telemetry. The Mobile BFF forwards bounded filter fields in the request body with `plateText`.

Response: Authorized sightings and summary counts.

Pagination/filter: Cursor pagination.

Cache/offline: `no-store` unless tenant policy explicitly allows short metadata caching.

Implementation status: Implemented behind `MOBILE_LNPR_ENABLED`; responses return masked or explicitly permitted history only. The unsafe path-param route has been removed from the mobile controller; native mobile must not send plate values in URL paths.

Audit event: `mobile.lnpr.vehicle_history`.

### `POST /api/mobile/v1/lnpr/hits/{id}/triage`

Purpose: Record a one-time mobile triage decision for an LNPR visit or hit without changing durable vehicle policy.

Auth: Bearer token required.

Feature flag: Requires `MOBILE_LNPR_ENABLED`.

Permission: `lpr.visits.annotate` plus camera/site scope.

Request:

```json
{
  "decision": "denied_entry",
  "approvedByName": "Supervisor name",
  "approvedByRole": "Security manager",
  "approvalNote": "Denied from mobile review",
  "approvalExpiresAt": "2026-07-08T12:00:00.000Z",
  "notes": "Optional operator notes"
}
```

Allowed decisions: `denied_entry`, `authorized_once`, `authorized_by_manager`, `false_read`, `escalated`, `resolved`.

Response: The updated mobile LNPR visit payload, masked according to role and plate policy.

Pagination/filter: None.

Cache/offline: `no-store`; do not show final success until backend confirms. Offline retry is allowed only if a future idempotency layer is added.

Implementation status: Implemented behind `MOBILE_LNPR_ENABLED` through the existing `LprAuthorityRoutingService.recordLprVisitDecision` path. Full denied-path/audit matrix remains a release blocker.

Audit event: `mobile.lnpr.triage`.

### `POST /api/mobile/v1/devices/register`

Purpose: Register or update push token and mobile device metadata.

Auth: Bearer token required.

Permission: `topology.sites.read` as the active tenant/site membership gate. The service also scopes registration to the authenticated principal.

Feature flag: Device metadata registration requires `MOBILE_API_V1_ENABLED`; push token forwarding additionally requires `MOBILE_PUSH_ENABLED`. When push is disabled, the BFF drops the push token before service handling and registers only device metadata.

Request: `{ "deviceId": "mob_dev_123", "platform": "ios", "pushToken": "opaque_push_token", "appVersion": "1.0.0", "osVersion": "18.0" }`.

Response: `{ "data": { "deviceId": "mob_dev_123", "platform": "ios", "appVersion": "1.0.0", "osVersion": "18.0", "lastSeenAt": "ISO date", "disabledAt": null }, "meta": {} }`. Raw push tokens, push-token hashes, topology internals, session ids, and refresh-token material are never returned.

Pagination/filter: None.

Cache/offline: `no-store`; retryable with same device id.

Audit event: `mobile.device.register`.

### `GET /api/mobile/v1/devices`

Purpose: List this principal's registered mobile devices.

Auth: Bearer token required.

Permission: `topology.sites.read` as the active tenant/site membership gate. The service scopes topology reads to the authenticated principal.

Request: Optional `limit`.

Response: Device cards with device id, platform, app version, OS version, last seen time, and disabled/revoked state. Push-token hashes, raw push tokens, internal topology fields, session secrets, and refresh token material are never returned.

Pagination/filter: Bounded list.

Cache/offline: `no-store`; device/session state must not be persisted as general offline data.

Audit event: `mobile.devices.list`.

### `DELETE /api/mobile/v1/devices/{deviceId}`

Purpose: Remove push token/device registration for this principal.

Auth: Bearer token required.

Permission: `topology.sites.read` as the active tenant/site membership gate. The service scopes unregister to the authenticated principal.

Request: Path `deviceId`.

Response: `{ "data": { "unregistered": true, "revokedSessions": 1 }, "meta": {} }`.

Pagination/filter: None.

Cache/offline: `no-store`; retryable.

Audit event: `mobile.device.unregister`.

### `GET /api/mobile/v1/notifications`

Purpose: List mobile notifications.

Auth: Bearer token required.

Permission: `alerts.alerts.read` plus current-principal notification ownership. The service rechecks resource-level permission for each referenced alert, camera, recording, or LNPR visit before returning it.

Request: `unreadOnly`, `cursor`, `limit`.

Response: Notification cards with id, type, safe title/body, resource reference, read state, created time, and expiry. Push-token hashes, raw push tokens, media URLs, bucket/storage URLs, web BFF paths, and unpermitted LNPR plate text are never returned.

Pagination/filter: Cursor pagination.

Cache/offline: `no-store` in the current implementation; notification state and deep links must not be persisted as general offline data.

Audit event: `mobile.notifications.list`.

### `POST /api/mobile/v1/notifications/read`

Purpose: Mark one or more notifications as read.

Auth: Bearer token required.

Permission: `alerts.alerts.read` plus notification owner.

Request: `{ "notificationIds": ["notif_123"] }`.

Response: `{ "data": { "notificationIds": ["notif_123"], "modifiedCount": 1, "readCount": 1 }, "meta": { "action": "notifications_marked_read" } }`.

Pagination/filter: None.

Cache/offline: `no-store`; idempotent retry is allowed.

Audit event: `mobile.notifications.read`.

### `POST /api/mobile/v1/notifications/resolve`

Purpose: Resolve a notification deep link after login/session refresh.

Auth: Bearer token required.

Permission: `alerts.alerts.read` plus notification owner and resource-level permission for the referenced alert, camera, recording, or LNPR visit.

Request: `{ "notificationId": "notif_123" }`.

Response: Notification card plus mobile-safe target `{ "resourceType": "alert|camera|recording|lnpr", "resourceId": "..." }`, or `MOBILE_PERMISSION_DENIED` if the user lost access.

Pagination/filter: None.

Cache/offline: `no-store`.

Audit event: `mobile.notifications.resolve`.

### `GET /api/mobile/v1/app/config`

Purpose: Return app compatibility, feature flags, support links, and maintenance state.

Auth: Bearer token optional. Authenticated calls may include tenant-specific feature flags.

Permission: Public compatibility data; tenant flags require tenant membership.

Request: `platform`, `appVersion`, `buildNumber`.

Response: Minimum supported version, latest recommended version, maintenance mode, feature flags, support URL, privacy URL.

Pagination/filter: None.

Cache/offline: May cache for 15 minutes; maintenance overrides should use short TTL.

Audit event: `mobile.app_config.read`.

## Implementation Placement

Public HTTP adapters live under `services/api-gateway/src/api/mobile`. The Gateway must remain a thin authentication/translation/transport boundary.

Mobile composition and projection belong in the disabled-by-default `services/mobile-experience` owner. Durable mutations and state remain with Product owners such as Alerts, Recordings, Signaling/live authority, Topology, IAM, and LPR. All cross-service calls use typed cataloged contracts and preserve tenant, role, permission, resource, audit, legal, and media controls.

Neither the Gateway nor mobile-experience may bypass owners with direct database or storage access. The native app must never receive an internal route, MediaMTX/RTSP credential, signed URL, bucket, object key, or service token.

Current blockers are tracked in `docs/mobile-v1/immutable-backend-reconciliation.md`: immutable production images, Terraform plan/apply and default-off rollout proof, two-tenant live evidence, credentialed UAT, physical-device media/export acceptance, iOS/store, and push remain pending.
