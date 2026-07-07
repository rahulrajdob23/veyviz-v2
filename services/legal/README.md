# Legal Runtime Package

Phase 12D integrates the `@veyviz/legal` workspace package as a buildable and testable future extraction anchor only. It does not receive runtime traffic, does not define a deployable container, and does not move legal data ownership out of `topology-service`.

Production ready: `false`.

Runtime traffic switched: `false`.

API Gateway changed: `false`.

DB migration performed: `false`.

Legal document model move performed: `false`.

Legal workspace integrated: `true`.

Legal build passes: `true`.

Legal tests pass: `true`.

## Runtime Package

The package now contains a metadata-only Nest module, legal health controller, and command contract constants:

- `src/legal.module.ts`
- `src/health/legal-health.controller.ts`
- `src/contracts/legal-command-contracts.ts`

The health controller reports tenant-safe metadata only. It does not register legal RPC handlers, call databases, expose tenant rows, or claim production readiness.

## Commands

The future legal service boundary preserves the existing internal command names:

- `legal.documents.current`
- `legal.acceptance.status`
- `legal.acceptance.accept`
- `legal.acceptance.audit.list`

The package documents those commands in source metadata only. It intentionally does not add `@MessagePattern` handlers, API Gateway senders, external routes, deploy manifests, production config, or database migrations.

## Policy Audit Dependency

Legal acceptance audit semantics remain coupled to the future `policy-audit-service` ownership boundary. Phase 12D preserves that dependency as documentation, metadata, and health-check evidence only; it does not add policy-audit writes or change current acceptance behavior.

## Current Ownership Boundary

- Current runtime owner: `topology-service`.
- Future target owner: `legal-service`.
- Current data models still owned by topology runtime: `LegalDocumentEntity`, `LegalAcceptanceEntity`.
- Future extraction requires a separately approved data migration and compatibility plan.

## Guardrails

- No `Dockerfile`.
- No deploy manifest.
- No production config.
- No API Gateway change.
- No topology route removal.
- No live mutation.
- No legal RPC `@MessagePattern` handlers.
- No legal Mongo model move.
