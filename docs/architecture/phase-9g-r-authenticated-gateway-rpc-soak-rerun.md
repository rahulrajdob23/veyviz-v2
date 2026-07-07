# Phase 9G-R Authenticated Gateway RPC Soak Re-run

Project: `veyviz-qa`
Namespace: `veyviz-qa`
Public target: `https://app.veyviz.com/api/alert-types`
Scope: authenticated tenant A read-only, no live mutation

## Required Fields

- phase: 9G-R
- authenticatedGatewayRpcSoakExecuted: true
- gatewayPath: alert-types
- authenticatedReadOnlyRouteStatus: fail
- rounds: 60
- requestCount: 60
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

Phase 9H fixed public routing so `/api/alert-types` now reaches API Gateway instead of the web app.

Tenant A read-only auth used the existing Kubernetes secret keys by name only: `TENANT_A_READ_ONLY_USERNAME`, `TENANT_A_READ_ONLY_PASSWORD`, and `KEYCLOAK_CLIENT_SECRET_WEB`. Secret values, cookies, bearer tokens, and storage states were not printed or committed.

The exact required route was exercised for 60 read-only rounds:

- `GET https://app.veyviz.com/api/alert-types`
- 60 requests
- statuses: `401`
- body kind: JSON problem envelope
- http5xxCount: `0`
- timeoutCount: `0`

authenticatedReadOnlyRouteStatus: fail

## Failure Class

The route now reaches API Gateway, but API Gateway rejects the tenant A token with a typed `401`.

Safe decoded claim summary, without token value:

- issuer: `https://app.veyviz.com/keycloak/realms/qa-tenant-a`
- audience: `account`
- authorized party: `hub-web`
- tenant_id claim present: `false`
- observed roles include `viewer` and `read-only`

API Gateway runtime OIDC config currently points to:

- issuer: `http://qa-smoke-jwks/realms/qa-tenant-a`
- audience: `veyviz-api`
- JWKS URL: `http://qa-smoke-jwks/realms/qa-tenant-a/protocol/openid-connect/certs`

So 9G-R is an honest fail: public routing is fixed, but API Gateway auth runtime is still configured for the smoke JWKS issuer/audience rather than the live Keycloak public issuer/client model.

## Gateway Health

A temporary local port-forward to the ClusterIP `api-gateway` service was used only for safe read-only health checks, then stopped:

- `/health/live` -> `200`, body status `pass`
- `/health/ready` -> `200`, body status `pass`
- `/health/deep` -> `200`, body status `warn`

## Error And Policy Evidence

typedErrorEnvelopeObserved: true

The public authenticated `GET /api/alert-types` returned a typed JSON `401` with `problem.title.unauthorized` and instance `/api/alert-types`.

timeoutPolicyObserved: true

`services/api-gateway/src/services/alert-types.service.ts` includes:

- `timeoutPolicy: this.timeoutPolicy()`
- `private timeoutPolicy(): RpcTimeoutPolicy`
- `budgetName: 'api-gateway.alert-types'`

circuitBreakerPolicyObserved: true

The same source path includes:

- `private readonly alertTypesCircuitBreaker = new CircuitBreaker`
- `circuitBreaker: this.alertTypesCircuitBreaker`

No write methods, auth bypass, tenant shortcut, public ingress mutation, storage-state commit, token printing, or secret printing was used.

## Validation

- `pnpm --filter @veyviz/web exec playwright test tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts --project=chromium`
- `node --test tools/architecture/check-phase-9g-r-authenticated-gateway-rpc-soak-rerun.test.mjs`
- `node tools/architecture/check-phase-9g-r-authenticated-gateway-rpc-soak-rerun.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Blockers

- Align API Gateway OIDC issuer/JWKS/client audience with the live `app.veyviz.com/keycloak` Keycloak realm.
- Ensure tenant A read-only tokens carry the API audience or configure the API client/token exchange path correctly.
- productionReady remains false.
