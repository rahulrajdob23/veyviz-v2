# Veyviz Mobile v1 UAT Evidence Plan

Status: `NO_GO`; operator/device UAT pending. Local contracts and the Galaxy F22 debug launch record are not authenticated workflow, iOS, live media, export, or release evidence.

UAT must distinguish implemented workflows awaiting live proof from unsupported/future workflows that cannot be executed.

## Required Inputs For Implemented Workflows

- Required Android and iOS device matrix with model, OS, app build, tenant alias, role, and timestamp.
- Operator-provided OIDC users for allowed, disabled, revoked, missing-permission, and cross-tenant cases.
- Tenant/site/camera data with online/offline/degraded cameras, alerts, recordings, and LPR visits.
- Real WHEP SD camera path and native adapter evidence.
- Private recording/export canary, authenticated byte-stream target, native file/share target, and cleanup expectation.
- Safe evidence destination under `artifacts/mobile-v1/uat-evidence/` plus audit/readback access.

FCM/APNs configuration is not a UAT input for the current implementation. Push routes, fanout, and providers must be implemented first.

## Script Evidence Matrix

| Script | Implementation state | Required live evidence |
| --- | --- | --- |
| Script 1 - Auth And Site Entry | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | PKCE login/refresh/logout modes, disabled/revoked/cross-tenant denial, request/audit IDs, secure-storage and state-clearing inspection |
| Script 2 - Situation Dashboard | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | Tenant-bounded dashboard/sites/cameras, optional-data warnings, response bounds, screenshots/video, and request/audit references |
| Script 3 - Alerts | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | List/detail, authenticated preview/clip/download media, one acknowledge, idempotent retry, permission/tenant/resource denial, and audit readback |
| Script 4 - Live Playback | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | Native SD WHEP create/offer/patch/delete, expiry/mismatch denial, cleanup, and no internal location leak |
| Script 5 - Recordings And Export | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` for recording list, authenticated clip/thumbnail streaming, export lifecycle, and export content | Recording list, private playback, export start/status, authenticated `HEAD`/`GET` export byte stream including range, native file/share/cleanup, denial, failure, and audit references |
| Script 6 - LPR Review | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` for visit list/detail only | Masked list/detail, permission/tenant/camera/resource denial, request IDs, and audit references; do not claim a dedicated mobile history/triage route |
| Script 7 - Push And Deep Links | `UNSUPPORTED_FUTURE / DO_NOT_RUN` | None accepted until device routes, fanout, provider integration, redaction, and local contracts are implemented |
| Script 8 - Offline And Poor Network | `LOCAL_CLIENT_CONTRACT / DEVICE_PROOF_PENDING` | Stale read labels, bounded retries, failed acknowledge/export/WHEP behavior, recovery, and no fake success across implemented workflows |

## Required Artifact Shape

```json
{
  "suite": "mobile-v1-uat-evidence",
  "runId": "uat-YYYYMMDD-HHMM",
  "status": "blocked-or-passed-or-failed",
  "deviceMatrix": [
    {
      "platform": "android-or-ios",
      "class": "required-device-class",
      "deviceModel": "safe-model",
      "osVersion": "safe-version",
      "appBuild": "version-or-build-id",
      "tenant": "safe-tenant-alias",
      "role": "viewer-or-operator-or-admin-or-restricted",
      "timestamp": "ISO-8601"
    }
  ],
  "scriptResults": [
    {
      "script": "Script 1 - Auth And Site Entry",
      "implementationState": "implemented-live-proof-pending",
      "status": "blocked-or-passed-or-failed",
      "requestIds": ["safe-request-reference"],
      "auditIds": ["safe-audit-reference"],
      "evidenceRefs": ["artifact:artifacts/mobile-v1/uat-evidence/redacted-file.ext"],
      "notes": "redacted operator note"
    }
  ],
  "checks": {
    "secretsRedacted": true,
    "platesRedacted": true,
    "mediaRedacted": true,
    "requestIdsCaptured": true,
    "auditIdsCaptured": true,
    "unsupportedRoutesNotClaimed": true,
    "noGoConditionsAbsent": true
  }
}
```

## No-Go Conditions

- Evidence exposes auth/stream/provider credential material, RTSP, MediaMTX internals, signed URLs, storage identifiers, local file paths, raw plates, private media, or raw payloads.
- Export evidence requests or claims a download token rather than authenticated `GET`/`HEAD` byte streaming.
- Any protected action lacks required request/audit references or any denial path succeeds.
- Web-only, legacy, non-mobile, mocked, or local-only behavior is labeled as a live `/api/mobile/v1` pass.
- Script 7 is executed or marked evidence-pending/passed before push backend implementation exists.
- Required device classes, redaction, endpoint/load/observability/canary/rollback references, or same-window evidence are missing.

UAT cannot be complete while Script 7 remains an unimplemented release requirement. It may proceed only as a clearly scoped partial run for implemented workflows, and the overall release remains `NO_GO` unless push is implemented and proved or formally removed from mobile v1 scope.
