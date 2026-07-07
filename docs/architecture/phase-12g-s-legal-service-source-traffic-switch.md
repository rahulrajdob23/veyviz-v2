# Phase 12G-S Legal Service Source Traffic Switch

## Objective

Switch legal command ownership in source so API Gateway targets legal-service instead of topology-service, while keeping the final gate honest about live rollout.

## Result

API Gateway legal commands now target `legal-service` through `LEGAL_SERVICE_HOST` / `LEGAL_HOST` and `LEGAL_SERVICE_PORT` / `LEGAL_PORT`.

Legal-service now owns source handlers for:

- `legal.documents.current`
- `legal.acceptance.status`
- `legal.acceptance.accept`
- `legal.acceptance.audit.list`

Legal-service also has local legal document and acceptance models, private DB config targeting `veyviz_legal`, and TCP bootstrap wiring.

## Safety

This phase is source-only. It did not perform live mutation, DB mutation, legal data migration, production mutation, auth bypass, tenant shortcut, secret value printing, or storage-state commit.

Topology legal code remains present for compatibility and rollback.

## Gate Status

`productionReady=false`

Legal live rollout and smoke remain pending.
