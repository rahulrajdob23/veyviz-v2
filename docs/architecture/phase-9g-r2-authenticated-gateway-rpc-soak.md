# Phase 9G-R2 Authenticated Gateway RPC Soak

Project: `veyviz-qa`
Namespace: `veyviz-qa`
Public product path: `https://app.veyviz.com/web-api/alert-types`

Legal acceptance was satisfied through the real product/API path for tenant A and tenant B using the read-only principals created for the pre-onboarding environment. No auth bypass, tenant shortcut, secret printing, token printing, or storage-state commit was used.

The harness lands on `/api/auth/session` after real OIDC login and uses browser-side same-origin `fetch` for authenticated API reads. This preserves real session cookies while preventing Playwright request-context timeout logs from printing Cookie headers.

The gateway alert-types read path was then rerun for 60 authenticated read-only rounds through the web BFF. The BFF forwards the server-side access token to API Gateway at `/api/alert-types`.

Result:

- authenticatedGatewayRpcSoakExecuted: true
- authenticatedReadOnlyRouteStatus: pass
- rounds: 60
- requestCount: 60
- statusCodes: 200
- bodyKinds: json
- http5xxCount: 0
- timeoutCount: 0
- legalPreconditionCount: 0
- p95LatencyMs: 381
- tenantALegalAcceptanceSatisfied: true
- tenantBLegalAcceptanceSatisfied: true
- secretSafeBrowserFetchHarness: true
- sessionEndpointLandingUsed: true
- writeMethodsUsed: false
- storageStatesCommitted: false
- secretValuesPrinted: false
- productionReady: false

The direct browser-cookie request to `/api/alert-types` remains a typed API `401` unless a bearer access token is supplied. That is expected; product browser reads use `/web-api/*`, which authenticates the session and forwards the bearer token server-side.

Validation:

- `pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts --project=chromium`
- `node --test tools/architecture/check-phase-9g-r2-authenticated-gateway-rpc-soak.test.mjs`
- `node tools/architecture/check-phase-9g-r2-authenticated-gateway-rpc-soak.mjs`
