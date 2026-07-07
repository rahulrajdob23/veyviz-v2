# Phase 12C Legal Service Package Skeleton

## Objective

Phase 12C creates the `services/legal` workspace package as a legal-service extraction anchor without switching runtime traffic.

Legal service skeleton created: `true`.

Runtime traffic switched: `false`.

Topology compatibility preserved: `true`.

API Gateway changed: `false`.

DB migration performed: `false`.

Legal commands documented: `true`.

Policy audit dependency preserved: `true`.

Production ready: `false`.

Live mutation performed: `false`.

Target service: `legal-service`.

## Package Skeleton

The new package is `@veyviz/legal` at `services/legal`. It contains metadata and documentation for the future legal-service boundary, plus a TypeScript build target for compile-time validation.

The package intentionally has no `Dockerfile`, no `src/main.ts`, no Nest `@MessagePattern` handlers, no deploy manifests, no production config, and no external route surface. It is not a runnable production service in this phase.

## Commands

The legal command group remains documented as:

- `legal.documents.current`
- `legal.acceptance.status`
- `legal.acceptance.accept`
- `legal.acceptance.audit.list`

Phase 12C does not rename, remove, re-route, or re-own those commands. The current topology command handlers remain compatible and active.

## Data Ownership

`LegalDocumentEntity` and `LegalAcceptanceEntity` remain owned by `topology-service` in this phase. No database migration is performed, and no model registration is moved into the legal package.

Future extraction must include a separately approved data migration, read-after-write compatibility plan, and rollback plan before model ownership changes.

## Policy Audit Dependency

The future `policy-audit-service` dependency remains preserved as a legal-service extraction requirement. Phase 12C only records that dependency in skeleton metadata and documentation; it does not introduce new policy-audit writes or change acceptance audit semantics.

## What Was Not Changed

- No topology route removal.
- No API Gateway source change.
- No DB migration.
- No `LegalDocumentEntity` or `LegalAcceptanceEntity` model move.
- No deploy manifest.
- No production config.
- No live or production environment mutation.
- No runtime traffic switch.

## Validation

Phase 12C is validated by `tools/architecture/check-phase-12c-legal-service-package-skeleton.mjs` and its focused test. The checker enforces the artifact/report contract, skeleton package presence, documented legal commands, preserved topology compatibility, preserved policy-audit dependency, absence of runtime/deploy surfaces, forbidden secret-looking fragments, forbidden mutation markers, and owned-path constraints.

## Residual Risks

- The legal package is intentionally non-routable and not production ready.
- Topology-service remains the active runtime owner of legal commands and legal Mongo models.
- Future legal-service extraction still needs internal transport handlers, compatibility tests, deployment wiring, and an approved data migration plan.
