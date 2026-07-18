# Veyviz Mobile v1 Canary And Rollback Plan

Template only. No canary or rollback has run, and the immutable backend has no Mobile BFF; see `immutable-backend-reconciliation.md`.

Status: plan only; no mobile v1 canary or rollback proof has been run.

## Preconditions

- All release gates in `docs/mobile-v1/release-gates.md` are green except canary-only evidence.
- `docs/mobile-v1/performance-report.md` has a completed pilot-volume run.
- `docs/mobile-v1/uat-scripts.md` has passed on the required device matrix.
- `docs/mobile-v1/external-proof-inputs.md` has all required non-repo inputs and evidence refs.
- Mobile feature flags are disabled by default in production configuration.
- Web regression smoke passes before mobile exposure.

## Feature Flags

- `MOBILE_API_V1_ENABLED`
- `MOBILE_API_V1_ALLOWED_TENANTS`
- `MOBILE_PUSH_ENABLED`
- `MOBILE_STREAM_TOKEN_ENABLED`
- `MOBILE_RECORDING_EXPORT_ENABLED`
- `MOBILE_LNPR_ENABLED`
- `MOBILE_OCCUPANCY_ANALYTICS_ENABLED`
- `MOBILE_OPERATIONS_ANALYTICS_ENABLED`

## Canary Phases

| Phase | Exposure | Required checks |
| --- | --- | --- |
| 0 | Backend deployed, mobile flags off | Web smoke, runtime health, no mobile route exposure for unallowlisted tenants |
| 1 | Internal tenant allowlist only | Auth, dashboard, alerts, live list, recordings, LNPR, profile, logout, endpoint denials |
| 2 | Internal media/push subset | WHEP playback, recording playback, export worker/download, push tap, deep-link permission recheck |
| 3 | One pilot tenant | Full UAT script set, performance monitors, audit sampling, support readiness |
| 4 | Limited pilot expansion | Same checks plus rollback rehearsal evidence review |

## Monitors

- Mobile request count, p95/p99 latency, timeout rate, and 4xx/5xx rate.
- Auth login/refresh/logout failures and disabled-user denials.
- Tenant allowlist denials and permission denials.
- Data-backed resource-scope denial/audit pass rate.
- WHEP offer/patch/delete failures, expired stream-token failures, and playback cleanup failures.
- Recording export queue depth, claim failures, retry count, worker failures, and download failures.
- Push registration/fanout/tap/deep-link failures.
- Web smoke status and shared backend health.

## Rollback Triggers

- Tenant or resource-scope leak.
- Auth/session material leak to WebView, logs, or offline cache.
- Stream, storage, bucket, object, signed URL, RTSP, MediaMTX, `/api/media`, or `/web-api` leak.
- Sustained mobile 5xx/timeout spike or p95 latency outside the agreed pilot SLO.
- Export queue growth without worker recovery.
- Push delivery to wrong tenant/user/device.
- Web regression, shared service health regression, or audit-write failure.

## Rollback Steps

1. Disable pilot tenant allowlist for `MOBILE_API_V1_ENABLED`.
2. Disable narrower feature flags as needed: push, LNPR, stream token, WHEP, recording export, export worker, occupancy, and operations summaries.
3. Stop push fanout for mobile devices if notification behavior is suspect.
4. Revoke affected mobile sessions when auth, tenant, or device scope is suspect.
5. Let in-flight export jobs finish only if safe; otherwise pause the worker and mark affected jobs with an honest failure reason.
6. Run web smoke and mobile denied-route checks after flags are disabled.
7. Roll back the deployment only if flags do not remove the bad behavior or shared services are affected.

## Proof Required After Rollback

- Exact flags changed, tenant allowlist before/after, and timestamp.
- Services restarted, if any.
- URLs checked and commands run.
- Web smoke result.
- Mobile route denial result for a formerly allowed canary tenant.
- Session revocation/export/push cleanup evidence, if used.
- Residual user-facing impact and re-forward criteria.
