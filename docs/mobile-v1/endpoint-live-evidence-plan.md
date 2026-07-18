# Mobile v1 Endpoint Live Evidence Plan

Status: `NO_GO`; live proof pending. A default-off Mobile BFF exists in local source, but this document contains no deployment or live endpoint evidence.

This plan applies only to the implemented routes listed in `docs/mobile-v1/endpoint-e2e-audit-matrix.md`. Unsupported/future routes cannot be converted into proof work by supplying credentials, provider configuration, or screenshots.

## Acceptance Rule

For each applicable implemented route, retain safe references for:

- authenticated success with a request ID;
- unauthenticated denial where applicable;
- missing-permission or wrong-role denial;
- tenant, principal, camera, or resource mismatch denial;
- cache behavior, including `Cache-Control: no-store` where required;
- audit write/readback correlation for audited behavior; and
- redaction of auth, stream, media, storage, and plate-sensitive values.

No route is live-proved until the exact environment, deployed revision, feature flags, tenant allowlist, role, device, timestamp, request IDs, and audit-query reference are recorded.

## Evidence Storage

Store long logs, screenshots, and redacted query exports in approved evidence storage. Repo references under `artifacts/mobile-v1/endpoint-evidence/` must contain safe metadata only:

```text
area:
environment:
revision:
tenantAlias:
role:
deviceAlias:
timestamp:
requestIds:
auditQueryRef:
artifactRef:
result:
redactions:
```

## Implemented Route Evidence, All Pending Live Proof

| Family | Success proof | Denial and audit proof |
| --- | --- | --- |
| Auth and sessions | Auth config, PKCE login, refresh, and logout modes through the implemented auth routes | Disabled/revoked/expired and tenant mismatch behavior; token/code/verifier redaction; request and audit correlation |
| Identity and bounded reads | `me`, sites, dashboard, and cameras with real tenant data | Tenant allowlist, role/permission, site/camera scope, bounded response, cache, and audit behavior |
| Alerts and alert media | List, detail, preview/clip/download streaming, one acknowledge, and idempotent acknowledge retry | Missing permission, wrong tenant/camera/alert, media/range denial, no fake success, and mutation audit readback |
| Live WHEP | Session creation and native `POST`/`PATCH`/`DELETE` WHEP lifecycle | Expired or mismatched stream session, wrong camera/tenant/principal, cleanup, and redaction of stream and internal media values |
| Recordings, playback media, and export | Recordings list, authenticated clip/thumbnail stream, native playback, export start/status, authenticated `HEAD` metadata, authenticated `GET` byte stream, valid range response, native download/share, and cleanup | Wrong tenant/principal/camera/recording/job, malformed or multiple range, incomplete/failed job, `416` behavior, storage redaction, and audit readback |
| LPR reads | Visits list and detail with bounded, masked data | Missing permission, tenant/camera/resource mismatch, full-plate denial/masking, and audit readback |

Recording export evidence must not request a download token. The content contract is authenticated `GET`/`HEAD /api/mobile/v1/recording-exports/:id/content`, including byte/range streaming through Gateway after authorization and owner-scope checks.

## Unsupported/Future Work, Not Evidence Pending

- Notification list/read/resolve routes are unimplemented.
- Device list/register/unregister routes are unimplemented.
- Push fanout, FCM/APNs provider delivery, and delivery/revoke proof are unimplemented.
- Server preferences/pins/selected-site routes and dedicated occupancy/operations routes are absent.
- A mobile export/download-token route is absent.

Do not run, record, or accept endpoint proof for these items until implementation and local contract review are complete. Native UI candidates, local state, mocks, or provider configuration are not substitutes.

## No-Go Conditions

- Missing request ID or required audit-readback reference.
- Evidence contains bearer, refresh, stream, push/provider credential material, RTSP, MediaMTX internals, signed URLs, bucket/object identifiers, local file paths, private media, or raw plate text.
- Export evidence claims a download/export token instead of authenticated byte streaming.
- Any route succeeds across tenant, principal, role, camera, or resource boundaries.
- A web-only, legacy, or non-mobile route is presented as `/api/mobile/v1` proof.
- An unsupported/future route is reported as evidence-pending or passed.

The release decision remains `NO_GO` until accepted live artifacts exist; this plan is not proof.
