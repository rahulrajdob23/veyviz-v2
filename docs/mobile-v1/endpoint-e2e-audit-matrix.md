# Mobile v1 Endpoint E2E And Audit Matrix

Status: `NO_GO`. The Mobile BFF is implemented locally and default-off. Local source and contract coverage is not deployment, live endpoint, audit-readback, device, UAT, canary, or release evidence.

This matrix separates three states that must not be collapsed:

- `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING`: a current `/api/mobile/v1` Gateway route exists and has local contract coverage, but no accepted live proof is recorded here.
- `LOCAL_CLIENT_ONLY / NOT_A_MOBILE_ROUTE`: native behavior exists without a corresponding `/api/mobile/v1` route.
- `UNSUPPORTED_FUTURE`: the route or backend behavior does not exist and must not be presented as evidence-pending.

## Implemented Routes, Live Proof Pending

| Family | Current `/api/mobile/v1` routes | Local contract evidence | Live proof still required |
| --- | --- | --- | --- |
| Auth and sessions | `GET auth/config`; `POST auth/login`; `POST auth/refresh`; `POST auth/logout` | PKCE exchange, signed token-response validation, refresh, session/all/other-session logout modes, rate limits, no-store handling, and mismatch denials | Real OIDC users, disabled/revoked/session denial, tenant binding, request IDs, and audit readback |
| Identity and bounded reads | `GET me`; `GET sites`; `GET dashboard`; `GET cameras` | Mobile availability/tenant allowlist guards, permission metadata, bounded DTO composition, and camera scope checks | KGF/Pukalakkatt data-backed success and denial matrix, latency, response size, and audit references |
| Alerts and alert media | `GET alerts`; `GET alerts/:id`; `POST alerts/:id/acknowledge`; `GET alerts/:alertId/preview`; `GET alerts/:alertId/clip`; `GET alerts/:alertId/download` | Read/write permission split, actor-bound acknowledge, idempotency, resource mismatch denial, mutation redaction, and authenticated media streaming behind alert-read permission | Real alert scope, media/range behavior, retry, cross-tenant denial, request IDs, and audit readback |
| Live WHEP | `POST live/sessions`; `POST`, `PATCH`, and `DELETE live/whep/*` | Default-off stream flag, SD-only session contract, tenant/principal/camera binding, bounded WHEP bodies, upstream header filtering, and session-location rewriting | Real camera playback on required devices, expiry/wrong-camera denial, cleanup, and same-window telemetry |
| Recordings, playback media, and export | `GET recordings`; `GET recordings/:recordingId/clip`; `GET recordings/:recordingId/thumbnail`; `POST recordings/:id/exports`; `GET recording-exports/:id`; `GET` and `HEAD recording-exports/:id/content` | Read/export permission split, authenticated recording media streaming, idempotent export lifecycle, private owner generation, tenant/principal/camera checks, single-range handling, and authenticated Gateway byte streaming | Real playback/storage/worker canary, `200`/`206`/`416` behavior, native playback/file/share/cleanup, failure path, request IDs, and audit readback |
| LPR reads | `GET lpr/visits`; `GET lpr/visits/:id` | Default-off LPR flag, bounded queries, masked projections, permission checks, and tenant/camera scope | Data-backed masked/full-plate role behavior, resource denials, request IDs, and audit readback |

## Local Client Behavior, Not Mobile Routes

- Preferences, selected site, and pins are tenant-scoped local app state. They are not server mutation routes and cannot supply server audit evidence.
- LPR history/triage client behavior outside the routes listed above is not evidence for a dedicated Mobile BFF route.

## Unsupported Or Future Routes

| Area | Current state | Evidence rule |
| --- | --- | --- |
| Notification inbox/read/resolve | No `/api/mobile/v1` notification routes | Do not schedule endpoint, audit, load, or UAT proof as though these routes exist |
| Device list/register/unregister | No `/api/mobile/v1` device routes | Native registration candidates do not establish a backend contract |
| Push fanout and FCM/APNs provider delivery | No fanout implementation or provider integration | This is implementation work, not missing live evidence |
| Server preferences/pins/selected-site mutations | No `/api/mobile/v1` server routes | Treat current behavior as local-only unless a future contract is approved and implemented |
| Dedicated occupancy and operations analytics routes | No dedicated `/api/mobile/v1` routes | Dashboard composition is the only current mobile route evidence; do not claim separate endpoint coverage |
| Export download-token route | Intentionally absent | Export content uses authenticated `GET`/`HEAD` byte streaming; do not request or claim an export/download token |

## Required Security Assertions

- Every route in the implemented table must retain explicit auth, tenant, role, permission, and feature-flag behavior appropriate to that route.
- Sensitive responses and all export content responses must remain private and no-store.
- Denial proof must fail closed across tenant, principal, camera, alert, recording/export job, and LPR resource boundaries.
- Evidence must redact bearer/refresh/stream material, RTSP or MediaMTX internals, storage identifiers, signed URLs, local file paths, private media, and raw plate text.
- Export content proof must show authenticated byte streaming and bounded range behavior without exposing owner storage location or credentials.
- Unsupported/future rows cannot be promoted by screenshots, operator configuration, mocked provider responses, or plan text.

Release remains `NO_GO` until live proof exists for the implemented release scope and every unsupported release requirement is either implemented and proved or explicitly removed from mobile v1 scope through an approved decision.
