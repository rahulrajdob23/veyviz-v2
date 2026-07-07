# Private Media Proxy Production Proof

Date: 2026-07-05

Branch: `codex/fix-private-media-proxy-no-direct-gcs-read-url`

## Result

Human UI media reads now use authenticated Veyviz app proxy routes instead of direct GCS signed read URLs:

- `/web-api/media/alerts/:alertId/preview`
- `/web-api/media/alerts/:alertId/download`
- `/web-api/media/recordings/:recordingId/clip`

No deployment, Terraform, Helm, kubectl, Cloud Build, bucket ACL change, or direct runtime patch was performed.

## Backend Proof

- API Gateway implements media proxy streaming routes in `services/api-gateway/src/api/media/media.controller.ts`.
- Media proxy authorization and tenant/camera checks are in `services/api-gateway/src/api/media/media.service.ts`.
- GCS reads stay service-side through `StorageService.createReadStream`, with Range support and safe response headers.
- Alerts and recordings services expose metadata-only internal commands:
  - `alerts.media_metadata`
  - `recordings.media_metadata`
- Metadata commands return bucket/object key only after tenant-scope and camera-scope validation; they do not issue signed read URLs.

## Frontend Proof

- Alerts UI derives preview/download links through app proxy helpers.
- Recordings UI no longer calls `/web-api/recordings/:id/signed-url`; playback uses `/web-api/media/recordings/:id/clip`.
- The legacy recordings signed-read browser path is blocked at the Web BFF and disabled in the API Gateway HTTP controller with `410 Gone`.
- Web BFF routes `/web-api/media/*` to the API Gateway alerts/media bundle and forwards video Range headers.
- Web BFF preserves media response headers including `Content-Range`, `Accept-Ranges`, `Content-Disposition`, `Referrer-Policy`, and `X-Content-Type-Options`.
- Alert websocket state and alert exports strip or replace direct signed GCS read URLs.

## Security Proof

- Wrong-tenant object keys are rejected before streaming.
- Camera scope mismatch is returned as not found to avoid enumeration.
- Signed upload URLs remain allowed only on the existing alert media upload path for vendor/service upload.
- Audit redaction now redacts signed URL keys and embedded GCS signed query parameters.
- Internal service signed URL methods remain available only for service-owned workflows such as forensics handoff; they are not returned through the human recordings HTTP endpoint.

## Validation

Passed:

- `pnpm --filter @veyviz/api-gateway test -- src/api/alerts/alerts.service.spec.ts src/api/media/media.service.spec.ts src/common/audit-redaction.spec.ts`
- `pnpm --filter @veyviz/web exec jest --runTestsByPath "app/web-api/[...path]/route.spec.ts"`
- `pnpm --filter @veyviz/web exec jest --runTestsByPath "lib/media-proxy-url.spec.ts" "lib/alerts-export.spec.ts"`
- `node --test tools/security/private-media-proxy-source-check.test.mjs`
- `pnpm --filter @veyviz/alerts test -- src/domains/alerts/alerts.service.spec.ts src/alert-idempotency.spec.ts`
- `pnpm --filter @veyviz/recordings test -- src/services/recordings.service.spec.ts`
- `pnpm --filter @veyviz/api-gateway build`
- `pnpm --filter @veyviz/alerts build`
- `pnpm --filter @veyviz/web exec playwright test tests/e2e/recordings-delete-confirmation.spec.ts --project=chromium`

Known validation limitations:

- `pnpm --filter @veyviz/recordings build` is blocked by an existing package resolution issue: `@veyviz/data-authority` cannot be resolved.
- `pnpm --filter @veyviz/web exec tsc --noEmit --pretty false` is blocked by existing unrelated spec/type drift in the web package.
- Live production deployment/browser proof was not run because this task did not request deployment.
