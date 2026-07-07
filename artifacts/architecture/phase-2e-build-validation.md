# Phase 2E Build Validation

## Scope

- Branch: `codex/gke-connector-machine-ingress`
- Commit under validation: `549c003ff2462c8a31367f4d6633b39860a7aed9`
- Validation date: 2026-06-03
- Phase: Phase 2E, build-enabled validation gate for contract/RPC migration
- Deployment: not performed

## Runtime

- Node: `v25.9.0`
- pnpm: `9.12.3`

## Dependency Install

- `pnpm install --frozen-lockfile`: passed
- Notes: lockfile was current and resolution was skipped. The install completed successfully. The optional native `cpu-features@0.0.10` install script logged `Unable to detect compiler type` under Node `v25.9.0`, but pnpm exited successfully.

## Architecture And Contract Guardrails

- `node tools\architecture\generate-architecture-inventory.mjs`: passed
- `pnpm run architecture:inventory`: passed
- `pnpm run contracts:catalog`: passed
- `pnpm run contracts:check`: passed after rerunning sequentially. A parallel local check observed the catalog during refresh and reported stale output; the sequential check reported the catalog current.
- `pnpm run contracts:guardrails`: passed outside the sandbox after the sandboxed run hit Node test-runner `spawn EPERM`

Guardrail summary:

- `gatewayClientSends`: 105
- `messagePatterns`: 200
- `unsafeEnvFallbacks`: 0
- `requiredExternalDocsMissing`: 0
- `alertTypesListGatewaySenders`: 0
- `reportSettingsGetGatewaySenders`: 0

Tracked existing findings remain deferred for later phases:

- shared Mongo default findings: 9
- loose payload type findings: 3
- TCP-only health check findings: 20

## Source Tests

- `node --test tools\contracts\api-gateway-report-settings-rpc-migration-source.test.mjs`: passed, 3/3
- `node --test tools\contracts\api-gateway-alert-types-rpc-migration-source.test.mjs`: passed, 2/2
- `node --test tools\contracts\api-gateway-internal-rpc-adapter-source.test.mjs`: passed, 3/3
- `node --test tools\contracts\api-gateway-docker-workspace-deps.test.mjs`: passed, 3/3
- `node --test tools\contracts\internal-rpc-source.test.mjs`: passed, 4/4
- `node --test tools\contracts\generate-internal-command-catalog.test.mjs`: passed, 1/1
- `pnpm run contracts:test`: passed outside the sandbox, 16/16

## Package Builds

- `pnpm --filter @veyviz/contracts run build`: passed
- `pnpm --filter @veyviz/internal-rpc run build`: passed
- `pnpm --filter @veyviz/shared run build`: passed
- `pnpm --filter @veyviz/api-gateway run build`: passed

## Focused API Gateway Test

- `pnpm --filter @veyviz/api-gateway run test -- api-domain.module.spec.ts --runInBand`: passed, 3/3
- Notes: Jest emitted existing `ts-jest` warnings about compiled `.js` files in `dist` while `allowJs` is not enabled. The test suite passed.

## Security And Build Context

- `git diff --check`: passed
- `git diff --cached --check`: passed
- `node tools\security\secret-hygiene-check.mjs`: passed
- `node tools\security\docker-build-context-check.mjs`: passed

## Required Probes

- `node -e "const i=require('./artifacts/architecture/latest/architecture-inventory.json'); ..."`: passed
  - `gatewayClientSends=105`
  - `messagePatterns=200`
  - `unsafeEnvFallbacks=0`
  - `requiredExternalDocsMissing=0`
  - `alertTypesListGatewaySenders=0`
  - `reportSettingsGetGatewaySenders=0`
- `rg -n "sendNestTcpInternalRpc|createNestTcpInternalRpcTransport" services\api-gateway\src tools\contracts docs\architecture`: passed; references are limited to the adapter, the two migrated services, tests, and docs.
- `rg -n "client\.send\(\s*\{\s*cmd:" services\api-gateway\src`: passed; remaining direct sends are the pre-existing forensics commands only.
- `rg -n "alert-types\.list|report-settings\.getEmails" services\api-gateway\src libs\contracts\src\generated\internal-command-catalog.ts artifacts\architecture\latest\architecture-inventory.json`: passed; commands remain present in catalog/inventory and migrated call sites.

## Docker Build

- Docker daemon: available, version `29.3.1`
- `docker build -t veyviz-api-gateway-phase2e-buildcheck -f services/api-gateway/Dockerfile .`: passed
- Image handling: local build only; no push and no deploy.

## Change Confirmation

This validation did not change runtime behavior. It did not modify public routes, external AI contracts, service-client contracts, mTLS routing, Redis behavior, tenant semantics, database wiring, NATS wiring, service mesh configuration, Kubernetes manifests, Terraform, Helm, live secrets, or production deployment settings.
