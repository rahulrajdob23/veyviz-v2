# Mobile v1 Endpoint Live Evidence Plan

Status: blocked pending external inputs. This plan defines the required evidence shape for the live data-backed endpoint e2e and audit readback gate. It does not contain secrets, tokens, private media, raw plate text, or production data.

## Rule

Do not mark endpoint e2e/audit complete until every endpoint family below has safe evidence references for:

- authenticated success with request id;
- unauthenticated denial;
- missing-permission or wrong-role denial;
- tenant or resource mismatch denial;
- `Cache-Control: no-store` where the route is sensitive;
- audit write/readback request id;
- redaction proof for tokens, stream/media/storage refs, bucket/object keys, and plate text.

## Evidence Storage

Store long logs, screenshots, and redacted audit query exports outside source code under approved evidence storage. In this repo, reference only safe metadata under `artifacts/mobile-v1/endpoint-evidence/`:

```text
area:
environment:
tenant:
role:
device:
timestamp:
requestIds:
auditQueryRef:
artifactRef:
result:
redactions:
```

## Endpoint Families

| Family | Success proof | Denial proof | Audit/redaction proof |
| --- | --- | --- | --- |
| Auth and sessions | PKCE login, refresh, logout, logout-all with mobile request ids | disabled user, expired session, tenant mismatch | auth/session audit rows redact tokens and code/verifier material |
| Profile, sites, preferences, pins, and dashboard | `me`, sites, selected site, preferences, pins, dashboard summary | wrong tenant, missing site/pin permission | preference/pin mutation audit redaction plus no-store headers and audit rows contain request id only, not backend internals |
| Devices and notifications | register/list/unregister device, notifications list/read/resolve | revoked device, cross-principal notification | push token redacted; notification resource recheck recorded |
| Alerts and acknowledge | alert list/detail and idempotent acknowledge | camera-scope denial, wrong tenant alert | acknowledge mutation audit redacts bearer-like strings and notes |
| Cameras, live groups, stream token, and WHEP | cameras, live groups, stream token, WHEP offer/patch/delete | camera denial, expired/mismatched stream token | stream token, RTSP, MediaMTX, and session refs redacted |
| Recordings, playback, export, and download | recordings, playback token, export start/status/download token/download | recording denial, export token mismatch, object outside tenant scope | playback/export token, bucket, object key, signed URL, and local URI redacted |
| LNPR, occupancy, and operations analytics | LNPR visits/detail/history/triage, occupancy summary, analytics overview | missing LNPR/analytics permissions, tenant mismatch | raw/full plate text and analytics backend internals redacted |

## Required Command Evidence

Record safe command output references for:

```powershell
pnpm run check:mobile-v1:security-audit-matrix
pnpm run check:mobile-v1:endpoint-audit-coverage
pnpm run check:mobile-v1:endpoint-live-evidence-plan
```

Live endpoint proof must additionally include the exact environment, feature flags, tenant allowlist, role matrix, device ids, request ids, audit query refs, and redaction notes used for the run.

## No-Go Conditions

- Missing request id for any success or denial.
- Audit row cannot be found for a mutation or sensitive read that must be audited.
- Any evidence contains bearer, refresh, stream, playback, export, push, or provider token material.
- Any evidence contains RTSP, MediaMTX internal location, signed URL, bucket name, object key, local `file://` URI, or raw plate text.
- Any endpoint succeeds across tenant, resource, user, device, or role boundaries.
- Any route uses a web `/web-api` contract as the native mobile proof.
