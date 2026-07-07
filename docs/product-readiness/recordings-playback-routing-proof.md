# Recordings Playback Routing Proof

Timestamp: 2026-07-07T10:05:22.8955943Z
Branch: codex/product-readiness-integration

## Result

PASS for source-level routing and focused Jest proof.

## What was fixed

- /web-api/media/recordings/... now routes to the core API upstream.
- /web-api/media/alerts/... remains routed to the alerts API upstream.
- Legacy browser signed-read URL requests remain blocked by the existing 410 Gone guard.

## Why this matters

The private media proxy work removed direct browser access to GCS signed-read URLs. Recordings playback still needs an authenticated app-owned proxy path. The catch-all BFF was routing every /web-api/media/... request to alerts, which could break recording playback even though the secure route existed.

## Evidence

Focused command:

`powershell
pnpm --filter @veyviz/web test -- route.spec.ts --runInBand
`

Result:

- 20 test suites passed.
- 57 tests passed.
- pp/web-api/[...path]/route.spec.ts confirms recording media goes to core.
- pp/web-api/[...path]/route.spec.ts confirms alert media still goes to alerts.
- pp/web-api/live/client/rtsp-access/route.spec.ts confirms sd_h264 browser-safe variant is allowed.

## Files Changed

- pps/web/app/web-api/[...path]/route.ts
- pps/web/app/web-api/[...path]/route.spec.ts
- pps/web/app/web-api/live/client/rtsp-access/route.ts
- pps/web/app/web-api/live/client/rtsp-access/route.spec.ts

## Not Claimed

This proof does not claim live production media playback passed until the changed web image is deployed and browser playback is retested against live tenant data.
