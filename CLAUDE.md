# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Imported context (read these first)

@AGENTS.md
@context/PROJECT.md
@context/CURRENT_TASK.md
@context/RUNBOOK.md
@context/DECISIONS.md

`AGENTS.md` is the canonical shared rules file (deployment authority, guardrails, environments). Keep changing task state in `context/`, not in `AGENTS.md`. `context/CURRENT_TASK.md` is a long rolling log — the newest entry at the top is the current focus.

## Toolchain

- Node `>=20.10.0`, `pnpm@9.12.3` (pinned via `packageManager`). This is a pnpm workspace monorepo (`apps/*`, `services/*`, `libs/*`).
- The ambient shell may have a different pnpm version. If `pnpm ...` fails with a lockfile/version mismatch, use `npx pnpm@9.12.3 ...` instead — this pattern appears throughout the task log.
- Many repo scripts are PowerShell (`release:docker:verify`, `loadtest:*`, `backup:vm`, tenant checks). Tool-level checks and gates are plain Node scripts under `tools/`.

## Common commands

Work per-package when your change is scoped — it is much faster than the whole workspace:

```bash
# Build / test / lint a single package
pnpm --filter @veyviz/api-gateway build
pnpm --filter @veyviz/api-gateway test
pnpm --filter @veyviz/web lint

# Run a single NestJS service test file (services use jest + *.spec.ts under src/)
pnpm --filter @veyviz/topology test -- --runTestsByPath src/services/occupancy.service.spec.ts --runInBand

# Whole workspace (slow)
pnpm -r run build        # or: pnpm build
pnpm -r run test         # or: pnpm test
pnpm -r run lint         # or: pnpm lint

# Web app dev server (Next.js)
pnpm dev                 # = pnpm --filter @veyviz/web dev
pnpm --filter @veyviz/web test:e2e        # Playwright

# Tooling / gate tests use node:test, not jest
node --test tools/deploy/helm-runtime-chart.test.mjs
pnpm run deploy:config:test               # bundle of deploy/tool node:test suites

# Formatting & i18n (enforced by lint-staged / pre-commit)
pnpm run format:fix
pnpm run check:i18n                        # arabic locale + no hardcoded UI strings
```

Pre-commit (husky + lint-staged) runs `check-hardcoded-ui-strings`, `eslint --max-warnings=0`, and `prettier --write` on staged TS/JS; prettier on other files. Do not bypass hooks with `--no-verify` unless a gate is provably passing and the user asked.

### Mobile (`apps/mobile-next`, Expo / React Native)

```bash
pnpm --filter @veyviz/mobile-next typecheck     # tsc --noEmit (also the "build"/"lint")
pnpm --filter @veyviz/mobile-next test          # contracts + jest unit + quality checks
pnpm --filter @veyviz/mobile-next test:all      # typecheck + tests + no-mocks + rc-config + provenance
pnpm --filter @veyviz/mobile-next test:unit -- --runInBand -t "some test name"
```

Mobile release builds are gated by no-release-mocks, android-rc-config, and build-provenance checks — these enforce that the customer bundle contains no mocks and matches committed source.

## Architecture

Multi-tenant CCTV/analytics platform. Tenant identity is part of the application boundary: alert, watchlist, recording, analytics, and reporting flows must stay tenant-scoped end to end (see `check:tenant-isolation:*` gates).

**Clients**

- `apps/web` — Next.js 15 app that is also the **BFF**: `app/web-api/**` routes proxy the browser to backend services; the browser never talks to services directly. Auth is OIDC/Keycloak via next-auth.
- `apps/mobile-next` — the active Expo/React Native shell (in-app credential sign-in brokered by the API Gateway, per AUTH-001; typed Mobile BFF contracts). `apps/mobile` is the older shell.

**Backend (NestJS microservices under `services/*`)**

- `api-gateway` is the single HTTP entry point and service boundary. It validates auth/scopes and fans out to domain services; it must not forward raw JWTs to owners. Domain services (`alerts`, `watchlist`, `topology`, `recordings`, `reports`, `analytics`, `lpr`, `forensics`, `operations-ledger`, `iam`, `legal`, `device-identity`, `policy-audit`, `mobile-experience`, `signaling`, `mqtt-bridge`, `live-transcoder`, `cloud-processor`, `runtime-config-controller`, `redis-publisher-*`, `integration-dispatcher`) each own their data authority.
- Services communicate over **internal RPC** (Nest TCP), not HTTP-to-HTTP. The set of allowed cross-service commands is a governed contract: it is generated into `libs/contracts/src/generated/internal-command-catalog.ts` and enforced by `pnpm run contracts:check` / `contracts:guardrails`. When you add/rename a cross-service command, regenerate the catalog (`pnpm run contracts:catalog`) and keep the RPC adapter in sync. `libs/internal-rpc` provides the execute/circuit-breaker/error primitives.

**Shared libs**

- `libs/shared` — canonical alert types, enums, DTO schemas (Zod) used by every service. Changing a DTO is a cross-service contract change.
- `libs/contracts` — generated internal command catalog + architecture inventory.
- `libs/mobile-runtime` — shared mobile session/BFF client logic consumed by `mobile-next`.
- `libs/data-authority`, `libs/runtime-config` — DB authority catalog and runtime config schemas.

**Data plane invariants**

- MongoDB is the durable per-service authority (each owner uses a service-prefixed database; cross-database access is denied). Redis is transient cache/streams, never the source of truth. Raw RTSP/MQTT are never exposed publicly. External device/vendor ingress is mTLS-only through the ingest edge.

## Deployment (authority is AGENTS.md)

Production is greenfield GKE project `veyviz-product`, deployed **only** through Cloud Build → immutable Artifact Registry `@sha256` digests → Terraform → Helm (`deploy/helm/veyviz-hub`, namespace `veyviz-product`). Never deploy production via VM file transfer, Compose restart, local Docker push, or direct `kubectl` mutation. Docker Compose (`docker-compose.vm.yml`) and the historical VM are local/legacy mirrors only.

Deployment guardrail scripts live under `tools/deploy/`, `tools/k8s/`, `tools/architecture/`, and `tools/security/`, surfaced as `deploy:*`, `architecture:*`, `check:tenant-isolation:*`, and `contracts:*` package scripts. `pnpm run architecture:guardrails` and `pnpm run deploy:readiness:static` are the umbrella gates.

## Working style for this repo

- The current release verdict is `NOT_READY` (see `context/CURRENT_TASK.md`); no production deployment or customer signing is authorized. Do not run live deploys, enable mobile release flags, mutate cloud resources, or push images unless the user explicitly authorizes it for the current task.
- Prefer focused package-level tests/builds over the full workspace. Record substantive changes in `context/CURRENT_TASK.md`.
