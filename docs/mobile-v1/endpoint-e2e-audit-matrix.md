# Mobile v1 Endpoint E2E And Audit Matrix

Status: partial local coverage; live data-backed proof pending.

This matrix is the local Pack 16 inventory for `/api/mobile/v1`. It proves source-level and focused HTTP coverage exists, but it does not replace real OIDC, real tenant data, audit readback, device, WHEP, push, storage/export, UAT, or canary evidence.

## Local Coverage Gates

- `pnpm run check:mobile-v1:security-audit-matrix`
- `pnpm run check:mobile-v1:endpoint-audit-coverage`
- `pnpm run check:mobile-v1:endpoint-live-evidence-plan`

Live proof collection must follow `docs/mobile-v1/endpoint-live-evidence-plan.md`.

## Required Endpoint Families

| Family | Required local evidence | Live proof status |
| --- | --- | --- |
| Auth and sessions | Route contract, refresh/logout/logout-all guard paths, tenant/principal/session mismatch tests, no-store metadata | Pending real OIDC tenant/user/device proof |
| Profile, sites, preferences, pins, and dashboard | Route contract, permission metadata, preference/pin mutation audit redaction, no-store metadata, bounded composer tests, tenant allowlist denial | Pending data-backed audit readback and pilot tenant proof |
| Devices and notifications | Route contract, permission metadata, device token hashing/encryption tests, resource recheck tests, notification read/resolve audit redaction | Pending FCM/APNs provider and revoked-device delivery proof |
| Alerts and acknowledge | Route contract, read/write permission split, idempotency tests, camera/resource mismatch tests, mutation audit redaction | Pending data-backed alert scope and audit readback proof |
| Cameras, live groups, stream token, and WHEP | Route contract, no-store metadata, bounded live grouping tests, stream token tenant/subject/camera mismatch tests, WHEP proxy redaction tests | Pending real WHEP stream and native adapter proof |
| Recordings, playback, export, and download | Route contract, read/export permission split, idempotent export tests, playback/export token mismatch tests, bucket/object/key redaction tests | Pending real storage/export canary and native file/share proof |
| LNPR, occupancy, and operations analytics | Route contract, LNPR feature flag tests, masked plate tests, triage permission tests, optional analytics permission tests | Pending data-backed resource-scope and audit readback proof |

## Required Security Assertions

- Every mobile controller route is pinned in `mobile-security-matrix.spec.ts`.
- Every protected route has role and permission metadata or an explicit authenticated-only exception.
- Sensitive routes are `Cache-Control: no-store`.
- HTTP guard coverage proves missing bearer, missing permission, tenant allowlist denial, and mobile error envelopes.
- Resource-mismatch tests fail closed for alert, camera, stream token, recording, LNPR, notification, playback, and export paths.
- Mutation audit tests redact push tokens, bearer-like values, stream tokens, playback/export tokens, RTSP strings, signed URLs, bucket/object keys, and full plate text. Notification deep-link denied paths cover invisible resources, malformed targets, unknown resource types, and permission-recheck failures. Media handoff negative tests cover WHEP upstream header stripping, tenant/camera-bound WHEP session location rewriting, recording playback token confusion/tamper denials, unsafe recording-id denial, exact export job/recording binding, and private-storage failure scrubbing.
- The local HTTP guard matrix now enforces a route-complete mutation audit fixture for every protected POST, PATCH, and DELETE Mobile BFF route in the current fixture, including logout, logout-all, device unregister, and WHEP session mutations.
- Release remains blocked until real data-backed endpoint e2e and audit readback evidence exists.
