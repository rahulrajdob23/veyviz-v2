# Veyviz Mobile v1 UAT Scripts

Status: `NO_GO`. No script below has accepted live UAT proof.

State labels:

- `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING`: execute only in an approved live UAT window with required inputs.
- `LOCAL_CLIENT_CONTRACT / DEVICE_PROOF_PENDING`: native behavior exists, but backend route proof may be separate.
- `UNSUPPORTED_FUTURE / DO_NOT_RUN`: implementation is absent; operator inputs cannot unblock execution.

Use operator-provided credentials from a non-repo secret source and capture the required Android/iOS device matrix.

## Script 1 - Auth And Site Entry

State: `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING`.

1. Launch signed out and complete OIDC PKCE login.
2. Select an allowed tenant/site and verify `me`/sites are tenant-bound.
3. Background/foreground the app and refresh the session.
4. Exercise current-session, other-session, and all-session logout modes through the implemented logout route.
5. Verify disabled, revoked, and cross-tenant denials.

Pass: secure native storage is used, protected state clears on logout/refresh failure, denials fail closed, and no auth material enters evidence or WebView state.

## Script 2 - Situation Dashboard

State: `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING`.

1. Open dashboard, sites, and camera groups for the selected tenant.
2. Confirm alerts, camera status, recent recordings, and available LPR summary match scoped source data.
3. Switch to a user missing an applicable permission.

Pass: data is bounded and tenant/camera-scoped, unavailable optional data produces honest warnings, and no unsupported notification or dedicated occupancy/operations route is claimed.

## Script 3 - Alerts

State: `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING`.

1. Open alert list and detail.
2. Open the authenticated alert preview/clip/download media needed by the workflow.
3. Acknowledge an allowed alert with an idempotency key.
4. Retry the same acknowledge.
5. Attempt missing-permission, wrong-camera/resource, and cross-tenant access.

Pass: the owner action occurs once, retry is idempotent, denials are audited, and the app shows no fake success.

## Script 4 - Live Playback

State: `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING`.

1. Open allowed camera groups and create an SD live session.
2. Complete native WHEP `POST`, `PATCH`, and `DELETE` behavior.
3. Attempt expired/mismatched session and wrong-camera/tenant flows.
4. Confirm cleanup on stop, background, and failure.

Pass: live playback works on required devices through the implemented Mobile BFF path, cleanup succeeds, and RTSP, MediaMTX, private locations, and stream material remain absent from evidence.

## Script 5 - Recordings And Export

State: `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` for recording list, authenticated clip/thumbnail streaming, export lifecycle, and export content.

1. Open the recording list and exercise authenticated clip/thumbnail streaming through `/api/mobile/v1/recordings/:recordingId/clip` and `/thumbnail`.
2. Start an export with idempotency and poll the implemented export status route to completion or honest failure.
3. Issue authenticated `HEAD` to the export content route.
4. Download with authenticated `GET`, including one valid range case and one invalid-range denial.
5. Open the native share sheet, then verify lifecycle cleanup.

Pass: export authorization and audit scope remain intact, content is byte-streamed through Gateway without a download/export token, storage details do not enter JSON or UI state, and native file/share/failure proof is captured.

## Script 6 - LPR Review

State: `IMPLEMENTED_LOCAL_CONTRACT / LIVE_PROOF_PENDING` for visit list/detail.

1. Open the implemented LPR visit list and detail routes.
2. Verify masked output for a restricted user.
3. Attempt missing-permission, wrong-camera/resource, and cross-tenant access.

Pass: values remain masked unless explicitly authorized, no raw plate enters URLs/logs/evidence, and no dedicated mobile history/triage route is claimed.

## Script 7 - Push And Deep Links

State: `UNSUPPORTED_FUTURE / DO_NOT_RUN`.

Do not register devices, request provider canaries, test fanout, or report push/tap/revoke evidence. Mobile device routes, backend fanout, and FCM/APNs provider integration are not implemented. This script becomes executable only after those paths and their local security contracts exist.

## Script 8 - Offline And Poor Network

State: `LOCAL_CLIENT_CONTRACT / DEVICE_PROOF_PENDING`.

1. Open profile plus implemented dashboard, alerts, camera, recording, and LPR reads.
2. Switch to poor network and no network.
3. Retry safe reads and exercise recovery.
4. Attempt acknowledge, export status/content, and WHEP behavior offline.

Pass: safe cached reads are clearly stale, retries are bounded, protected mutations/media fail closed, and the app never reports fake success. Push resolution is excluded until implemented.

## Required Evidence

- Device model, OS version, app build, environment, revision, tenant alias, role, and timestamp.
- Redacted screenshots/video plus request and audit references for protected actions.
- Links to endpoint, load, observability, media/export, canary, web-regression, and rollback artifacts.
- An explicit record that unsupported Script 7 was not run or claimed as proof.
