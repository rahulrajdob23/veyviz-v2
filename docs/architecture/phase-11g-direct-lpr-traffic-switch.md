# Phase 11G Direct LPR Traffic Switch

Status: Parked

## Objective

No API Gateway traffic switch is approved for product readiness.

Public API Gateway LPR reads remain on `analytics.*` compatibility commands. Native `lpr.*` handlers remain private, non-authoritative package contracts.

## Required Fields

lprTrafficSwitched: `false`

apiGatewayRoutesUpdated: `false`

lprServiceTargetUsed: `false`

lprPrivateDbUsed: `false`

legacyAnalyticsCompatibilityPreserved: `true`

analyticsLprCodeDeleted: `false`

analyticsLprCollectionsDeleted: `false`

tenantAuthPreserved: `true`

nativeLprHandlersPrivateOnly: `true`

productionReady: `false`

## Public Gateway Boundary

The public API Gateway routes continue to send analytics-owned commands:

- `analytics.lnpr_events`
- `analytics.lnpr_stats`
- `analytics.lpr_visit_sessions`
- `analytics.lpr_visit_session`
- `analytics.lpr_visit_summary`
- `analytics.lpr_vehicle_policies.list`
- `analytics.lpr_purposes.list`
- `analytics.lpr_recognitions.ingest`
- `analytics.lpr_visit_sessions.rebuild`

The following native commands must not be used by API Gateway public LPR reads without an approved ADR:

- `lpr.lnpr_events`
- `lpr.lnpr_stats`
- `lpr.visit_sessions`
- `lpr.visit_session`
- `lpr.visit_summary`
- `lpr.vehicle_policies.list`
- `lpr.purposes.list`

## Private Native Package

The LPR service may keep native handlers for private package readiness and future ADR-backed work. Those handlers are not authoritative for current public product-readiness flows.

## Guardrails

- No API Gateway traffic switch.
- No service extraction.
- No public route rename.
- No analytics LPR code or collection deletion.
- No database migration.
- No Redis stream change.
- Native LPR mirroring remains optional and non-authoritative.

## Validation

```powershell
node --test tools/architecture/check-phase-11g-direct-lpr-traffic-switch.test.mjs
node tools/architecture/check-phase-11g-direct-lpr-traffic-switch.mjs
```
