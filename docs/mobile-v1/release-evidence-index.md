# Veyviz Mobile v1 Release Evidence Index

Status: not release-ready.

This index maps the mobile v1 release Definition of Done to the current proof, the remaining live proof, and the executable gate that prevents accidental release claims. It is intentionally stricter than a summary: every item must have current evidence before mobile v1 can move to internal canary, pilot tenant, or production release.

## Evidence Rules

- Local gates prove source, contract, and document readiness only.
- Live gates prove runtime behavior with real tenant data, devices, OIDC users, streams, push provider, storage/export, monitoring, and canary windows.
- Safe artifacts must live under `artifacts/mobile-v1/` and must not contain secrets, bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX, signed URLs, bucket/object keys, `file://`, raw plate text, private media, provider payloads, raw production payload dumps, or `/web-api` mobile proof.
- A partial row must stay partial until the missing live evidence is linked and checked.

## Release Definition Of Done Evidence Matrix

| # | Requirement | Current evidence | Missing live proof | Gate |
| --- | --- | --- | --- | --- |
| 1 | `/api/mobile/v1` endpoints complete, versioned, documented, and feature-flagged | `docs/mobile-api-contract-v1.md`, `docs/mobile-release-readiness.md`, `check:mobile-v1:release-readiness-local`, `check:mobile-v1:endpoint-audit-coverage` | data-backed endpoint-by-endpoint HTTP/e2e and audit readback | Partial |
| 2 | Existing web APIs and web UI pass regression tests | `docs/mobile-v1/web-regression-baseline.md`, `check:mobile-v1:web-nonregression`, local web build proof in `context/CURRENT_TASK.md` | final same-window web build/smoke during canary | Partial |
| 3 | Mobile APIs enforce auth, tenant, site, floor, zone, camera, recording, LNPR, and role permissions | `check:mobile-v1:security-audit-matrix`, `check:mobile-v1:endpoint-audit-coverage`, guard matrix specs | live resource-scope denial and audit readback for every endpoint family | Partial |
| 4 | Dashboard and live APIs are bounded, summarized, and performance-tested | `check:mobile-v1:local-performance-safety`, `docs/mobile-v1/load-evidence-plan.md` | pilot-volume load evidence for dashboard/live/alerts/recordings/LNPR/notifications/analytics | Partial |
| 5 | Stream token uses short-lived opaque token/proxy handoff and never exposes permanent stream credentials | `check:mobile-v1:native-media-boundary`, stream/WHEP docs in `docs/mobile-release-readiness.md` | real WHEP camera stream proof on iOS and Android, expired/wrong-camera denied-path audit | Partial |
| 6 | Recording export is async, idempotent, permissioned, audited, rate-limited, and watermarked when required | export worker notes in `docs/mobile-release-readiness.md`, `check:mobile-v1:native-media-boundary`, `check:mobile-v1:endpoint-audit-coverage` | storage/export canary, native download/share proof, watermark/transcode proof when enabled | Partial |
| 7 | Alert acknowledge is idempotent and audited | alert acknowledge notes in `docs/mobile-release-readiness.md`, endpoint audit inventory | live idempotency retry, denied-path, and audit readback | Partial |
| 8 | LNPR data is masked/permissioned according to role and tenant policy | LNPR masking notes in `docs/mobile-release-readiness.md`, security/audit matrix | live full-plate denied/masked proof and LNPR triage audit readback | Partial |
| 9 | Notification inbox and device token lifecycle are safe | `check:mobile-v1:push-provider-readiness`, device/notification notes in `docs/mobile-release-readiness.md` | FCM/APNs delivery, push tap logged in/out, revoked-device denial, provider failure evidence | Partial |
| 10 | Native app handles auth refresh, logout, cache clearing, offline states, slow networks, and media playback safely | native client notes in `docs/mobile-release-readiness.md`, `check:mobile-v1:native-screen-bridge`, `check:mobile-v1:native-media-boundary`, `check:mobile-v1:native-device-proof-tool`, `artifacts/mobile-v1/native-device-proof/latest/native-device-proof-preflight.json` | real iOS/Android device smoke, offline/poor network UAT, native playback proof | Partial |
| 11 | UAT scripts exist for guard, operator, manager, admin, and viewer roles | `docs/mobile-v1/uat-scripts.md`, `docs/mobile-v1/uat-evidence-plan.md`, `check:mobile-v1:uat-evidence-plan` | role/device matrix execution and signoff artifacts | Partial |
| 12 | Canary rollout and rollback plan exist | `docs/mobile-v1/canary-rollback-plan.md`, `docs/mobile-v1/canary-evidence-plan.md`, `check:mobile-v1:canary-evidence-plan` | canary execution, rollback rehearsal/evidence, monitored expansion decision | Partial |
| 13 | Production mobile feature flags are off by default until explicitly enabled | `docs/mobile-v1/release-gates.md`, `check:mobile-v1:release-readiness-local`, `check:mobile-v1:observability-evidence-plan` | live flag snapshot before/after canary, tenant allowlist proof, rollback flag proof | Partial |

## Required Evidence Bundle Before Status Change

A release-status change requires all of these safe artifact references and a passing final manifest validated with `docs/mobile-v1/release-evidence-finalization.md`:

- `artifacts/mobile-v1/endpoint-evidence/` for endpoint HTTP/e2e and audit readback.
- `artifacts/mobile-v1/load-evidence/` for pilot-volume dashboard, live groups, alerts, recordings, LNPR, notifications, occupancy, operations, and latency proof.
- `artifacts/mobile-v1/uat-evidence/` for role/device UAT.
- `artifacts/mobile-v1/observability-evidence/` for monitor/log-query/rollback signals.
- `artifacts/mobile-v1/canary-evidence/` for feature flags, canary phases, rollback, and owner decision.
- `artifacts/mobile-v1/web-regression/` for same-window web build, auth-entry smoke, protected-route matrix, and mobile-preview isolation.
- `artifacts/mobile-v1/native-device/` for Android and iOS device proof, auth/offline/session/cache proof, and native playback/download/share proof.
- `artifacts/mobile-v1/media/` for WHEP live, recording playback, export status, download, share, token expiry, and cleanup proof.
- `artifacts/mobile-v1/push/` for FCM/APNs fanout, push tap, unregister, revoked-device denial, and permission recheck proof.
- `artifacts/mobile-v1/storage-export/` for private bucket allowlist, range-read, lifecycle, completed export cleanup, and no signed URL proof.
- `artifacts/mobile-v1/rollback/` for feature-flag rollback, session/device revocation when needed, web smoke after rollback, and owner decision.

## Final Rule

Do not mark mobile v1 ready for internal canary, pilot tenant, or production while any matrix row is `Partial`, `Blocked`, `Missing`, or lacks same-window live evidence. Current status remains `not release-ready`.
