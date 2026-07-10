# Veyviz Mobile v1 Operator Proof Request

Status: parked operator action items; not release-ready.

This packet turns the remaining external blockers into exact asks. It is safe to share with the operator team because it asks for references and redacted evidence, not secrets, tokens, private media, raw plates, provider payloads, or storage keys. Generate the machine-readable intake scaffold with `node tools/quality/mobile-v1-operator-inputs-template.mjs --output artifacts/mobile-v1/operator-inputs/operator-inputs.template.json`; validate a filled manifest with `node tools/quality/mobile-v1-operator-inputs-template.mjs --validate artifacts/mobile-v1/operator-inputs/operator-inputs.json`.

## What We Need From You

| Area | Exact ask | Unblocks | Safe evidence reference |
| --- | --- | --- | --- |
| OIDC/Auth | Mobile redirect URI/app scheme, tenant/client config, allowed user, disabled user, revoked-session user, missing-permission user, cross-tenant user, and a non-chat credential source | PKCE login, refresh, logout, logout-all, disabled-user denial, permission denial, tenant denial | `ticket://mobile-v1/oidc-auth`, `evidence://mobile-v1/auth-smoke`, `artifact:artifacts/mobile-v1/auth/summary.json` |
| Devices | Android low/mid/high devices, recent iPhone, older supported iPhone, OS versions, app build, foreground/background capability, and secure-storage proof method | Real device smoke, offline, background/foreground, secure session storage, cache clearing | `ticket://mobile-v1/device-matrix`, `evidence://mobile-v1/device-smoke`, `artifact:artifacts/mobile-v1/native-device/summary.json` |
| Camera/WHEP | Allowed camera IDs, denied camera ID, WHEP-capable path, native WebRTC adapter/library, expired-token case, wrong-camera-token case, and cleanup expectation | Live playback, stream-token expiry, resource-scope denial, cleanup | `ticket://mobile-v1/whep-camera`, `evidence://mobile-v1/media-live`, `artifact:artifacts/mobile-v1/media/live-summary.json` |
| Recordings/media | Allowed recordings, denied recording, playback clip, exportable MP4, expected watermark policy, and private-media redaction rule | Recording playback, export status, export download/share, denied-path proof | `ticket://mobile-v1/recordings-media`, `evidence://mobile-v1/recording-playback`, `artifact:artifacts/mobile-v1/media/recordings-summary.json` |
| Storage/export | Approved export bucket allowlist, lifecycle expectation, range-read proof, native file target, native share target, and cleanup expectation | Completed export download, share sheet, object cleanup, storage boundary proof | `ticket://mobile-v1/storage-export`, `evidence://mobile-v1/storage-export`, `artifact:artifacts/mobile-v1/storage-export/summary.json` |
| Push | FCM/APNs runtime config owner, bundle IDs, sandbox token source, alert canary source, push tap scenario, unregister path, and revoked-device scenario | Push fanout, deep link tap, permission recheck, revoked/unregistered device denial | `ticket://mobile-v1/push`, `evidence://mobile-v1/push-canary`, `artifact:artifacts/mobile-v1/push/summary.json` |
| Pilot data volume | Counts for sites, floors, zones, cameras, online/offline/degraded cameras, alerts, recordings, LNPR visits, notifications, devices, occupancy rows, and operations events | Pilot-volume load, bounded dashboard/live groups, pagination, response-size proof | `ticket://mobile-v1/pilot-data-volume`, `evidence://mobile-v1/load`, `artifact:artifacts/mobile-v1/load-evidence/summary.json` |
| UAT roles/window | Guard, security operator, manager, admin, viewer, test window, workflow checklist owner, redaction rules, and evidence destination | Operator UAT signoff across role-specific workflows | `ticket://mobile-v1/uat-window`, `evidence://mobile-v1/uat`, `artifact:artifacts/mobile-v1/uat-evidence/summary.json` |
| Monitoring/audit access | Log query access, audit readback query, dashboard refs, request-id correlation method, and same-window web smoke refs | Endpoint/audit matrix, observability evidence, web non-regression at canary time | `ticket://mobile-v1/monitoring-audit`, `evidence://mobile-v1/observability`, `artifact:artifacts/mobile-v1/observability-evidence/summary.json` |
| Canary/rollback authority | Internal tenant, pilot tenant, feature-flag owner, enablement window, support owner, rollback owner, rollback approval path, and escalation contact | Internal canary, pilot canary, rollback proof, final release decision | `ticket://mobile-v1/canary-rollback`, `evidence://mobile-v1/canary`, `artifact:artifacts/mobile-v1/canary-evidence/summary.json` |

## Safe Evidence Format

Use only safe references:

```text
ticket://mobile-v1/<area>
evidence://mobile-v1/<area>
artifact:artifacts/mobile-v1/<area>/summary.json
```

Evidence notes may include environment name, tenant alias, role name, device model, OS version, app build, redacted screenshot/video reference, timestamps, request IDs, audit IDs, and pass/fail result.

Never include bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX, signed URLs, bucket/object keys, `file://` paths, raw plate text, private media, provider payloads, raw production payload dumps, `/web-api` mobile proof, `/api/media` mobile proof, secrets, passwords, certificates, or direct database/storage credentials.

## Resume Order

1. OIDC/Auth, Devices, and Camera/WHEP.
2. Push and Storage/export.
3. Pilot data volume plus Monitoring/audit access.
4. UAT roles/window.
5. Canary/rollback authority.

This order gives us the fastest real proof path: first prove users can sign in and see live media on real devices, then prove push/export, then run load/audit, then UAT, then canary.

## Commands We Will Run After Inputs Arrive

```bash
pnpm run check:mobile-v1:operator-inputs-template
pnpm run check:mobile-v1:operator-proof-request
pnpm run check:mobile-v1:release-readiness-local
pnpm run check:mobile-v1:release-evidence-finalizer
node tools/quality/mobile-v1-release-evidence-finalizer.mjs --manifest artifacts/mobile-v1/release-final/manifest.json
```

## Completion Rule

This operator request is complete only when every row above has a safe `ticket://mobile-v1/`, `evidence://mobile-v1/`, or `artifact:artifacts/mobile-v1/` reference and a filled `artifacts/mobile-v1/operator-inputs/operator-inputs.json` manifest validates against `tools/quality/mobile-v1-operator-inputs-template.mjs`. Mobile v1 still remains not release-ready until the final live manifest passes the release evidence finalizer with same-window endpoint, load, UAT, observability, canary, native device, media, push, storage/export, web regression, and rollback proof.
