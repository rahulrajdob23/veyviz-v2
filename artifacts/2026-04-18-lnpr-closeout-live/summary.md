# 2026-04-18 LNPR Closeout Live Summary

## Outcome
- Production transfer: passed
- Narrow restart: passed
- Runtime smoke: passed after one post-restart rerun
- `auth-entry.spec.ts`: passed
- `prod-matrix.spec.ts`: passed
- `prod-lpr.spec.ts`: passed

## Final Rollout Scope
- Canonical transfer script: `vm-setup/deploy-code.ps1`
- Final narrow restart request: `TARGET_SERVICES='web'`
- Restarted services: `web`, `web-tls`

## Verified URLs
- `https://app.veyviz.com/api/healthz`
- `https://app.veyviz.com/login`
- `https://app.veyviz.com/api/cameras/registry`
- `https://app.veyviz.com/web-api/alerts?access_token=blocked`
- `https://app.veyviz.com` via Playwright `auth-entry`, `prod-matrix`, and `prod-lpr`

## Final Artifact Roots
- Runtime smoke: `runtime-smoke-final.log`, `runtime-smoke-final-rerun.log`
- Auth entry: `auth-entry-final-webfix/.last-run.json`, `auth-entry-final-webfix.log`
- Product matrix: `prod-matrix-final-4/.last-run.json`, `prod-matrix-final-4.log`
- Live LNPR: `prod-lpr-final-4/.last-run.json`, `prod-lpr-final-4.log`

## Resolved Live Blockers
- `prod-matrix.spec.ts` now uses the production auth bootstrap helper and tolerates root-route redirect aborts while still asserting route health.
- `prod-lpr.spec.ts` now asserts actual admin LNPR access state, uses exact inspector selectors, and ignores handled protected-media `403` console noise.
- `apps/web/app/[locale]/settings/page.tsx` now falls back to the configured row label when the shared alert-type translation bundle is unavailable, which removed the production viewer `/settings` runtime i18n failure.

## Residual Risk
- The shared integration branch still carries unrelated reporting and forensics churn outside LNPR scope.
- Local Docker/browser verification in this Windows shell remains noisy (`spawn EPERM`, Docker Desktop unavailable), but the required live rollout verification passed against production.
