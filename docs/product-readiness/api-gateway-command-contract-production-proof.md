# API Gateway Command Contract Production Proof

Date: 2026-07-04
Branch: `codex/fpc-api-gateway-contracts`
Base: `codex/product-readiness-integration`

## Goal

Harden API Gateway and internal command contracts for final production closure:
critical internal commands use shared constants, high-risk request envelopes are
validated before RPC dispatch, and contract tests prove command coverage plus
public route stability.

## Files Owned

- `libs/contracts/src/api-gateway-commands.ts`
- `libs/contracts/src/index.ts`
- `libs/contracts/src/generated/internal-command-catalog.ts`
- `services/api-gateway/src/common/internal-command-contracts.spec.ts`
- `services/api-gateway/src/api/analytics/analytics.service.ts`
- `services/api-gateway/src/api/forensics/forensics.service.ts`
- `services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts`
- `services/api-gateway/src/api/alerts/alerts.service.ts`
- `services/api-gateway/src/services/reports.service.ts`
- `artifacts/architecture/latest/architecture-inventory.*`

## Commands Hardened

- Analytics compatibility commands:
  - `analytics.queue_breaches`
  - `analytics.lnpr_events`
  - `analytics.lnpr_stats`
  - `analytics.lpr_visit_sessions`
  - `analytics.lpr_visit_session`
  - `analytics.lpr_visit_summary`
  - `analytics.lpr_vehicle_policies.list`
  - `analytics.lpr_vehicle_policies.upsert`
  - `analytics.lpr_vehicle_policies.delete`
  - `analytics.lpr_recognitions.ingest`
  - `analytics.lpr_visit_sessions.visitor_log`
  - `analytics.lpr_visit_sessions.decision`
  - `analytics.lpr_visit_sessions.authority_flag`
  - `analytics.lpr_visit_sessions.rebuild`
- Native LPR commands are represented in shared constants and the critical
  command list for future traffic switch coverage:
  - `lpr.lnpr_events`
  - `lpr.lnpr_stats`
  - `lpr.visit_sessions`
  - `lpr.visit_session`
  - `lpr.visit_summary`
  - `lpr.vehicle_policies.list`
  - `lpr.vehicle_policies.upsert`
  - `lpr.vehicle_policies.delete`
  - `lpr.visit_sessions.authority_flag`
- Operations Ledger commands:
  - `operations.ledger.events`
  - `operations.ledger.events.review`
  - `operations.ledger.exceptions.decision`
- Forensics commands:
  - `forensics.searches.start`
  - `forensics.searches.get`
  - `forensics.callbacks.ingest`
- Reports commands:
  - `reports.run`
  - `reports.send_attachment`
- Alerts commands:
  - `alerts.create`
  - `alerts.notify`

## Contract Validation

`parseApiGatewayCommandPayload` validates high-risk envelopes with shared Zod
schemas before dispatch. The schemas enforce tenant envelope presence, object
payload shape, non-empty IDs, callback status values, email recipient formats,
and bounded arrays while preserving passthrough compatibility for service-owned
fields.

The generated command catalog was refreshed from the current architecture
inventory. It now includes active commands that were previously absent from the
stale catalog, including `analytics.queue_breaches`,
`analytics.lpr_visit_sessions.decision`, and `analytics.camera_analytics`.

## Public Route Proof

`services/api-gateway/src/common/internal-command-contracts.spec.ts` verifies the
route metadata for the command-backed public surfaces. No public routes were
renamed.

Covered route families:

- `/api/analytics/*`
- `/api/lpr/*`
- `/api/operations-ledger/*`
- `/api/reports/*`
- `/api/alerts/*`

## Remaining Commands

- No `operations.ledger.event_transport.*` commands were found in source.
- No separate `delivery.*` internal commands were found in source.
- `reports.send_attachment` and `alerts.notify` are service-side commands; they
  are now included in the shared critical contract list even though the current
  API Gateway paths do not dispatch them directly.

## Risks

- The internal command catalog generator still discovers direct gateway senders
  by literal `client.send({ cmd: ... })` shapes. The critical command test now
  protects the assigned high-risk command list, but broader adapter-style sender
  discovery remains an existing scanner limitation.
- API Gateway full `tsc --noEmit` still includes an existing e2e `supertest`
  callable typing issue in `services/api-gateway/test/app.e2e-spec.ts`.

## Tests

- Red test observed:
  - `services/api-gateway/src/common/internal-command-contracts.spec.ts` failed
    before implementation because `API_GATEWAY_INTERNAL_COMMANDS`,
    `CRITICAL_API_GATEWAY_COMMANDS`, and `parseApiGatewayCommandPayload` were
    not exported.
- Green verification:
  - `node_modules/.bin/tsc.CMD -p libs/contracts/tsconfig.build.json`
  - `node_modules/.bin/tsc.CMD -p libs/shared/tsconfig.build.json`
  - `node_modules/.bin/tsc.CMD -p libs/internal-rpc/tsconfig.build.json`
  - `services/api-gateway/node_modules/.bin/jest.CMD --config services/api-gateway/package.json services/api-gateway/src/common/internal-command-contracts.spec.ts --runInBand`
  - `services/api-gateway/node_modules/.bin/jest.CMD --config services/api-gateway/package.json services/api-gateway/src/api/analytics/analytics.service.spec.ts --runInBand`
  - `services/api-gateway/node_modules/.bin/jest.CMD --config services/api-gateway/package.json services/api-gateway/src/api/forensics/forensics.service.spec.ts --runInBand`
  - `services/api-gateway/node_modules/.bin/jest.CMD --config services/api-gateway/package.json services/api-gateway/src/api/operations-ledger/operations-ledger.service.spec.ts --runInBand`
  - `services/api-gateway/node_modules/.bin/jest.CMD --config services/api-gateway/package.json services/api-gateway/src/api/alerts/alerts.service.spec.ts --runInBand`
  - `services/api-gateway/node_modules/.bin/jest.CMD --config services/api-gateway/package.json services/api-gateway/src/api/reports/reports.controller.spec.ts --runInBand`
  - `node tools/contracts/check-internal-command-catalog.mjs`
  - `node --test tools/contracts/generate-internal-command-catalog.test.mjs tools/contracts/internal-rpc-source.test.mjs tools/contracts/api-gateway-internal-rpc-adapter-source.test.mjs tools/contracts/api-gateway-docker-workspace-deps.test.mjs tools/contracts/api-gateway-alert-types-rpc-migration-source.test.mjs tools/contracts/api-gateway-report-settings-rpc-migration-source.test.mjs`
  - `services/api-gateway/node_modules/.bin/nest.CMD build`

## Deployment Impact

No deployment was run. No live runtime, DNS, Secret Manager, VM, Docker, Helm, or
Terraform state was mutated.

## Rollback Impact

Rollback is source-only: revert the contract module, regenerated catalog, route
contract test, and gateway call-site changes. No runtime data migration or
configuration rollback is required.
