# Media Regression Alert Recording Inline Clip Proof

Generated: 2026-07-05T13:17:24Z

Branch: `codex/product-readiness-integration`

Head at proof time: `4b3be693d29fa31e9aa5090c8fa430ff79cfafa6`

## Scope

This proof records the source-side fix for the alert media regression where human UI surfaces could show `No image` after direct GCS signed-read URLs were removed. The fix keeps private media behind authenticated Veyviz routes while giving alert recording playback an inline proxy route.

## Source Fix

- Alert recording playback now uses `/web-api/media/alerts/:alertId/clip`.
- Explicit alert recording download links still use `/web-api/media/alerts/:alertId/download`.
- Alert snapshot previews still use `/web-api/media/alerts/:alertId/preview`.
- Recording playback continues to use `/web-api/media/recordings/:recordingId/clip`.
- Recording upload handoff now includes `POST /ingest-api/api/media/recordings/upload-url` so external producers do not need to place direct GCS read URLs in recording payloads.
- Browser-facing helpers continue to strip direct signed GCS read URLs.
- API Gateway streams alert recording clips inline through private storage reads and preserves range headers.

## Verified Locally

- `pnpm --filter @veyviz/web test -- media-proxy-url`
- `pnpm --filter @veyviz/api-gateway test -- media.service alerts.service`
- `pnpm --filter @veyviz/api-gateway test -- service-clients.service internal-or-service-client-media-ingest.guard media.service`
- `pnpm --filter @veyviz/web test -- alerts-export media-proxy-url`
- `pnpm --filter @veyviz/alerts test -- alert-idempotency`
- `pnpm --filter @veyviz/api-gateway build`
- `pnpm --filter @veyviz/alerts build`
- `pnpm --filter @veyviz/web build`
- `git diff --check`
- JSON parse for `artifacts/product-readiness/media-regression-alert-recording-inline-clip-proof.json`
- Production/proof leak scan: passed. Signed URL literals remain only in intentional test fixtures that assert redaction and proxy replacement.

## Honest Status

This closes and deploys the browser-side private proxy regression. Live Alerts now use private `/web-api/media/alerts/*` routes and do not expose direct `storage.googleapis.com` signed-read URLs.

The production media proof blocker is not fully closed yet. Alert media rendering still fails because `api-gateway-alerts` lacks `storage.objects.get` on external bucket `veyviz-hub-veyviz-phase2-ai-alerts`. The tenant-owned recordings bucket IAM grant for `api-gateway-alerts` has been applied, but recordings playback proof still needs a fresh authenticated browser rerun.
