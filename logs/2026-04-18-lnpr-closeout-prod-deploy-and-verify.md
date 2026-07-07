# 2026-04-18 LNPR Closeout Production Deploy And Verify

## Scope
- Branch: `codex/enterprise-reporting-upgrade`
- Target VM: `veyviz-hub-vm-b` in `asia-south1-b`
- Production URL: `https://app.veyviz.com`
- Goal: close the LNPR/LPR gap set with live deployment evidence for runtime smoke, auth entry, protected-route matrix, and dedicated live LNPR verification

## Final Status
- Completed
- Required live verification set passed on the latest rollout:
  - `node tools/quality/runtime-slo-security-check.mjs`
  - `tests/e2e/auth-entry.spec.ts`
  - `tests/e2e/prod-matrix.spec.ts`
  - `tests/e2e/prod-lpr.spec.ts`

## Commands Run
- Initial LNPR closeout rollout
  - `powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b`
  - `cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='web api-gateway-core analytics-service' ./vm-setup/start-stack.sh"` (attempt 1, transient failure)
  - `cmd /c tmp\ssh-vm.cmd "df -h / /var/lib/docker"`
  - `cmd /c tmp\ssh-vm.cmd "docker ps --format "{{.Names}}|{{.Status}}""`
  - `cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='web api-gateway-core analytics-service' ./vm-setup/start-stack.sh"` (attempt 2, passed)
  - `node tools/quality/runtime-slo-security-check.mjs`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\auth-entry`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-matrix`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-lpr.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-lpr`
- Credentialed live reruns before the final web-only fix
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-matrix-rerun`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-lpr.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-lpr-rerun`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-matrix-final`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-lpr.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-lpr-final`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-matrix-final-2`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-lpr.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-lpr-final-2`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-matrix-final-3`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-lpr.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-lpr-final-3`
- Final web-only rollout for the production settings fallback fix
  - `powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b`
  - `cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='web' ./vm-setup/start-stack.sh"`
  - `node tools/quality/runtime-slo-security-check.mjs` (first post-restart run hit a transient `gateway-health` abort)
  - `node tools/quality/runtime-slo-security-check.mjs` (rerun passed)
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\auth-entry-final-webfix`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-matrix-final-4`
  - `pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-lpr.spec.ts --project=chromium --reporter=line --output ..\..\artifacts\2026-04-18-lnpr-closeout-live\prod-lpr-final-4`

## Environment Notes
- Live Playwright runs used the canonical production environment variables from `AGENTS.md`:
  - `E2E_WEB_NO_SERVER=1`
  - `E2E_WEB_BASE_URL=https://app.veyviz.com`
  - `E2E_IGNORE_HTTPS_ERRORS=1`
  - `E2E_DEFAULT_TENANT=demo`
  - `RUNTIME_BASE_URL=https://app.veyviz.com`
  - `RUNTIME_GATEWAY_HEALTH_URL=https://app.veyviz.com/api/healthz`
  - `RUNTIME_LOGIN_URL=https://app.veyviz.com/login`
- Admin and viewer credentials were supplied through the operator environment and are intentionally omitted from this log.

## Restarted Services
- Initial integration rollout
  - Requested target set: `web`, `api-gateway-core`, `analytics-service`
  - Sidecars also restarted by the script: `web-tls`, `api-gateway-core-tls`
- Final hotfix rollout
  - Requested target set: `web`
  - Sidecar also restarted by the script: `web-tls`

## URLs Verified
- `https://app.veyviz.com/api/healthz`
- `https://app.veyviz.com/login`
- `https://app.veyviz.com/api/cameras/registry`
- `https://app.veyviz.com/web-api/alerts?access_token=blocked`
- `https://app.veyviz.com` through Playwright `auth-entry`, `prod-matrix`, and `prod-lpr`

## Verification Results
- Runtime smoke
  - First post-web-only-restart run: failed on `gateway-health` with an abort after startup
  - Rerun: passed
  - Final successful results:
    - `gateway-health` -> `200`
    - `login-page` -> `200`
    - `bff-browser-block` -> `404`
    - `query-token-rejection` -> `400`
- `auth-entry.spec.ts`
  - Final result: `4 passed`
- `prod-matrix.spec.ts`
  - Initial live run: blocked by missing credentials
  - Credentialed reruns surfaced and resolved:
    - brittle direct UI sign-in timeouts
    - brittle root-route navigation abort handling
    - settings-viewer fallback runtime failure caused by missing `dashboard.alertTypes.lpr_monitored_vehicle`
  - Final result: `3 passed`
- `prod-lpr.spec.ts`
  - Initial live run: blocked by missing credentials
  - Credentialed reruns surfaced and resolved:
    - incorrect permission inference despite actual admin LNPR access
    - strict-text selector collision in the visit inspector
    - handled protected-media `403` console noise
  - Final result: `1 passed`

## Code Changes That Unblocked Live Verification
- `apps/web/tests/e2e/prod-matrix.spec.ts`
  - switched to the production auth bootstrap helper
  - tolerated root redirect `ERR_ABORTED` while still asserting route health
  - waited for `/web-api/features` to settle before route traversal
- `apps/web/tests/e2e/prod-lpr.spec.ts`
  - asserted actual admin LNPR access instead of inferring denial from permissions alone
  - tightened inspector selectors
  - ignored handled `403` console messages from protected media endpoints
- `apps/web/app/[locale]/settings/page.tsx`
  - made alert-type label localization fall back to the row label when a shared message key is unavailable, preventing the viewer `/settings` runtime failure on production

## Artifacts
- Final summary: `artifacts/2026-04-18-lnpr-closeout-live/summary.md`
- Runtime smoke logs:
  - `artifacts/2026-04-18-lnpr-closeout-live/runtime-smoke-final.log`
  - `artifacts/2026-04-18-lnpr-closeout-live/runtime-smoke-final-rerun.log`
- Final Playwright pass markers and logs:
  - `artifacts/2026-04-18-lnpr-closeout-live/auth-entry-final-webfix/.last-run.json`
  - `artifacts/2026-04-18-lnpr-closeout-live/auth-entry-final-webfix.log`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-matrix-final-4/.last-run.json`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-matrix-final-4.log`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-lpr-final-4/.last-run.json`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-lpr-final-4.log`
- Earlier failure traces kept for audit history:
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-matrix-rerun/`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-matrix-final/`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-matrix-final-2/`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-matrix-final-3/`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-lpr-rerun/`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-lpr-final/`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-lpr-final-2/`
  - `artifacts/2026-04-18-lnpr-closeout-live/prod-lpr-final-3/`

## Residual Risk
- The shared integration branch still contains unrelated reporting and forensics changes outside LNPR scope.
- This Windows shell still cannot run the canonical local Docker verification or local browser Playwright cleanly because of the pre-existing Docker Desktop and `spawn EPERM` issues, but the required production rollout evidence is complete.
