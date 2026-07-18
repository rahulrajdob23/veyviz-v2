# Veyviz Mobile v1 External Proof Inputs

Historical intake template only. Inputs do not cure the missing immutable-backend implementation.

Status: blocked until operators provide these inputs and evidence references outside the repo.

Do not commit secrets, tokens, certificates, passwords, provider payloads, private media, or raw plate values. Store durable evidence in approved artifacts and reference only safe IDs, timestamps, request IDs, and redacted screenshots/videos here or in the release handoff.

## Required Inputs

| Area | Input needed | Blocks |
| --- | --- | --- |
| OIDC | Mobile redirect URI/app scheme, tenant, client config, test users, disabled user, and non-chat credential source | Real login, refresh, logout, disabled-user denial |
| Devices | Android low/mid/high device access, recent iPhone, older supported iPhone, OS/app build metadata | Device matrix, offline, background/foreground, secure storage proof |
| Push | APNs/FCM runtime configuration, sandbox/test device tokens, alert/notification canary source, revoke/unregister proof path | Push fanout, push tap, revoked-device denial |
| Live media | Real camera IDs, WHEP-capable path, selected native WebRTC adapter/library, expired-token test case | iOS/Android live playback and cleanup |
| Recordings | Test recordings with allowed/denied users, playback clip availability, exportable MP4 source, private export bucket config | Playback, export worker, download/share proof |
| Storage/export | Approved bucket allowlist, lifecycle expectations, range-read proof, native file/share target | Completed export download and cleanup |
| Performance | Realistic pilot-tenant counts for sites, floors, zones, cameras, alerts, recordings, LNPR visits, notifications, and devices | Load report |
| UAT | Named operator roles, test schedule, accepted workflow checklist, redaction rules | UAT signoff |
| Canary | Internal tenant, pilot tenant, enablement window, support owner, rollback owner | Canary and rollback proof |
| Audit | Log/audit query access for request IDs without exposing secret payloads | Endpoint e2e/audit matrix |

## Evidence Reference Format

Use safe references like:

```text
area:
environment:
tenant:
role:
device:
timestamp:
requestIds:
artifactRef:
result:
redactions:
```

## Current Missing Proof

- Real OIDC/device smoke.
- Real iOS/Android WebRTC playback.
- Real native recording playback and export file/share.
- Push fanout and deep-link permission recheck.
- Data-backed endpoint e2e/security/audit matrix.
- Real tenant performance/load run.
- UAT signoff.
- Canary and rollback execution evidence.
## Machine-Readable Operator Intake

Generate the safe operator-input scaffold with:

```bash
node tools/quality/mobile-v1-operator-inputs-template.mjs --output artifacts/mobile-v1/operator-inputs/operator-inputs.template.json
```

The filled operator manifest must live at `artifacts/mobile-v1/operator-inputs/operator-inputs.json` and must validate with:

```bash
node tools/quality/mobile-v1-operator-inputs-template.mjs --validate artifacts/mobile-v1/operator-inputs/operator-inputs.json
```

The template accepts only `ticket://mobile-v1/`, `evidence://mobile-v1/`, and `artifact:artifacts/mobile-v1/` references. It must not contain bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX, signed URLs, bucket/object keys, raw plate text, provider payloads, passwords, secrets, certificates, or direct database/storage credentials.
