# Private Recordings Media Proxy Production Proof

Date: 2026-07-05

Branch: `codex/fix-private-media-proxy-no-direct-gcs-read-url`

## Result

Human recording playback now stays on the authenticated Veyviz media proxy:

- Browser playback path: `/web-api/media/recordings/:recordingId/clip`
- Legacy browser signed-read path: `/web-api/recordings/:recordingId/signed-url`
- Legacy path result: `410 Gone` with `RECORDING_SIGNED_READ_URL_DISABLED`

No deployment, Terraform, Helm, kubectl, Cloud Build, bucket ACL change, Secret Manager mutation, or direct runtime patch was performed.

## Source Proof

- `apps/web/app/[locale]/recordings/page.tsx` uses `/web-api/media/recordings/:recordingId/clip` for video playback.
- `apps/web/app/web-api/[...path]/route.ts` blocks `GET /web-api/recordings/:id/signed-url` before upstream forwarding.
- `services/api-gateway/src/api/recordings/recordings.controller.ts` disables the legacy HTTP controller path with `GoneException`.
- `services/api-gateway/src/api/media/media.service.ts` streams recording clips service-side after tenant and camera-scope checks.
- `services/recordings/src/services/recordings.service.ts` still keeps internal signed URL support for non-browser service workflows, including forensics handoff, without exposing it through the human recordings route.

## Security Proof

- The browser does not receive a direct GCS signed read URL for recordings playback.
- The Web BFF does not forward legacy recording signed-read URL requests upstream.
- API Gateway does not call `recordingsService.getSignedUrl` from the human recordings controller.
- The safe playback route uses authenticated proxy streaming with `Range` support and private/no-store media response headers.

## Validation

Passed:

- `pnpm --filter @veyviz/web exec jest --runTestsByPath "app/web-api/[...path]/route.spec.ts" --runInBand`
- `pnpm --filter @veyviz/api-gateway test -- src/api/recordings/recordings.controller.spec.ts --runInBand`
- `node --test tools/security/private-media-proxy-source-check.test.mjs`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/recordings-delete-confirmation.spec.ts --project=chromium`
- `pnpm --filter @veyviz/api-gateway test -- src/api/recordings/recordings.controller.spec.ts src/api/media/media.service.spec.ts`
- `git diff --check`
- JSON parse for `artifacts/product-readiness/private-recordings-media-proxy-production-proof.json`

Known validation notes:

- API Gateway Jest emitted existing `ts-jest` allowJs warnings from compiled `libs/shared/dist/*.js`.
- Playwright web server emitted existing local auth Redis unavailable warnings while the test still passed.
- Live production deployment/browser proof was not run because this task did not request deployment.
