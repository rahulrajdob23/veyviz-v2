# Phase 9C Internal RPC Circuit Breaker Foundation

## Source-Only Boundary

Phase 9C adds a source-only internal RPC foundation in `libs/internal-rpc`.

- runtimeAdoptionPerformed: false
- liveMutationPerformed: false

This phase does not rewire gateway routes, adopt the helper in services, change package manifests, or mutate live infrastructure.

## Timeout Policy

`RpcTimeoutPolicy` defines an explicit `timeoutMs` and optional `budgetName`.
`sendWithTimeout()` wraps an operation promise and returns `InternalRpcTimeoutError` with retryable timeout metadata when the policy is exceeded.

## Retry Budget

`RetryBudget` captures retry metadata without forcing runtime adoption:

- `maxRetries`
- `retryDelayMs`
- optional `retryable` decision callback

`executeInternalRpc()` can consume this budget while preserving the legacy options fields for existing source compatibility.

## Circuit Breaker State

`CircuitBreakerState` models `closed`, `open`, and `half-open`.
`CircuitBreakerSnapshot` exposes name, current state, failure count, open timestamp, failure threshold, and reset window metadata.

## Typed Error Envelope

`RpcErrorEnvelope` provides a typed boundary for internal RPC errors:

- code
- message
- statusCode
- retryable
- command
- trace
- details

`InternalRpcError.toEnvelope()` and `toRpcErrorEnvelope()` produce the typed envelope without exposing stack traces.

## Trace Metadata

`InternalRpcTraceContext` carries trace and correlation metadata:

- correlationId
- causationId
- traceparent
- tracestate
- requestId
- spanId
- sampled

Timeout and circuit-open errors preserve request trace metadata when available.

## Validation

- `node --test tools/architecture/check-phase-9c-internal-rpc-circuit-breaker-foundation.test.mjs`
- `node tools/architecture/check-phase-9c-internal-rpc-circuit-breaker-foundation.mjs`
- `pnpm --filter @veyviz/internal-rpc run build`
- `pnpm run contracts:check`
- `pnpm run contracts:test`
- `node tools/security/secret-hygiene-check.mjs`
- `git diff --check`
- `git diff --cached --check`
