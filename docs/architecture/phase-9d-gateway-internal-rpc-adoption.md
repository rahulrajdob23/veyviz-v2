# Phase 9D Gateway Internal RPC Adoption

## Scope

- gatewayPath: alert-types
- internalRpcFoundationAdopted: true
- timeoutPolicyUsed: true
- typedErrorEnvelopeUsed: true
- traceMetadataForwarded: true
- circuitBreakerPolicyPrepared: true
- publicUrlChanged: false
- tenantSemanticsChanged: false
- productionReady: false

Phase 9D adopts the Phase 9C internal RPC foundation in one low-risk API Gateway path: `api/alert-types`.

## Preserved Boundary

The public controller remains `@Controller('api/alert-types')` and keeps the existing admin role and `alerts.types.configure` permission requirement. Tenant semantics stay unchanged: the controller still receives `@Tenant() tenantId: string` and forwards the same tenant id to `AlertTypesGatewayContract`.

No auth middleware, tenant middleware, generated clients, deploy scripts, production config, live mutation, command rename, or public route rename were introduced.

## Internal RPC Adoption

`AlertTypesService` now sends all alert-types commands through `sendNestTcpInternalRpc`:

- `alert-types.list`
- `alert-types.create`
- `alert-types.load-defaults`
- `alert-types.update`
- `alert-types.delete`

The service uses `RpcTimeoutPolicy` via `ALERT_TYPES_INTERNAL_RPC_TIMEOUT_MS` with a 3000 ms fallback and a budget name of `api-gateway.alert-types`.

## Typed Error Envelope

Only 9C internal RPC failures are converted to the typed envelope. `InternalRpcError` instances pass through `toRpcErrorEnvelope()` and are returned as an `HttpException` body with `internalRpc` metadata. Non-internal errors are rethrown to preserve existing domain behavior.

## Trace Metadata

The alert-types controller forwards optional trace metadata when present:

- `traceparent`
- `tracestate`
- `x-request-id`
- `x-correlation-id`

The trace metadata is passed through the existing `AlertTypesGatewayContract` as optional service options and into the 9C internal RPC request. This does not add or alter global tracing middleware.

## Circuit Breaker Policy

The gateway prepares a `CircuitBreaker` named `api-gateway.alert-types` and passes it to the 9C executor. This is a conservative first adoption and remains `productionReady: false` until runtime soak and service-specific thresholds are tuned.

## Validation

- `node --test tools/architecture/check-phase-9d-gateway-internal-rpc-adoption.test.mjs`
- `node tools/architecture/check-phase-9d-gateway-internal-rpc-adoption.mjs`
- `pnpm --filter @veyviz/api-gateway run build`
- `pnpm --filter @veyviz/api-gateway exec jest --runInBand src/api/alert-types/alert-types.controller.spec.ts`
- `pnpm --filter @veyviz/internal-rpc run build`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`
