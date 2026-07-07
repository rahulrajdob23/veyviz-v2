# Phase 12J-R Runtime Config Private DB Source Hardening

## Objective

Harden the runtime-config controller source so private DB ownership is the default code path, not only a live environment override.

## Result

`runtime-config-controller` now prefers runtime-config scoped Mongo settings before generic Mongo settings:

- `RUNTIME_CONFIG_MONGO_URI_FILE`
- `RUNTIME_CONFIG_MONGO_URI`
- `RUNTIME_CONFIG_MONGO_DB`

Generic `MONGO_URI_FILE`, `MONGO_URI`, and `MONGO_DB` remain supported as fallback inputs for compatibility.

When no usable URI or DB is supplied, the controller now defaults to the private runtime-config DB target `veyviz_runtime_config`.

## Safety

This phase did not perform live mutation, database mutation, production mutation, target workload mutation, auth bypass, tenant shortcut, or secret value printing.

The live runtime-config DB execution evidence from Phase 12J is carried forward, but this phase only changes source and tests.

## Validation

- `pnpm --filter @veyviz/runtime-config-controller run test`
- `node --test tools/architecture/check-phase-12j-r-runtime-config-private-db-source-hardening.test.mjs`
- `node tools/architecture/check-phase-12j-r-runtime-config-private-db-source-hardening.mjs`
- `git diff --check`

## Status

`productionReady=false`
