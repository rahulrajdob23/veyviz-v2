# Phase 12B Legal Service Extraction Foundation

## Objective

Phase 12B extracts the lowest-risk topology boundary first by making legal ownership separable inside `topology-service`. This is a foundation-only change for future `legal-service` extraction.

Production ready: `false`.

Live mutation performed: `false`.

External route changed: `false`.

Tenant semantics changed: `false`.

Route or command renamed: `false`.

mTLS or certificate behavior changed: `false`.

Secret or IAM mutated: `false`.

Target service: `legal-service`.

## Legal Boundary

Current owner: `topology-service`.

Future owner: `legal-service`.

Internal boundary module: `services/topology/src/modules/legal-boundary.module.ts`.

Service implementation: `services/topology/src/services/legal.service.ts`.

Controller command group: `services/topology/src/domains/topology/topology.controller.ts`.

The boundary exports `LegalService` and records ownership metadata through `LEGAL_BOUNDARY_OWNERSHIP` / `LEGAL_SERVICE_OWNERSHIP`. The exported provider, Nest imports, Mongo models, and existing `topology-service` runtime remain unchanged.

## Commands

The legal command group remains:

- `legal.documents.current`
- `legal.acceptance.status`
- `legal.acceptance.accept`
- `legal.acceptance.audit.list`

No command was renamed, removed, or routed through a new external surface. Tenant handling still goes through the same internal topology RPC payloads and `requireInternalServiceToken` guard.

## Behavior Preserved

- Current required document lookup.
- Locale fallback to English for missing required document types.
- Stable legal content hashing.
- Per-tenant principal acceptance status.
- Idempotent required document acceptance writes.
- Legal acceptance audit listing.

The required legal document types remain:

- `terms_and_conditions`
- `privacy_policy`
- `ai_acceptable_use_policy`

## Policy Audit Dependency

Policy-audit ownership is preserved as a required dependency for future extraction. Phase 12B does not introduce new policy-audit writes from `LegalService`, because that would change current legal acceptance behavior. Future `legal-service` extraction must preserve acceptance audit listing shape while keeping legal acceptance decisions correlated with the `policy-audit-service` ownership boundary.

## Future Extraction Requirements

- Keep the four existing legal RPC commands and their payload tenant semantics until a separately versioned contract migration is approved.
- Move `LegalDocumentEntity` and `LegalAcceptanceEntity` ownership only with a data migration and read-after-write compatibility plan.
- Preserve required-document hashing, locale fallback, effective-date selection, and idempotent acceptance upserts.
- Preserve legal acceptance audit listing shape and introduce policy-audit integration only as an additive internal dependency.
- Do not move legal traffic through a new external route, API Gateway source, or production config in this foundation phase.

## What Was Not Changed

- No certificate, device identity, service-client, mTLS, cert material, Secret, IAM, deploy, API Gateway, package, or production config edit.
- No external route or tenant semantic change.
- No legal document content, acceptance, or acceptance audit behavior change.
- No production or live environment mutation.

## Validation

Phase 12B is validated by `tools/architecture/check-phase-12b-legal-service-extraction-foundation.mjs` and its focused test. The checker enforces the artifact/report contract, legal command grouping, legal ownership metadata, preserved policy-audit dependency requirement, forbidden secret-looking fragments, forbidden mutation markers, and owned-path constraints.

## Residual Risks

- Legal data still lives in topology-service Mongo model registration until a future migration plan is approved.
- Legal-service extraction still needs an internal transport contract and compatibility tests for the existing topology RPC commands.
- Policy-audit correlation for future legal decisions is documented but not introduced in this no-behavior-change foundation.
