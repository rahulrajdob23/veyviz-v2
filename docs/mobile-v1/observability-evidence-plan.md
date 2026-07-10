# Veyviz Mobile v1 Observability Evidence Plan

Status: blocked pending live monitoring access, operator canary window, pilot tenant, and evidence destination.

This plan defines the monitor and log-query evidence required before mobile v1 can move from local readiness to internal canary, pilot tenant exposure, or production release. It does not contain secrets, tokens, private media, raw plate values, provider payloads, bucket/object keys, or production data dumps.

## Purpose

Pack 18 requires observability for mobile rollout and rollback. The Mobile BFF must be observable without weakening the existing web app, exposing sensitive data, or relying on screenshots that cannot prove tenant/resource safety.

## Required Inputs

- Monitoring workspace or dashboard owner, on-call owner, support owner, rollback owner, pilot tenant alias, and approved run window.
- Safe evidence output directory: `artifacts/mobile-v1/observability-evidence/`.
- Feature flag snapshot for `MOBILE_API_V1_ENABLED`, `MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_PUSH_ENABLED`, `MOBILE_STREAM_TOKEN_ENABLED`, `MOBILE_RECORDING_EXPORT_ENABLED`, `MOBILE_LNPR_ENABLED`, `MOBILE_OCCUPANCY_ANALYTICS_ENABLED`, and `MOBILE_OPERATIONS_ANALYTICS_ENABLED`.
- Safe redacted monitor exports or artifact references for metrics, logs, traces, audit readback, web smoke, and rollback checks.

## Required Monitor Matrix

| Area | Required evidence | Rollback signal |
| --- | --- | --- |
| Mobile API traffic | mobile API request count, route family, tenant allowlist status, status class, p50/p95/p99 latency, timeout rate, 4xx rate, and 5xx rate | sustained 5xx, timeout, or p95/p99 breach |
| Auth/session | login, refresh, logout, logout-all, disabled-user denial, revoked-session denial, refresh failure, secure logout cleanup | auth failure spike, refresh loop, revoked session accepted |
| Permission/tenant safety | tenant allowlist denial, tenant mismatch denial, missing-permission denial, cross-resource denial, audit write/readback success | any tenant/resource leak or missing audit readback |
| Dashboard/live/list reads | dashboard, live groups, alerts, recordings, LNPR, notifications, occupancy, and operations summary latency and response-size references | unbounded response, expensive query, web smoke failure |
| Stream/media | stream-token issuance/failure, WHEP offer/patch/delete, playback cleanup, expired token denial, wrong-camera token denial | token leak, MediaMTX/RTSP exposure, playback cleanup failure spike |
| Recording export | export queued/running/completed/failed, queue depth, claim failures, worker retries, download-token failures, download failures | queue depth breach, bypassed audit, worker failure spike |
| Push/deep links | device registration, unregister/revoke, fanout attempts, provider delivery, tap resolution, logged-out tap, revoked-device denial | wrong tenant/user/device delivery, provider failure spike |
| Web protection | web smoke status, protected route status, shared backend health, API Gateway health, topology health | any web regression during mobile window |

## Required Log Queries

Evidence must include safe references to log queries or query results for:

- `/api/mobile/v1` request count by route family, status class, tenant alias, and feature flag state.
- Mobile error codes: `MOBILE_UNAUTHENTICATED`, `MOBILE_SESSION_EXPIRED`, `MOBILE_PERMISSION_DENIED`, `MOBILE_TENANT_MISMATCH`, `MOBILE_RATE_LIMITED`, `MOBILE_ACTION_BACKEND_PENDING`, and `MOBILE_UPSTREAM_UNAVAILABLE`.
- Auth failures, refresh failures, logout/logout-all, disabled-user denial, revoked-session denial, and session revocation.
- Stream-token failures, expired stream token denial, wrong-camera denial, WHEP offer/patch/delete failures, and playback cleanup failures.
- Recording export queue depth, stale queued jobs, claim failures, worker retries, failed jobs, completed jobs, download-token failures, and download failures.
- Push registration, fanout, provider delivery, provider failure, tap/deep-link resolution, wrong-device prevention, revoked-device denial, and unregister.
- Endpoint audit write/readback for protected reads and mutations, with request id only and no sensitive context.
- Web smoke and protected web-route checks during the same rollout window.

## Required Artifact Shape

Evidence must be JSON or Markdown stored below `artifacts/mobile-v1/observability-evidence/`. Use short artifact references in docs, for example:

```json
{
  "suite": "mobile-v1-observability-evidence",
  "runId": "mobile-observability-YYYYMMDD-HHMM",
  "environment": "staging-or-production",
  "tenantRef": "tenant-alias-or-ticket-id",
  "window": { "startedAt": "ISO-8601", "endedAt": "ISO-8601" },
  "owners": {
    "monitoring": "operator-alias",
    "support": "operator-alias",
    "rollback": "operator-alias"
  },
  "monitorRefs": {
    "mobileApiTraffic": "artifact:artifacts/mobile-v1/observability-evidence/run/mobile-api-traffic.md",
    "authSession": "artifact:artifacts/mobile-v1/observability-evidence/run/auth-session.md",
    "permissionTenantSafety": "artifact:artifacts/mobile-v1/observability-evidence/run/permission-tenant-safety.md",
    "streamMedia": "artifact:artifacts/mobile-v1/observability-evidence/run/stream-media.md",
    "recordingExport": "artifact:artifacts/mobile-v1/observability-evidence/run/recording-export.md",
    "pushDeepLinks": "artifact:artifacts/mobile-v1/observability-evidence/run/push-deep-links.md",
    "webProtection": "artifact:artifacts/mobile-v1/observability-evidence/run/web-protection.md",
    "auditReadback": "artifact:artifacts/mobile-v1/observability-evidence/run/audit-readback.md"
  },
  "checks": {
    "featureFlagsCaptured": true,
    "requestIdsCaptured": true,
    "auditReadbackCaptured": true,
    "webSmokeCaptured": true,
    "rollbackSignalsCaptured": true,
    "secretsRedacted": true,
    "noGoConditionsAbsent": true
  },
  "decision": "hold-or-advance-or-rollback"
}
```

## No-Go Conditions

Do not accept observability evidence if any artifact contains bearer token, refresh token, stream token, push token, RTSP, MediaMTX, signed URL, bucket name, object key, `file://`, raw plate text, private media, provider payload, `/web-api` mobile proof, raw production payload dump, unredacted tenant/user PII, or secret-bearing log query output.

Do not advance canary if monitor evidence is missing for mobile request count, p95/p99 latency, timeout rate, 4xx rate, 5xx rate, auth failures, tenant allowlist denials, permission denials, stream-token failures, export queue depth, push failures, endpoint audit write/readback, web smoke, or rollback signals.

## Completion Rule

Observability proof is complete only when every required monitor and log-query area has a safe artifact reference for the same rollout window, rollback signals are captured, no no-go condition appears, owner decision is `hold`, `advance`, or `rollback`, and the evidence links are referenced from canary/UAT/load evidence before release status changes.
