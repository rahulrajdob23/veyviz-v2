# Veyviz Mobile v1 Observability Evidence Plan

Status: `NO_GO`; live observability proof pending. The current worktree has local, default-off mobile routes but no accepted same-window runtime monitor, audit-readback, canary, or rollback evidence.

This plan covers implemented route families only. Push routes, fanout, and FCM/APNs provider delivery are unimplemented and therefore have no valid runtime observability target.

## Required Inputs

- Monitoring/dashboard owner, on-call owner, support owner, rollback owner, pilot tenant alias, approved run window, deployed revision, and evidence destination.
- Feature-flag snapshot for `MOBILE_API_V1_ENABLED`, `MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_STREAM_TOKEN_ENABLED`, `MOBILE_RECORDING_EXPORT_ENABLED`, `MOBILE_LNPR_ENABLED`, `MOBILE_OCCUPANCY_ANALYTICS_ENABLED`, and `MOBILE_OPERATIONS_ANALYTICS_ENABLED` where those flags exist in the deployed revision.
- Safe references for metrics, logs, traces, audit readback, web regression smoke, and rollback checks under `artifacts/mobile-v1/observability-evidence/`.

## Implemented Runtime Monitor Matrix

| Area | Required evidence | Rollback signal |
| --- | --- | --- |
| Mobile API traffic | Request count by implemented route family, tenant allowlist state, status class, p50/p95/p99 latency, timeout rate, 4xx, and 5xx | Sustained error, timeout, or latency breach |
| Auth/session | Login, refresh, logout modes, disabled/revoked denial, refresh failure, and secure client cleanup correlation | Auth failure spike, refresh loop, or revoked session accepted |
| Permission/tenant safety | Allowlist, tenant, permission, principal, camera, and resource denials with audit correlation | Any scope leak or required audit row missing |
| Bounded reads | Sites, dashboard, cameras, alerts, recordings, and LPR response size, pagination, latency, and upstream call counts | Unbounded response/query, owner timeout spike, or web regression |
| Authenticated media | Recording clip/thumbnail and alert preview/clip/download status, range outcomes, bytes streamed, aborts, authorization denial, and upstream failure | Scope bypass, storage/internal-location leak, stalled stream, or error spike |
| Live WHEP | Session issuance, `POST`/`PATCH`/`DELETE`, expiry/mismatch denial, body-limit rejection, and cleanup | Stream/internal-location leak, wrong-camera success, or cleanup failure spike |
| Recording export lifecycle | Queued/running/completed/failed state, queue depth, claim failures, retries, worker outcome, and audit correlation | Queue breach, false completion, bypassed audit, or worker failure spike |
| Recording export content | Authenticated `GET`/`HEAD`, `200`/`206`/`416`, range rejection, bytes streamed, aborts, upstream timeout, and authorization denial | Scope bypass, storage reference leak, stalled stream, or error spike |
| Web protection | Web smoke, protected-route status, Gateway/owner health, and shared backend health in the same window | Any web regression during mobile exposure |

## Required Log Queries

Evidence must include safe references for:

- `/api/mobile/v1` requests by current route family, status class, tenant alias, allowlist state, and deployed revision;
- auth failures, refresh failures, logout modes, disabled/revoked denial, and session revocation;
- permission, tenant, principal, camera, alert, recording/export job, and LPR denials;
- authenticated recording clip/thumbnail and alert preview/clip/download status, range outcome, stream abort, and upstream failure;
- WHEP session/proxy failures, body-limit rejection, expiry/mismatch denial, and cleanup;
- export queue and worker outcomes plus authenticated content `GET`/`HEAD`, range status, stream abort, and upstream failure;
- endpoint audit write/readback correlation using request IDs without sensitive context; and
- web smoke and protected web-route results from the same run window.

There is intentionally no push registration, fanout, provider, tap, or revoke query requirement in the executable matrix because those backend paths are not implemented. Before push enters this plan, its routes, fanout, provider ownership, redaction, metrics, and focused local contracts must exist.

## Required Artifact Shape

```json
{
  "suite": "mobile-v1-observability-evidence",
  "runId": "mobile-observability-YYYYMMDD-HHMM",
  "environment": "approved-environment",
  "revision": "deployed-revision",
  "tenantRef": "safe-tenant-alias-or-ticket",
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
    "boundedReads": "artifact:artifacts/mobile-v1/observability-evidence/run/bounded-reads.md",
    "authenticatedMedia": "artifact:artifacts/mobile-v1/observability-evidence/run/authenticated-media.md",
    "streamMedia": "artifact:artifacts/mobile-v1/observability-evidence/run/stream-media.md",
    "recordingExport": "artifact:artifacts/mobile-v1/observability-evidence/run/recording-export.md",
    "recordingExportContent": "artifact:artifacts/mobile-v1/observability-evidence/run/recording-export-content.md",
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

- Any artifact exposes auth/stream/provider credential material, RTSP, MediaMTX internals, signed URLs, storage identifiers, local file paths, raw plate text, private media, raw payload dumps, tenant/user PII, or secret-bearing query output.
- Export telemetry describes download-token issuance instead of authenticated content streaming.
- Required metrics, audit readback, web smoke, or rollback signals are missing for an implemented route in scope.
- Push/provider monitor screenshots or mocks are presented as runtime evidence before the backend exists.
- Any scope violation, false mutation/export completion, or same-window web regression occurs.

Observability proof is complete only when every implemented in-scope area has a safe same-window artifact and an authorized owner decision. The release remains `NO_GO`; unsupported push work and all other release gates remain separate blockers.
