# Veyviz Mobile v1 UAT Evidence Plan

Status: blocked pending real device/operator UAT inputs.

This plan defines the evidence shape for mobile v1 UAT. It does not claim UAT is complete. Real operator execution is still required before internal canary, pilot tenant release, or production release.

## Required Inputs

- Android low device, Android mid device, and Android high device with model, OS version, app build, tenant, role, and timestamp captured.
- Recent iPhone and older supported iPhone with model, OS version, app build, tenant, role, and timestamp captured.
- Operator-provided OIDC users for allowed, disabled, revoked, missing-permission, and cross-tenant denial paths.
- Tenant/site/floor/zone/camera/LNPR scope that includes multiple sites, multiple floors, multiple zones, online cameras, offline cameras, degraded cameras, active alerts, recent incidents, recordings, and LNPR visits.
- Real WHEP camera stream, native WebRTC adapter proof, recording playback source, export canary object, native download/share target, FCM/APNs provider config, push token path, and canary evidence destination.
- Safe artifact directory: `artifacts/mobile-v1/uat-evidence/`.

## Script Evidence Matrix

| Script | Required evidence | Must prove |
| --- | --- | --- |
| Script 1 - Auth And Site Entry | OIDC PKCE login/refresh/logout/logout-all screenshots or video, request IDs, audit IDs, disabled/revoked denial evidence | Secure native storage only, protected state clears on logout/refresh failure, no auth material in WebView state |
| Script 2 - Situation Dashboard | Dashboard screenshots or video for active alerts, cameras online/offline, critical events, quick live view, recent incidents, notifications, and optional permission removal | Phone-sized situation summary, no desktop table clone, tenant/site/floor/zone prioritization is bounded and permissioned |
| Script 3 - Alerts | Alert list/detail, idempotent acknowledge retry, missing-permission denial, cross-tenant denial, request IDs, audit IDs | One real action, idempotent retry, no fake mutation success, denial is audited |
| Script 4 - Live Playback | Native WHEP offer/answer/patch/delete logs, expired token denial, wrong-camera token denial, screenshots or video | Playback works through `/api/mobile/v1`, cleanup succeeds, no RTSP/MediaMTX/private route leak |
| Script 5 - Recordings And Export | Recording playback, queued export, status polling, completed download/share, failure path, request IDs, audit IDs | Permissioned async export, native-owned download/share, no media/storage refs in JSON or WebView state |
| Script 6 - LNPR Review | LNPR list/detail/history POST, triage, full-plate denial/masking, request IDs, audit IDs | Plate values stay masked unless explicitly permitted, no plate in URL/log, no fake triage success |
| Script 7 - Push And Deep Links | Device register, canary push, tap logged in/out, revoked/unregister denial, provider response reference | Fanout reaches only intended user/device, deep links re-authenticate and re-check permission, payload stays safe |
| Script 8 - Offline And Poor Network | Stale read markers, retry screenshots/video, failed mutation evidence for acknowledge/export/triage/playback/push | Safe reads can be stale, mutations fail closed or explicitly queue, no fake success |

## Required Artifact Shape

Required per-run fields: Device model, OS version, app build, tenant, role, timestamp, request IDs, audit IDs, screenshots or video, and artifactRef/evidenceRefs.


Each UAT run stores a redacted JSON manifest under `artifacts/mobile-v1/uat-evidence/` with this shape:

```json
{
  "suite": "mobile-v1-uat-evidence",
  "runId": "uat-YYYYMMDD-HHMM",
  "status": "blocked|passed|failed",
  "deviceMatrix": [
    {
      "platform": "android|ios",
      "class": "low|mid|high|recent-iphone|older-supported-iphone",
      "deviceModel": "redacted-safe-model",
      "osVersion": "redacted-safe-version",
      "appBuild": "version-or-build-id",
      "tenant": "redacted-tenant-alias",
      "role": "viewer|operator|admin|restricted",
      "timestamp": "ISO-8601"
    }
  ],
  "scriptResults": [
    {
      "script": "Script 1 - Auth And Site Entry",
      "status": "passed|failed|blocked",
      "requestIds": ["req_redacted"],
      "auditIds": ["audit_redacted"],
      "evidenceRefs": ["artifacts/mobile-v1/uat-evidence/redacted-file.ext"],
      "notes": "redacted operator note"
    }
  ],
  "evidenceRefs": [
    "artifacts/mobile-v1/uat-evidence/redacted-summary.md"
  ],
  "checks": {
    "secretsRedacted": true,
    "platesRedacted": true,
    "mediaRedacted": true,
    "requestIdsCaptured": true,
    "auditIdsCaptured": true,
    "noGoConditionsAbsent": true
  }
}
```

## No-Go Conditions

Do not accept UAT evidence if any artifact contains bearer token, refresh token, stream token, push token, RTSP, MediaMTX, signed URL, bucket name, object key, `file://`, raw plate text, private media, provider payload, `/web-api`, `/api/media`, fake mutation success, hidden permission error, desktop-only fallback, or web-only fallback.

Do not mark UAT passed if any required device class is missing, if screenshots/video are not redacted, if request IDs or audit IDs are missing for protected actions, if endpoint/load/canary/media/push evidence is not linked, or if a denial path succeeds.

## Completion Rule

UAT is complete only when all eight scripts pass on the required Android and iOS device matrix, all artifacts are safe, every protected action has request IDs and audit IDs, no no-go condition appears, and links exist to endpoint, load, canary, media, push, storage/export, and rollback evidence.
