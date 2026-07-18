# Veyviz Mobile v1 Canary Evidence Plan

Template only. Canary is blocked because the immutable backend has no Mobile BFF; see `immutable-backend-reconciliation.md`.

Status: blocked pending operator canary window, pilot tenant, device matrix, provider config, and evidence destination. This plan defines the evidence required to move from local readiness to internal canary or pilot exposure. It does not contain secrets, tokens, private media, raw plate values, provider payloads, bucket/object keys, or production data dumps.

## Purpose

Pack 18 requires a canary rollout and rollback path that protects the existing live web application and keeps mobile feature flags off by default until explicitly enabled for an allowlisted tenant. This plan defines the evidence shape that must be produced when operators run canary phases 0-4 from `docs/mobile-v1/canary-rollback-plan.md`.

## Required Inputs

- Internal tenant id, pilot tenant id, support owner, rollback owner, and approved run window.
- Feature flag authority for `MOBILE_API_V1_ENABLED`, `MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_PUSH_ENABLED`, `MOBILE_STREAM_TOKEN_ENABLED`, `MOBILE_RECORDING_EXPORT_ENABLED`, `MOBILE_LNPR_ENABLED`, `MOBILE_OCCUPANCY_ANALYTICS_ENABLED`, and `MOBILE_OPERATIONS_ANALYTICS_ENABLED`.
- Real OIDC users, iOS/Android devices, WHEP stream, FCM/APNs config, storage/export canary config, pilot-volume profile, UAT signoff path, and audit query access.
- Evidence output directory under `artifacts/mobile-v1/canary-evidence/`.

## Phase Evidence Matrix

| Phase | Exposure | Required evidence |
| --- | --- | --- |
| 0 | Backend deployed, flags off | Web smoke, runtime health, feature flag snapshot showing mobile off, unallowlisted tenant denial |
| 1 | Internal tenant allowlist | Auth/session/device proof, dashboard/live/alerts/recordings/LNPR/profile/logout success, denied route matrix sample |
| 2 | Internal media/push subset | WHEP playback, recording playback, export download/share, push tap logged-in/out, revoked-device denial |
| 3 | One pilot tenant | Full UAT pass, endpoint/audit evidence references, load evidence references, monitor snapshots, support readiness |
| 4 | Limited pilot expansion | Phase 3 checks repeated, rollback rehearsal evidence reviewed, expansion decision and owner signoff |

## Required Artifact Shape

Evidence must be JSON or Markdown stored below `artifacts/mobile-v1/canary-evidence/`. Use short artifact references in docs, for example:

```json
{
  "suite": "mobile-v1-canary-evidence",
  "runId": "mobile-canary-YYYYMMDD-HHMM",
  "environment": "staging-or-production",
  "phase": 1,
  "tenantRef": "tenant-alias-or-ticket-id",
  "window": { "startedAt": "ISO-8601", "endedAt": "ISO-8601" },
  "flags": {
    "beforeRef": "artifact:artifacts/mobile-v1/canary-evidence/run/flags-before.md",
    "afterRef": "artifact:artifacts/mobile-v1/canary-evidence/run/flags-after.md"
  },
  "evidenceRefs": {
    "webSmoke": "artifact:artifacts/mobile-v1/canary-evidence/run/web-smoke.md",
    "endpointAudit": "artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json",
    "load": "artifact:artifacts/mobile-v1/load-evidence/run/summary.json",
    "uat": "artifact:artifacts/mobile-v1/canary-evidence/run/uat-summary.md"
  },
  "checks": [
    { "name": "unallowlisted tenant denied", "ok": true },
    { "name": "web smoke passed during canary window", "ok": true }
  ],
  "decision": "hold-or-advance-or-rollback"
}
```

## Required Monitors

Each phase must capture monitor references for:

- mobile request count, p95/p99 latency, timeout rate, 4xx rate, and 5xx rate;
- auth login, refresh, logout, logout-all, disabled-user denial, and revoked-session denial;
- tenant allowlist denial and permission denial counts;
- stream-token issuance, WHEP offer/patch/delete, playback cleanup, and expired token failures;
- recording export queue depth, claim failures, worker retries, completed jobs, failed jobs, and download failures;
- push registration, fanout, provider delivery, tap/deep-link resolution, and revoked-device denial;
- endpoint audit write/readback success;
- web smoke and shared backend health.

## Rollback Evidence

Rollback evidence is required for every rehearsal or real rollback:

- exact feature flags changed, tenant allowlist before/after, timestamp, and operator;
- whether push fanout, stream token, recording export, export worker, LNPR, occupancy, or operations summaries were disabled;
- mobile route denial result for the formerly allowed tenant;
- web smoke result after rollback;
- session revocation, export cleanup, and push cleanup evidence when used;
- residual user impact and re-forward criteria.

## No-Go Conditions

- Any web regression or shared-service health regression during the canary window.
- Any tenant, resource, site, floor, zone, camera, recording, alert, notification, or LNPR data leak.
- Any artifact includes bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX internals, signed URLs, bucket names, object keys, local `file://` URIs, raw plate text, private media, provider payloads, or `/web-api` mobile proof.
- Feature flags cannot be disabled quickly or tenant allowlist cannot be narrowed.
- Push reaches a wrong tenant, wrong user, wrong device, revoked device, or stale session.
- Recording export bypasses permission, audit, queueing, rate limits, or cleanup expectations.
- Mobile reports mutation success before backend confirmation.
- p95/p99 latency, timeout rate, 5xx rate, audit failure rate, export queue depth, or push failure rate exceeds the agreed pilot threshold.

## Completion Rule

Do not mark canary proof complete until every executed phase has a current safe artifact, no no-go condition is present, rollback evidence exists or a rehearsal artifact is linked, and the final decision is explicitly `hold`, `advance`, or `rollback` with owner signoff.
