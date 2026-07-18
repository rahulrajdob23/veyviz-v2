# Veyviz Mobile v1 Load Evidence Plan

Status: `NO_GO`; load proof pending. The local source contains default-off Mobile BFF routes, but no approved staging/pilot target, executed release-grade load run, or accepted load artifact is recorded here.

This plan scopes load evidence to implemented routes. Notification/device routes, push fanout, and FCM/APNs provider delivery are unimplemented and must not appear as merely missing load evidence.

## Required Inputs

- Approved target environment, deployed revision, Mobile BFF enablement/allowlist window, pilot tenant alias, site/camera profile, owner, and approver.
- OIDC test users for allowed roles plus disabled, missing-permission, and cross-tenant denial cases.
- Seeded volumes for sites, cameras, alerts, recordings, export jobs, and LPR visits.
- Real WHEP camera path and private recording/export storage canary.
- Reviewed load harness and safe output directory under `artifacts/mobile-v1/load-evidence/`.

No checked-in command or plan text is itself evidence. Record the exact reviewed harness revision and invocation with the resulting artifact; do not claim a run from a proposed scenario.

## Implemented Route Scenarios

| Scenario | Proposed target profile | Required checks |
| --- | --- | --- |
| Auth/session | Controlled login/refresh/logout rate within IAM limits | Rate limiting, no refresh loop, denial latency, and no sensitive logging |
| Dashboard burst | 100 concurrent users opening bounded dashboard data | p50/p95/p99, response bytes, upstream call count, no unbounded scan, and no tenant leak |
| Camera/live-list reads | 50 users reading large permitted camera sets | Stable bounded ordering, pagination/size, no automatic WHEP session fanout |
| Alerts workflow | 500 list/detail reads, a controlled alert-media sample, and 50 idempotent acknowledges | Cursor/limit behavior, media stream/range behavior, mutation latency, one owner action, audit success, and no fake success |
| WHEP session/proxy | Controlled SD session create and `POST`/`PATCH`/`DELETE` lifecycle | Body bounds, owner latency, expiry/mismatch denial, cleanup, and no internal route leak |
| Recordings/media/export lifecycle | 50 recording-list users, controlled clip/thumbnail playback, and 10 export jobs | Bounded list/media latency, stream/range behavior, queue depth, claim/retry/outcome, and no in-request export processing |
| Export content stream | Controlled authenticated `HEAD`, full `GET`, valid single-range `GET`, and invalid-range sample | `200`/`206`/`416`, time to first byte, bytes streamed, abort cleanup, memory bounds, and authorization denials |
| LPR reads | Bounded visit list/detail queries at pilot volume | Masking, query/response bounds, permission-denial latency, and no plate leakage |
| Poor network | Native slow network, timeout, retry, and recovery around implemented routes | No infinite spinner, safe stale labeling, bounded read retry, and no fake mutation success |

## Unsupported/Future Scenarios

Do not include notification inbox/read/resolve, device registration/revocation, push fanout, provider latency, push tap, or delivery load in a current run. Those routes and backend/provider paths do not exist. They require implementation and local contract review before a load target can be defined.

Local preferences/pins and non-mobile routes are also excluded from `/api/mobile/v1` backend load claims.

## Metrics Required Per Scenario

- request, success, 4xx, 5xx, timeout, retry, and denial counts;
- p50, p95, and p99 latency plus maximum and percentile response bytes;
- downstream call counts where observable;
- audit write/readback correlation for mutations and required denied paths;
- export queue depth, claim latency, worker attempts, and completion/failure counts;
- export stream status, time to first byte, bytes, range outcomes, aborts, and memory/CPU samples;
- Gateway and affected owner CPU/memory references; and
- web smoke from the same run window.

Thresholds must be approved and checked in or attached to the reviewed run before execution. This plan does not invent pass thresholds or report a result.

## Safe Evidence Format

```json
{
  "suite": "mobile-v1-pilot",
  "runId": "mobile-v1-load-YYYYMMDD-HHMM",
  "environment": "approved-environment",
  "revision": "deployed-revision",
  "window": { "startedAt": "ISO-8601", "endedAt": "ISO-8601" },
  "result": "blocked-or-passed-or-failed",
  "tenantAlias": "safe-pilot-alias",
  "roles": ["operator"],
  "requestIds": ["safe-request-reference"],
  "auditIds": ["safe-audit-reference"],
  "harnessRef": "artifact-or-commit-reference",
  "thresholdRef": "approved-threshold-reference",
  "redactions": ["authorization", "payloads", "resource-identifiers", "target-config"],
  "owner": "release-owner",
  "approvedBy": "release-approver",
  "metrics": { "surfaces": [] }
}
```

## No-Go Conditions

- Any tenant, site, camera, alert, recording/export job, or LPR scope leak.
- Any artifact exposes auth/stream/provider credential material, RTSP, MediaMTX internals, signed URLs, storage identifiers, local file paths, private media, or raw plate text.
- Dashboard/camera-list requests trigger unbounded work or automatic stream-session generation.
- Export generation performs copy, transcode, watermark, or thumbnail work in the request thread.
- Export proof claims a download token rather than authenticated byte streaming.
- An alert acknowledge or export lifecycle reports success before owner confirmation.
- Unsupported push/notification/device behavior is counted as a passed, failed, or pending route scenario.
- Same-window web smoke fails or an approved threshold is breached.

Load proof remains incomplete until a reviewed harness executes against an approved deployed target and the resulting safe artifact passes independent review. The release decision remains `NO_GO`.
