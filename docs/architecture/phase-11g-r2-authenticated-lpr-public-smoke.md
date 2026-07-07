# Phase 11G-R2 Authenticated LPR Public Smoke

This no-deploy product-readiness verification does not claim a fresh live
authenticated LPR public smoke. It preserves the smoke harness and records the
current source guardrail state: API Gateway LPR reads remain on analytics
compatibility routes, and direct native LPR traffic is not switched.

Previous live proof must not be treated as current proof for this branch. Rerun
the smoke only after an approved Cloud Build, Terraform, and Helm rollout.

The harness lands on `/api/auth/session` after real OIDC login and uses browser-side same-origin `fetch` for authenticated API reads. This keeps the real session path while preventing Playwright request-context timeout logs from printing Cookie headers.

Read-only routes retained in the smoke harness:

- `/web-api/analytics/lpr-visit-summary`
- `/web-api/lpr/purposes`
- `/web-api/analytics/lnpr-stats`
- `/web-api/analytics/lpr-visit-sessions`
- `/web-api/lpr/vehicle-policies`

Result:

- authenticatedLprPublicSmokeExecuted: false
- routeSmokeStatus: not-run-no-deploy
- lprTrafficSwitched: false
- lprServiceTargetUsed: false
- lprPrivateDbUsed: false
- legalPreconditionObserved: false
- webHtml404Observed: false
- oidcMismatchObserved: false
- secretSafeBrowserFetchHarness: true
- sessionEndpointLandingUsed: true
- writeMethodsUsed: false
- storageStatesCommitted: false
- secretValuesPrinted: false
- productionReady: false

Validation:

- `lpr-public-smoke.spec.ts`: not run in this no-deploy product-readiness source verification
- `node --test tools/architecture/check-phase-11g-r2-authenticated-lpr-public-smoke.test.mjs`
- `node tools/architecture/check-phase-11g-r2-authenticated-lpr-public-smoke.mjs`
