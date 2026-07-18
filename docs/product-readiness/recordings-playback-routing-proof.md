# Recordings Playback Routing Proof

Date: 2026-07-09
Branch: `codex/tpc-recordings-routing-fix`
Head: `a4e254de`

## Result

Source and browser proof passed for the recovered recordings/media lane. This lane restores the deployed media behavior onto the TPC closure base:

- alert snapshot clicks open an in-app image dialog;
- alert recording clicks open an in-app video dialog;
- recordings clips are served through Product-authenticated proxy routes;
- recording thumbnails are generated or served through Product-owned thumbnail metadata;
- private media reads use proxy streaming and do not expose direct GCS signed-read URLs to human UI;
- recording thumbnail misses fail closed as not found/RPC 404 rather than hanging or leaking storage details.

This is not final production deployment proof. Deployment remains owned by `codex/tpc-deployment-closeout`.

## Recovered Commits

- `313618ce fix(web): keep alert and recording media in app`
- `6b499c77 fix(web): avoid eager recording clip loads`
- `7185f25f fix(web): prevent recording card clipping`
- `1ea212f2 feat(recordings): generate private recording thumbnails`
- `92ff303b fix(recordings): fail closed for unavailable thumbnails`
- `dc83d53c fix(recordings): serialize thumbnail misses as rpc 404`
- `a1786fd5 fix(web): open dashboard alert media in app dialogs`
- `766e5832 fix(media): restore private stream helpers on tpc base`
- `a4e254de fix(web): keep live alert clip evidence in app`

Digest-only Helm commits were intentionally skipped in this source lane and must be handled by the deployment lane.

## Validation

Passed:

- `node node_modules/jest/bin/jest.js components/dashboard/hub-dashboard.spec.ts --runInBand`
- `node node_modules/jest/bin/jest.js media.service --runInBand`
- `node node_modules/jest/bin/jest.js recordings.service --runInBand`
- `node node_modules/@playwright/test/cli.js test tests/e2e/alerts-media-dialog.spec.ts --project=chromium`
- `git diff --check`

Notes:

- `pnpm` wrapper commands in this worktree were blocked by install/hook behavior, so tests were run directly from package-local binaries after a non-script workspace link install.
- Playwright web-server logs showed local `auth-redis` unavailable and `api-gateway-core` DNS unavailable during mocked local proof, but the browser test passed because the media route behavior was mocked as intended.

## Remaining TPC Work

- Merge this lane into `codex/tpc-final-integration` only after final lane review.
- Build/deploy via Cloud Build and Helm digest pins in `codex/tpc-deployment-closeout`.
- Run live UI/API proof after deployment against `https://app.veyviz.com`.
