# Phase 9G Authenticated Gateway RPC Soak

Project: `veyviz-qa`
Namespace: `veyviz-qa`
Public target: `https://app.veyviz.com/api/alert-types`
Scope: authenticated tenant A read-only, no live mutation

## Required Fields

- phase: 9G
- authenticatedGatewayRpcSoakExecuted: true
- gatewayPath: alert-types
- authenticatedReadOnlyRouteStatus: fail
- rounds: 60
- requestCount: 60
- http5xxCount: 0
- timeoutCount: 0
- p95LatencyMs: 100
- gatewayHealthLive: pass
- gatewayHealthReady: pass
- gatewayHealthDeep: warn
- timeoutPolicyObserved: true
- typedErrorEnvelopeObserved: true
- circuitBreakerPolicyObserved: true
- tenantSemanticsChanged: false
- writeMethodsUsed: false
- storageStatesCommitted: false
- secretValuesPrinted: false
- productionReady: false

## Authenticated Public Soak

Tenant A read-only auth was generated through the real browser/OIDC flow using the existing Kubernetes secret keys `TENANT_A_READ_ONLY_USERNAME` and `TENANT_A_READ_ONLY_PASSWORD`. Secret values, cookies, and tokens were not printed. No storage-state file was committed or retained.

The exact required route was exercised for 60 read-only rounds:

- `GET https://app.veyviz.com/api/alert-types`
- 60 requests
- statuses: `404`
- body kind: HTML
- http5xxCount: `0`
- timeoutCount: `0`
- p95LatencyMs: `100`

authenticatedReadOnlyRouteStatus: fail

The session was valid, but the public route did not reach API Gateway. The live `app-veyviz-com` Ingress currently routes:

- `/keycloak` to `keycloak`
- `/auth` to `keycloak`
- `/` to `web`

There is no public `/api/alert-types` route to `api-gateway`, so the authenticated exact URL returned the web app 404 page for every round.

## Gateway Health

A temporary local port-forward to the ClusterIP `api-gateway` service was used only for safe read-only health checks, then stopped:

- `/health/live` -> `200`, body status `pass`
- `/health/ready` -> `200`, body status `pass`
- `/health/deep` -> `200`, body status `warn`

gatewayHealthDeep remains `warn` in this QA runtime.

## Error And Policy Evidence

typedErrorEnvelopeObserved: true

An internal safe `GET /api/alert-types` without a bearer token returned a typed JSON `401` with `problem.title.unauthorized`.

timeoutPolicyObserved: true

`services/api-gateway/src/services/alert-types.service.ts` includes:

- `timeoutPolicy: this.timeoutPolicy()`
- `private timeoutPolicy(): RpcTimeoutPolicy`
- `budgetName: 'api-gateway.alert-types'`

circuitBreakerPolicyObserved: true

The same source path includes:

- `private readonly alertTypesCircuitBreaker = new CircuitBreaker`
- `circuitBreaker: this.alertTypesCircuitBreaker`

No write methods, auth bypass, tenant shortcut, public ingress mutation, or storage-state commit was used.

## Validation

- `node --test tools/architecture/check-phase-9g-authenticated-gateway-rpc-soak.test.mjs`
- `node tools/architecture/check-phase-9g-authenticated-gateway-rpc-soak.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Blockers

- The exact public API Gateway route is not exposed by the current `app.veyviz.com` Ingress.
- Authenticated requests therefore reach `web` and return HTML 404 instead of API Gateway alert-types JSON.
- productionReady remains false.
