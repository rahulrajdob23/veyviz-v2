# Veyviz Mobile v1 Live Proof Preflight

Blocked preflight template. Do not begin live proof while `immutable-backend-reconciliation.md` reports the Mobile BFF as unsupported.

Status: preflight-only; not release-ready.

Run this before any live endpoint matrix, UAT, canary, or pilot proof. The purpose is to confirm that the operator-owned inputs are available as safe references before starting a proof window. This prevents half-runs where auth, devices, streams, push, storage, audit, or rollback authority are discovered missing after the window starts. The machine-readable intake scaffold is `artifacts/mobile-v1/operator-inputs/operator-inputs.template.json`; a filled manifest must validate with `node tools/quality/mobile-v1-operator-inputs-template.mjs --validate artifacts/mobile-v1/operator-inputs/operator-inputs.json` before live proof starts.

## Required Safe Refs Before Starting

| Area | Required safe refs | Starts proof for | Stop condition |
| --- | --- | --- | --- |
| OIDC/Auth | `ticket://mobile-v1/oidc-auth`, `evidence://mobile-v1/auth-smoke` | PKCE login, refresh, logout, logout-all, disabled-user denial, missing-permission denial, tenant denial | Missing allowed/disabled/revoked/missing-permission/cross-tenant users |
| Devices | `ticket://mobile-v1/device-matrix`, `evidence://mobile-v1/device-smoke` | Android low/mid/high, recent iPhone, older supported iPhone, secure storage, offline, background/foreground | No real Android and iOS coverage |
| Camera/WHEP | `ticket://mobile-v1/whep-camera`, `evidence://mobile-v1/media-live` | Live WHEP playback, stream-token expiry, wrong-camera denial, cleanup | Native adapter is wired; no operator-supplied WHEP-capable camera/evidence window |
| Recordings/media | `ticket://mobile-v1/recordings-media`, `evidence://mobile-v1/recording-playback` | Recording playback, export job, status polling, download/share, denied-path proof | No allowed and denied recording pair |
| Storage/export | `ticket://mobile-v1/storage-export`, `evidence://mobile-v1/storage-export` | Private export bucket allowlist, range-read, lifecycle, cleanup, no signed URL proof | No approved private storage/export path |
| Push | `ticket://mobile-v1/push`, `evidence://mobile-v1/push-canary` | FCM/APNs fanout, tap, unregister, revoked-device denial, permission recheck | No provider config owner or test device token path |
| Pilot data volume | `ticket://mobile-v1/pilot-data-volume`, `evidence://mobile-v1/load` | Pilot-volume load and bounded response proof | Counts missing for sites/floors/zones/cameras/alerts/recordings/LNPR/notifications/devices |
| UAT roles/window | `ticket://mobile-v1/uat-window`, `evidence://mobile-v1/uat` | Guard, security operator, manager, admin, viewer UAT | No UAT window, workflow owner, or redaction rule |
| Monitoring/audit access | `ticket://mobile-v1/monitoring-audit`, `evidence://mobile-v1/observability` | Endpoint/audit matrix, request-id correlation, web smoke, monitor snapshots | No audit/log readback access |
| Canary/rollback authority | `ticket://mobile-v1/canary-rollback`, `evidence://mobile-v1/canary` | Internal canary, pilot canary, rollback, release decision | No flag owner, support owner, rollback owner, or enablement window |

## Preflight Order

1. Confirm OIDC/Auth, Devices, and Camera/WHEP refs.
2. Confirm Push and Storage/export refs.
3. Confirm Pilot data volume and Monitoring/audit access refs.
4. Confirm UAT roles/window refs.
5. Confirm Canary/rollback authority refs.
6. Run local release gates before opening the live proof window.

## Local Commands Before Live Window

```bash
pnpm run check:mobile-v1:operator-inputs-template
pnpm run check:mobile-v1:live-proof-preflight
pnpm run check:mobile-v1:operator-proof-request
node tools/mobile/mobile-native-device-proof.mjs
pnpm run check:mobile-v1:native-device-proof-tool
pnpm run check:mobile-v1:release-readiness-local
pnpm run check:mobile-v1:final-integration-audit
```

## No-Go Conditions

Do not start live proof if Android `adb` is unavailable from PATH, `ADB_PATH`, Android SDK env vars, or `C:\tmp\veyviz-android-platform-tools\platform-tools`, or if any required safe ref is missing, any dependency owner is unknown, web regression is failing, mobile feature flags cannot be rolled back, audit readback is unavailable, devices are not available, WHEP is unavailable, push provider config is unavailable, private export storage is unavailable, pilot-volume data is missing, UAT roles are missing, or rollback authority is unavailable.

Do not store bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX, signed URLs, bucket/object keys, `file://`, raw plate text, private media, provider payloads, raw production payload dumps, `/web-api`, `/api/media`, secrets, passwords, certificates, direct database credentials, direct storage credentials, Redis credentials, Mongo credentials, or unredacted tenant/user PII in this repo.

## Release Rule

Passing this preflight only means a live proof window can start. Mobile v1 remains not release-ready until same-window endpoint, load, UAT, observability, canary, native device, media, push, storage/export, web regression, rollback, and final manifest evidence all pass.
