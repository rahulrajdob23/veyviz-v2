# TPC Media And Recordings Final Proof

Branch: `codex/tpc-media-recordings-final`

Status: `SOURCE_VERIFIED_WITH_LOCAL_E2E_BLOCKED`

## What Changed

- Alert evidence selection now treats Veyviz-owned `snapshotBucket` + `snapshotObjectKey` as enough proof to render `/web-api/media/alerts/{alertId}/preview`.
- Alert recording evidence selection now treats `alertRecordingBucket` + `alertRecordingObjectKey` as enough proof to render `/web-api/media/alerts/{alertId}/clip`.
- The Alerts page, Dashboard alert sheet, live alert stream store, and shared `AlertListItem` type now carry alert media object metadata instead of depending only on old URL fields.
- Existing private media routing remains intact:
  - `/web-api/media/alerts/...` routes to the alerts upstream.
  - `/web-api/media/recordings/...` routes to the core upstream.
  - `/web-api/recordings/{id}/signed-url` remains blocked with `410 RECORDING_SIGNED_READ_URL_DISABLED`.
  - recording thumbnails are served through `/web-api/media/recordings/{id}/thumbnail`.

## Why This Fix Matters

The user-visible failure was that an alert with snapshot media could behave like video-only media. The root cause in source was that UI media selection only promoted legacy `snapshotUrl` values into the private preview route. If a current-path alert had bucket/object metadata but no `snapshotUrl`, the UI could fall through to the alert recording clip.

The fix makes the Product contract explicit: browser media is selected from Veyviz-owned metadata and rendered through authenticated Veyviz proxy routes. Direct GCS signed-read URLs are not needed for the human UI.

## Focused Validation

- PASS: `pnpm --filter @veyviz/web exec jest lib/media-proxy-url.spec.ts components/dashboard/hub-dashboard.spec.ts --runInBand`
  - `10/10`
- PASS: `pnpm --filter @veyviz/web exec jest --runTestsByPath "app/web-api/[...path]/route.spec.ts" --runInBand`
  - `10/10`
- PASS: `pnpm --filter @veyviz/api-gateway exec jest src/api/media/media.service.spec.ts --runInBand`
  - `29/29`
- PASS: `pnpm --filter @veyviz/recordings exec jest src/services/recordings.service.spec.ts src/domains/recordings/recordings.service.spec.ts --runInBand`
  - `17/17`
- PASS: focused ESLint on changed web files
  - exited `0`; retained existing Next pages-directory warning.
- PASS: `pnpm --filter @veyviz/shared build`
- PASS: `git diff --check`

## Browser Proof Status

Targeted Playwright proof did not reach assertions in this local worktree:

- BLOCKED: `alerts-media-dialog.spec.ts`
  - local Playwright webServer timed out after `240000ms`;
  - repeated `auth-redis connection unavailable` warnings.
- BLOCKED: `recordings-delete-confirmation.spec.ts`
  - concurrent Playwright server startup collided in `.next`;
  - failed before assertions with an `ENOENT` rename for `500.html`.

This is recorded as a local test-harness/environment blocker, not as a product assertion failure. The browser proof must be rerun sequentially against a stable local server or after deployment against the deployed app.

## Leak Scan

Scoped scan of changed files found no committed secret values.

Reviewed findings were expected:

- fake signed URL query strings in `apps/web/lib/media-proxy-url.spec.ts`;
- sanitizer regex tokens in `apps/web/lib/media-proxy-url.ts`;
- an existing comment in `apps/web/store/alertsStream.ts` saying bearer tokens are not sent in WebSocket handshakes.

## Deployment Impact

No deployment performed in this lane. Deployment remains reserved for the final Cloud Build/Terraform/Helm deployment branch.

## Rollback

Revert this lane commit to restore the previous URL-only alert media selection behavior.
