# Phase 9A API Gateway Thinning Foundation

Objective: add a source-backed foundation for thinning the API Gateway without public URL changes, tenant semantic changes, live mutation, package changes, deploy changes, or production configuration changes.

liveMutationPerformed: false
publicUrlChanged: false
tenantSemanticsChanged: false
productionReady: false

## Thin Gateway Guardrails

Phase 9A keeps the allowed gateway responsibilities narrow:

- auth
- tenant resolution
- permission checks
- routing
- validation
- error translation

The checker at `tools/architecture/check-phase-9a-api-gateway-thinning-foundation.mjs` fails if the evidence marks live mutation, public URL changes, auth middleware changes, tenant middleware changes, package changes, deploy changes, or production-ready status. It also requires the allowed responsibility list, guardrail evidence, route-group evidence, and validation commands to stay present.

## Route Group Guardrail

The first low-risk route-group guardrail is the alert taxonomy controller test at `services/api-gateway/src/api/alert-types/alert-types.controller.spec.ts`.

It pins:

- the public controller route as `api/alert-types`;
- the existing admin role and `alerts.types.configure` permission;
- tenant forwarding for `list`, `create`, `loadDefaults`, `update`, and `delete`;
- unchanged service delegation through `service.list`, `service.create`, `service.loadDefaults`, `service.update`, and `service.delete`.

This does not change route registration, request decorators, URL paths, auth middleware, tenant middleware, or downstream tenant semantics.

## Public URL Stability

No controller path was changed. The guardrail specifically checks that the alert taxonomy controller still exposes `api/alert-types`.

## Tenant Semantic Stability

No tenant middleware was changed. The route guardrail verifies that the tenant id supplied by the existing `@Tenant()` decorator is forwarded unchanged to the alert taxonomy service for every public action.

## What Was Not Changed

No live mutation was performed.

No auth middleware was changed.

No tenant middleware was changed.

No generated clients were changed.

No `package.json` file was changed.

No deployment or production configuration file was changed.

No public URL shape was changed.

No tenant semantic behavior was changed.

## Validation

Required focused validation:

```text
node --test tools/architecture/check-phase-9a-api-gateway-thinning-foundation.test.mjs
node tools/architecture/check-phase-9a-api-gateway-thinning-foundation.mjs
pnpm --filter @veyviz/api-gateway exec jest src/api/alert-types/alert-types.controller.spec.ts --runInBand
git diff --check
```

Residual risk: Phase 9A is a foundation guardrail. It does not yet remove the gateway-owned domain state machines, Redis-backed state, or direct RPC sends inventoried in Phase 8D.
