# Phase 12D Legal Runtime Package Integration

## Objective

Phase 12D moves the `@veyviz/legal` package from skeleton metadata toward a real runtime package while preserving the current topology-service traffic path.

Legal workspace integrated: `true`.

Legal build passes: `true`.

Legal tests pass: `true`.

Runtime traffic switched: `false`.

Topology compatibility preserved: `true`.

API Gateway changed: `false`.

DB migration performed: `false`.

Policy audit dependency preserved: `true`.

Production ready: `false`.

Live mutation performed: `false`.

Target service: `legal-service`.

## Runtime Package

The `@veyviz/legal` workspace at `services/legal` now has package-local runtime source:

- `services/legal/src/legal.module.ts`
- `services/legal/src/health/legal-health.controller.ts`
- `services/legal/src/contracts/legal-command-contracts.ts`

The module and health controller are metadata-only integration points. They compile, run package-local tests, and describe tenant-safe health metadata without registering legal RPC handlers or exposing production traffic.

## Commands

The legal command group remains documented and compatible:

- `legal.documents.current`
- `legal.acceptance.status`
- `legal.acceptance.accept`
- `legal.acceptance.audit.list`

Phase 12D does not rename, remove, re-route, or re-own those commands. The current topology command handlers remain compatible and active.

## Data Ownership

`LegalDocumentEntity` and `LegalAcceptanceEntity` remain owned by `topology-service` in this phase. No database migration is performed, and no model registration is moved into the legal package.

Future extraction must include a separately approved data migration, read-after-write compatibility plan, and rollback plan before model ownership changes.

## Policy Audit Dependency

The future `policy-audit-service` dependency remains preserved as a legal-service extraction requirement. Phase 12D records that dependency in runtime package metadata and health checks; it does not introduce new policy-audit writes or change acceptance audit semantics.

## What Was Not Changed

- No topology route removal.
- No API Gateway source change.
- No DB migration.
- No `LegalDocumentEntity` or `LegalAcceptanceEntity` model move.
- No deploy manifest.
- No production config.
- No live or production environment mutation.
- No runtime traffic switch.
- No policy-audit behavior change.

## Validation

Phase 12D is validated by `tools/architecture/check-phase-12d-legal-runtime-package-integration.mjs` and its focused test. The checker enforces the artifact/report contract, integrated legal workspace package presence, build/test evidence flags, documented legal commands, preserved topology compatibility, preserved policy-audit dependency, absence of runtime entrypoint/deploy surfaces, forbidden secret-looking fragments, forbidden mutation markers, and owned-path constraints.

## Residual Risks

- The legal package is buildable and testable but intentionally non-routable and not production ready.
- Topology-service remains the active runtime owner of legal commands and legal Mongo models.
- Future legal-service extraction still needs internal transport handlers, compatibility tests, deployment wiring, and an approved data migration plan.
