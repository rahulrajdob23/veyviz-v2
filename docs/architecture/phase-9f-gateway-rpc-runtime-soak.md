# Phase 9F Gateway RPC Runtime Soak

Project: `veyviz-qa`
Namespace: `veyviz-qa`
Deployment: `api-gateway`
Scope: read-only runtime evidence

## Required Fields

- phase: 9F
- gatewayRpcRuntimeSoakExecuted: true
- gatewayHealthLive: pass
- gatewayHealthReady: pass
- gatewayHealthDeep: warn
- alertTypesRouteAuthenticated: false
- timeoutPolicyObserved: true
- publicUrlChanged: false
- tenantSemanticsChanged: false
- productionReady: false

## Runtime Soak

No deployment mutation was performed. The QA `api-gateway` deployment was already ready at `1/1` and still used the immutable Phase 9E digest:

- `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway@sha256:b2af1c7459b6c0a6a818fcd92b6abf102511295dd591ef7f15e135d88b03af95`

A temporary local port-forward to the ClusterIP service was used only for read-only probes:

```bash
kubectl -n veyviz-qa port-forward svc/api-gateway 39001:3001 --address 127.0.0.1
```

Ten consecutive rounds returned:

- `/health/live` -> `200`, body status `pass`, max `187ms`
- `/health/ready` -> `200`, body status `pass`, max `142ms`
- `/health/deep` -> `200`, body status `warn`, max `57ms`
- `/api/alert-types` -> `401`, max `69ms`

The deep warning is the known optional `api-gateway.downstream.reports.deep` warning with reason `reports-deep-check-not-implemented`.

## Alert-Types Route

No operator credentials or tenant shortcut were used. The unauthenticated route check returned `401` with `problem.title.unauthorized`, proving route presence behind auth without bypassing tenant semantics.

Because authenticated app credentials were not available in this read-only scope:

- alertTypesRouteAuthenticated: false
- blocker: no operator auth credentials were available or used; route presence was verified by unauthenticated `401`

## Timeout Policy

timeoutPolicyObserved: true

Source evidence in `services/api-gateway/src/services/alert-types.service.ts` shows the alert-types RPC path uses:

- `timeoutPolicy: this.timeoutPolicy()`
- `private timeoutPolicy(): RpcTimeoutPolicy`
- `budgetName: 'api-gateway.alert-types'`

The live route was exercised against the deployed image that carries the Phase 9D/9E alert-types internal RPC adapter. This is source plus runtime route-presence evidence, not an authenticated functional mutation test.

## Public Edge

Public URL behavior was unchanged:

- `https://hub.veyviz.com/api/healthz` -> `200`
- `https://hub.veyviz.com/api/alert-types` -> `401`

No public URL, public ingress, tenant middleware, auth shortcut, or generated client change was made.

## Validation

- `node --test tools/architecture/check-phase-9f-gateway-rpc-runtime-soak.test.mjs`
- `node tools/architecture/check-phase-9f-gateway-rpc-runtime-soak.mjs`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`

## Residual Risks

- Authenticated alert-types behavior was not exercised because credentials were unavailable and this phase stayed read-only.
- Gateway deep health remains `warn` for the known reports deep-check placeholder.
- productionReady remains false until the authenticated route can be soaked and the deep warning is either accepted by release policy or closed.
