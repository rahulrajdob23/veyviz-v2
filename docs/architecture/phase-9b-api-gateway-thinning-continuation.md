# Phase 9B API Gateway Thinning Continuation

Objective: continue API Gateway thinning by moving the low-risk alert taxonomy public controller behind an explicit service-backed contract while preserving public URLs, tenant forwarding, and route-group semantics.

liveMutationPerformed: false
publicUrlChanged: false
tenantSemanticsChanged: false
productionReady: false

## Service-Backed Contract

The alert taxonomy controller now depends on `AlertTypesGatewayContract` from `services/api-gateway/src/api/alert-types/alert-types.service-contract.ts`.

`ApiDomainModule` binds that contract to the existing `AlertTypesService` with `useExisting`, so runtime delegation remains service-backed and no public route shape changes.

The contract includes the existing public action set:

- `list`
- `create`
- `loadDefaults`
- `update`
- `delete`

## Route Group Guardrail

Phase 9A pinned the alert taxonomy controller route metadata and tenant forwarding. Phase 9B extends that route-group guardrail by also requiring:

- `AlertTypesController` to stay in the `alerts` route bundle;
- `AlertTypesGatewayContract` to stay bound to `AlertTypesService`;
- the public route to remain `api/alert-types`;
- tenant forwarding for `list`, `create`, `loadDefaults`, `update`, and `delete` to remain unchanged.

## Direct Logic Block

The checker at `tools/architecture/check-phase-9b-api-gateway-thinning-continuation.mjs` hard-blocks direct internal RPC behavior in `services/api-gateway/src/api/alert-types/alert-types.controller.ts`.

Forbidden controller fragments include `ClientProxy`, `firstValueFrom`, `createInternalTcpClient`, `sendNestTcpInternalRpc`, and the alert taxonomy command strings such as `alert-types.load-defaults`.

This keeps the controller limited to auth, tenant resolution, permission checks, routing, validation, and error translation.

## Public URL Stability

No controller path was changed. The public alert taxonomy route remains `api/alert-types`.

## Tenant Semantic Stability

No tenant middleware or tenant decorator was changed. The route guardrail verifies that the tenant id supplied by the existing `@Tenant()` decorator is forwarded unchanged to the service contract for every public alert taxonomy action.

## What Was Not Changed

No live mutation was performed.

No auth middleware was changed.

No tenant middleware was changed.

No generated clients were changed.

No `package.json` file was changed.

No deployment or production configuration file was changed.

No public URL shape was changed.

No tenant semantic behavior was changed.

No service source outside api-gateway was changed.

## Validation

Required focused validation:

```text
node --test tools/architecture/check-phase-9b-api-gateway-thinning-continuation.test.mjs
node tools/architecture/check-phase-9b-api-gateway-thinning-continuation.mjs
pnpm --filter @veyviz/api-gateway run build
pnpm --filter @veyviz/api-gateway exec jest --runInBand src/api/alert-types/alert-types.controller.spec.ts
pnpm run contracts:check
pnpm run contracts:test
node tools/security/secret-hygiene-check.mjs
git diff --check
git diff --cached --check
```

Residual risk: Phase 9B hard-blocks direct business logic in the alert taxonomy controller, but it does not remove direct internal RPC sends inside `AlertTypesService` because that file is outside this phase's owned edit set.
