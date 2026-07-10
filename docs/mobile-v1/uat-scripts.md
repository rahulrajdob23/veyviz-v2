# Veyviz Mobile v1 UAT Scripts

Status: blocked pending real device, backend, push, media, and canary proof.

Run UAT on at least one Android low/mid device, one recent iPhone, and one older supported iPhone. Use operator-provided credentials from a non-repo secret source.

## Script 1 - Auth And Site Entry

1. Launch app signed out.
2. Complete OIDC PKCE login.
3. Select an allowed tenant/site.
4. Background and foreground the app.
5. Refresh session, then logout and logout-all.

Pass: session persists only through secure native storage, disabled/revoked users are denied, logout clears protected state, and no WebView state contains auth material.

## Script 2 - Situation Dashboard

1. Open dashboard.
2. Confirm critical alerts, live status, LNPR summary, operations cards, and recording summary match the selected tenant.
3. Switch to a user missing optional analytics permissions.

Pass: dashboard is bounded, masked where required, no-store, and optional sections disappear with explicit warnings instead of leaking data.

## Script 3 - Alerts

1. Open alert list and alert detail.
2. Acknowledge an allowed alert with an idempotency key.
3. Retry the same acknowledge request.
4. Attempt cross-tenant or missing-permission alert access.

Pass: allowed action succeeds once, retry is idempotent, denials are audited, and no fake success is shown.

## Script 4 - Live Playback

1. Open live camera groups.
2. Start live playback on an allowed camera.
3. Verify WHEP offer/answer, patch, and cleanup from the native runtime.
4. Attempt expired stream token and wrong-camera token flows.

Pass: playback works on iOS and Android through `/api/mobile/v1`, no RTSP/MediaMTX/internal route leaks, and cleanup succeeds.

## Script 5 - Recordings And Export

1. Open recordings list and detail.
2. Start recording playback.
3. Queue an export with idempotency.
4. Poll export status until completed or honest failure.
5. Download/share a completed export through the native downloader.

Pass: playback/export stay permissioned and audited, media/storage refs never reach JSON or WebView state, watermark jobs fail honestly until watermark support exists, and native file/share proof is captured.

## Script 6 - LNPR Review

1. Open LNPR list and detail.
2. Run plate history from the body-based route.
3. Triage an allowed visit.
4. Attempt a user without full-plate access.

Pass: plate values are masked unless explicitly permitted, no plate values appear in URL paths, denials are audited, and triage does not fake success.

## Script 7 - Push And Deep Links

1. Register a device with push enabled.
2. Deliver alert and notification push canaries.
3. Tap push while logged in.
4. Tap push while logged out.
5. Unregister/revoke the device and retry delivery.

Pass: push fanout reaches only the intended user/device, deep links re-authenticate and re-check permission, revoked devices stop receiving pushes, and no sensitive payload is exposed.

## Script 8 - Offline And Poor Network

1. Open dashboard, alerts, live list, recordings, and profile.
2. Switch to poor network and no network.
3. Retry safe reads.
4. Attempt acknowledge, export, triage, playback, and push resolution offline.

Pass: safe reads are marked stale, mutations fail closed or queue only where explicitly supported, and the app never reports fake success.

## Required Evidence

- Device model, OS version, app build, tenant, user role, and timestamp for each run.
- Screenshots or video for pass/fail moments, with secrets and plates redacted.
- API/audit request IDs for each protected action.
- Links to canary, performance, push, media, and endpoint matrix artifacts.
