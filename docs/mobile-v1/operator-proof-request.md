# Veyviz Mobile v1 Operator Proof Request

Status: `NO_GO`; operator inputs are parked and no live proof is claimed.

This request covers external inputs for implemented local-contract workflows only. It asks for safe references, not secrets, credentials in chat, private media, raw plates, provider payloads, storage identifiers, or raw production data.

## Inputs For Implemented Workflows

| Area | Implementation state | Exact operator ask | Unblocks |
| --- | --- | --- | --- |
| OIDC/Auth | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | Approved mobile redirect/app scheme, tenant/client reference, allowed/disabled/revoked/missing-permission/cross-tenant users, and non-chat credential source | PKCE login, refresh, logout modes, and denial proof |
| Physical devices | `PARTIAL_ANDROID_DEBUG / LIVE_PROOF_PENDING` | Galaxy F22 plus required Android/iOS models, OS versions, app build, foreground/background window, and secure-storage inspection method | Authenticated device, offline, media, export, accessibility, and performance proof |
| Camera/WHEP | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | Allowed and denied camera aliases, WHEP-capable SD path, approved native adapter/build, expiry/mismatch cases, and cleanup expectation | Live playback, resource denial, and cleanup proof |
| Recordings/export | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | Allowed/denied recording aliases, private clip/thumbnail playback canary, exportable MP4, watermark policy decision, owner storage canary reference, and lifecycle expectation | Authenticated playback media, export lifecycle/content stream, failure, and audit proof |
| Export file/share | `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` | Native file target, native share target, cleanup expectation, and approved `HEAD`/full `GET`/single-range/invalid-range test window | Authenticated byte streaming, range behavior, file/share, and cleanup proof |
| Pilot data volume | `LIVE_PROOF_PENDING` | Safe counts for sites, cameras/status, alerts, recordings, export jobs, and LPR visits | Bounded endpoint/load proof for implemented routes |
| UAT roles/window | `LIVE_PROOF_PENDING` | Viewer/operator/admin/restricted roles, approved window, workflow owner, redaction rules, and evidence destination | Partial UAT for implemented scripts |
| Monitoring/audit | `LIVE_PROOF_PENDING` | Log-query access, audit-readback method, dashboard refs, request-ID correlation, web-smoke refs, and safe artifact destination | Endpoint, observability, load, and web non-regression evidence |
| Canary/rollback authority | `LIVE_PROOF_PENDING` | Internal/pilot tenant aliases, flag/allowlist owner, enablement window, support owner, rollback owner, approval path, and escalation contact | Default-off canary and rollback rehearsal |

Suggested safe references:

```text
ticket://mobile-v1/<area>
evidence://mobile-v1/<area>
artifact:artifacts/mobile-v1/<area>/summary.json
```

Evidence notes may include safe environment/revision/tenant aliases, role, device model, OS, app build, timestamps, request IDs, audit IDs, redacted screenshot/video references, and pass/fail state.

## Engineering Blockers, Not Operator Proof Requests

| Area | Current state | Required before operator proof can be requested |
| --- | --- | --- |
| Notification inbox/read/resolve routes | `UNIMPLEMENTED` | Implement approved Mobile BFF routes, ownership, auth/scope, audit, client wiring, and focused contracts |
| Device list/register/unregister routes | `UNIMPLEMENTED` | Implement the backend contract and tenant/principal/device lifecycle checks |
| Push fanout | `UNIMPLEMENTED` | Implement durable fanout, intended-recipient checks, revoke/unregister behavior, retries, and observability |
| FCM/APNs providers | `UNIMPLEMENTED` | Define provider ownership and secret handling, implement redaction and safe failure behavior, then pass local contracts |

Do not send an operator a provider-config, sandbox-token, push-canary, fanout, tap, or revoke request yet. Operator configuration cannot prove code paths that do not exist.

Server preferences/pins, dedicated occupancy/operations routes, and an export download-token route are also absent. Current recording media and export content use authenticated streaming; no export/download token should be requested.

## Safe Handling

Never include bearer/refresh/stream/provider credential material, RTSP, MediaMTX internals, signed URLs, bucket/object identifiers, local file paths, raw plates, private media, raw provider/production payloads, passwords, certificates, or direct database/storage credentials.

Storage-side proof may be retained privately by the owner, but the repo artifact should reference only the safe canary/result and must not expose storage location or credentials.

## Resume Order

1. OIDC/Auth, physical devices, and Camera/WHEP.
2. Recordings/export authenticated stream plus native file/share.
3. Pilot data volume and Monitoring/audit access.
4. Partial UAT for implemented scripts.
5. Canary/rollback authority after prior live gates pass.
6. Separately implement push routes, fanout, and providers before requesting push proof.

## Completion Rule

This request packet is satisfied only when every applicable implemented-workflow row has a safe reference and the supplied evidence is independently reviewed. There is no claim here that an automated finalizer or live run passed.

Mobile v1 remains `NO_GO` until same-window endpoint, load, UAT, observability, canary, native device, media/export, web-regression, and rollback evidence is accepted, and push is either implemented and proved or formally removed from the mobile v1 release scope.
