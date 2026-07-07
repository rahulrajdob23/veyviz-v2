# Phase 11G-R Authenticated LPR Public Smoke

Project: `veyviz-qa`
Namespace: `veyviz-qa`
Public target: `https://app.veyviz.com`
Scope: authenticated tenant A read-only LPR smoke

## Result

- authenticatedLprPublicSmokeExecuted: true
- lprTrafficSwitched: false
- lprServiceTargetUsed: false
- lprPrivateDbUsed: false
- legacyAnalyticsCompatibilityPreserved: true
- writeMethodsUsed: false
- tenantAuthPreserved: true
- routeSmokeStatus: fail
- secretValuesPrinted: false
- storageStatesCommitted: false
- productionReady: false

## Live Metadata Correction

The first authenticated smoke reached the web BFF but returned JSON `404` for all LPR routes. The cause was API Gateway route-group metadata:

- before: `API_GATEWAY_ROUTE_GROUPS=core,alerts,reports`
- after: `API_GATEWAY_ROUTE_GROUPS=core,alerts,reports,analytics`

After the API Gateway rollout, AnalyticsController and LprController were mounted. The same routes then returned typed `401` JSON instead of `404`.

Rollback:

```powershell
kubectl -n veyviz-qa set env deployment/api-gateway API_GATEWAY_ROUTE_GROUPS=core,alerts,reports
kubectl -n veyviz-qa rollout status deployment/api-gateway --timeout=300s
```

## Authenticated Route Smoke

Tenant A read-only auth used the existing Kubernetes secret keys by name only. Secret values, cookies, bearer tokens, and storage states were not printed or committed.

GET-only routes exercised:

| Route                                   | Status |
| --------------------------------------- | ------ |
| `/web-api/analytics/lpr-visit-summary`  | 401    |
| `/web-api/lpr/purposes`                 | 401    |
| `/web-api/analytics/lnpr-stats`         | 401    |
| `/web-api/analytics/lpr-visit-sessions` | 401    |
| `/web-api/lpr/vehicle-policies`         | 401    |

routesPassed: []

routesFailed: all five required routes.

## Failure Class

This is no longer an LPR route-mounting 404. It is the same API Gateway auth runtime blocker seen in 9G-R.

API Gateway still validates bearer tokens against the smoke JWKS/API audience configuration, while the public web session uses live Keycloak tokens from `https://app.veyviz.com/keycloak`.

No API Gateway direct LPR traffic switch, auth bypass, tenant shortcut, LPR write, recognitions ingest, policy upsert/delete, analytics compatibility deletion, storage-state commit, token printing, or secret printing occurred.

## Validation

- `pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/lpr-public-smoke.spec.ts --project=chromium`
- `node --test tools/architecture/check-phase-11g-r-authenticated-lpr-public-smoke.test.mjs`
- `node tools/architecture/check-phase-11g-r-authenticated-lpr-public-smoke.mjs`
- `pnpm --filter @veyviz/api-gateway run build`
- `pnpm --filter @veyviz/lpr run build`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Blocker

Align API Gateway OIDC issuer/JWKS/client audience with public Keycloak before authenticated public LPR reads can pass.
