# Veyviz Mobile v1 Load Evidence Plan

Status: executable locally; blocked pending pilot tenant inputs for the real run. This plan defines the required evidence shape for the release-grade mobile load proof. It does not contain credentials, bearer tokens, refresh tokens, stream tokens, push tokens, raw media URLs, bucket/object keys, raw plate text, or production payload dumps.

## Purpose

Pack 17 requires proof that mobile v1 stays bounded and production-safe at realistic tenant volume. The local `check:mobile-v1:local-performance-safety` gate proves source-level limits and fail-closed contracts. This plan defines the live or staging evidence that must be collected before internal canary or pilot release.

## Required Inputs

- Pilot tenant id, allowed site ids, and allowed camera count profile.
- OIDC mobile test users for viewer, guard/operator, manager, admin, disabled user, and cross-tenant denial user.
- Seeded data volumes for sites, floors, zones, cameras, alerts, recordings, LNPR visits, notifications, mobile devices, and export jobs.
- Real WHEP camera stream and recording/export storage canary configuration.
- FCM/APNs provider configuration and test device token path if push load is included.
- Evidence output directory under `artifacts/mobile-v1/load-evidence/`.

## Required Scenarios

| Scenario | Target volume | Required checks |
| --- | --- | --- |
| Dashboard burst | 100 users opening dashboard | p50/p95/p99 latency, response size, upstream call count, no raw event scan, no tenant leak |
| Live groups large site | 50 users opening sites with 50+ cameras per floor | stable site/floor/zone order, bounded Needs Attention rail, response size, no stream-token fanout |
| Alerts workflow | 500 users receiving/listing alerts and 50 idempotent acknowledges | cursor limits, mutation latency, audit write success, no fake success |
| Recordings workflow | 50 users browsing recordings and 10 export requests | bounded list latency, export queue depth, worker attempts, no in-request video work |
| LNPR workflow | common plate search plus hit triage | masked response payloads, no plate in URL/log artifacts, permission-denial latency |
| Notifications/push | inbox/read/resolve plus provider fanout sample | unread count latency, read idempotency, provider latency, revoked-device denial |
| Occupancy/operations | tenant-sized analytics summary reads | optional section permission gates, row caps, upstream timeout handling |
| Poor network | slow network, timeout, retry, recovery | no infinite spinner, stale read labeling, no fake mutation success |

## Executable Pilot Gate

The checked-in release scenario is `tools/load-tests/scenarios/mobile-v1-pilot.js`, configured by `tools/load-tests/mobile-v1-pilot-catalog.json`. Run its local source/validator tests with:

```powershell
pnpm run check:mobile-v1:load-tooling
```

Run the real pilot after the operator environment is supplied:

```powershell
pnpm run load:mobile-v1:pilot
```

The runner requires `MOBILE_V1_SCENARIO=mobile-v1-pilot-mixed`, base URL, release run id, environment, safe tenant/role/device aliases, an operator-supplied JSON auth context, audit ids, owner, approver, and request timeout. Secrets remain environment-only. The run writes `artifacts/mobile-v1/load-evidence/run/summary.json`, then `check:mobile-v1:load-summary` validates it.

Checked-in pass limits are strict and use `<`, not `<=`:

| Metric | Limit |
| --- | ---: |
| p95 latency | 1000 ms |
| p99 latency | 2000 ms |
| error rate | 1% |
| p95 response bytes | 262144 |
| p99 response bytes | 393216 |
| maximum response bytes | 524288 |

The release scenario covers dashboard, live groups, alerts, recordings, LNPR, notifications, occupancy, and operations with per-surface thresholds and a nonzero request requirement.

## Metrics Required Per Scenario

- request count, success count, 4xx count, 5xx count, timeout count, and retry count;
- p50, p95, and p99 latency;
- maximum and p95 response bytes;
- downstream service call counts where observable;
- audit write success count and audit readback reference for mutations and denied paths;
- queue depth, claim latency, worker attempt count, and completion/failure count for export and push jobs;
- CPU and memory sample references for API Gateway, topology, alerts, recordings, and web services where available;
- web smoke status captured in the same run window.

## Safe Evidence Format

Evidence must be JSON or Markdown stored below `artifacts/mobile-v1/load-evidence/`. Use short artifact references in docs, for example:

```json
{
  "suite": "mobile-v1-pilot",
  "scenario": "mobile-v1-pilot-mixed",
  "runId": "mobile-v1-final-YYYYMMDD-HHMM",
  "environment": "staging",
  "window": { "startedAt": "ISO-8601", "endedAt": "ISO-8601" },
  "result": "passed",
  "tenantAlias": "pilot-tenant",
  "roles": ["operator"],
  "devices": ["android-mid"],
  "requestIds": ["redacted-request-id-per-surface"],
  "auditIds": ["redacted-audit-id"],
  "redactions": ["authorization-header", "response-bodies", "tenant-resource-identifiers", "target-configuration"],
  "owner": "release-owner",
  "approvedBy": "release-approver",
  "metrics": { "thresholds": {}, "surfaces": [] }
}
```

## No-Go Conditions

- Any cross-tenant, cross-site, cross-floor, cross-zone, cross-camera, recording, alert, notification, or LNPR data leak.
- Any response or artifact contains bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX internals, signed URLs, bucket names, object keys, local `file://` URIs, raw plate text, or `/web-api` mobile proof.
- Dashboard or live group requests trigger unbounded scans or stream-token generation for lists.
- Recording export performs video copy, transcode, watermark, or thumbnail work in the request thread.
- Alert acknowledge, LNPR triage, notification read, or export reports success before the backend confirms.
- Push sends to a wrong tenant, wrong user, wrong device, revoked device, or stale session.
- Web smoke fails during the same run window.
- p95 latency, p99 latency, error rate, or response size meets or exceeds any checked-in threshold.

## Completion Rule

Do not mark Pack 17 release-grade performance proof complete until the mixed release scenario has a current validator-passing evidence artifact, every surface passes, no no-go condition is present, and `docs/mobile-v1/performance-report.md` links to the safe artifact reference.
