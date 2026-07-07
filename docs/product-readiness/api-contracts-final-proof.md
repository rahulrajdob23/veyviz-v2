# API Contracts Final Proof

Date: 2026-07-04
Branch: `codex/fpc-api-contracts`
Base: `codex/prd-final-production-closure`
Approved environment: `vevyiz-tenants`

## Scope

Agent 5 owned the API contract choke point for final production cutover. The
work stayed source-only: shared contracts, API Gateway contract tests, generated
command catalog, architecture inventory artifacts, and this proof pack.

No deployment, live runtime mutation, Docker build or push, Kubernetes mutation,
Secret Manager access, Terraform apply, or `.env.vm` change was performed.
`surveillance-demo-490508` was not used.

## What Changed

- Expanded `API_GATEWAY_INTERNAL_COMMANDS.nativeLpr` to cover the full native
  LPR command surface already present in service handlers:
  `lpr.lnpr_events`, `lpr.lnpr_stats`, `lpr.visit_sessions`,
  `lpr.visit_session`, `lpr.visit_summary`,
  `lpr.vehicle_policies.list`, `lpr.vehicle_policies.upsert`,
  `lpr.vehicle_policies.delete`, `lpr.purposes.list`,
  `lpr.purposes.replace`, `lpr.recognitions.ingest`,
  `lpr.visit_sessions.visitor_log`, `lpr.visit_sessions.decision`,
  `lpr.visit_sessions.authority_flag`, and
  `lpr.visit_sessions.rebuild`.
- Added native LPR payload schemas to `parseApiGatewayCommandPayload` so high
  risk native cutover payloads reject invalid bodies, IDs, and camera scopes
  before RPC dispatch.
- Updated `LprAuthorityRoutingService` to use shared constants and
  `parseApiGatewayCommandPayload` before native service dispatch.
- Tightened Gateway contract tests to cover all critical native LPR commands,
  invalid native payload rejection, existing analytics/report/forensics/alerts
  validation, and public route stability.
- Regenerated architecture inventory and the generated internal command catalog.
  The catalog is current at 230 commands, all with handlers.

## Critical Paths Covered

- Analytics:
  `analytics.queue_breaches`, `analytics.lnpr_events`,
  `analytics.lnpr_stats`, `analytics.lpr_visit_sessions`,
  `analytics.lpr_visit_session`, `analytics.lpr_visit_summary`,
  `analytics.lpr_vehicle_policies.*`,
  `analytics.lpr_recognitions.ingest`,
  `analytics.lpr_visit_sessions.visitor_log`,
  `analytics.lpr_visit_sessions.decision`,
  `analytics.lpr_visit_sessions.authority_flag`,
  `analytics.lpr_visit_sessions.rebuild`.
- Native LPR: all handler-backed `lpr.*` commands listed above.
- Operations Ledger:
  `operations.ledger.events`, `operations.ledger.events.review`,
  `operations.ledger.exceptions.decision`.
- Forensics:
  `forensics.searches.start`, `forensics.searches.get`,
  `forensics.callbacks.ingest`.
- Reports:
  `reports.run`, `reports.send_attachment`.
- Alerts:
  `alerts.create`, `alerts.notify`.

No separate `delivery.*` internal RPC command surface was found on this base, so
there was nothing to add to the generated catalog without inventing handlers.

## Validation Summary

- API Gateway dispatch tests passed.
- Service handler contract tests passed for LPR and Operations Ledger, with
  Gateway service tests covering analytics compatibility, forensics error
  mapping, alerts, and reports controller contracts.
- Invalid payload rejection passed for native LPR, analytics policy upsert,
  forensics callbacks, and reports email recipients.
- Public route stability passed for analytics, LPR, Operations Ledger, reports,
  and alerts route metadata.
- Command catalog generation and freshness check passed.
- API Gateway and native LPR service builds passed.

## Known Notes

- Jest emits existing local `ts-jest` warnings when it transforms built
  workspace package `.js` files from `libs/*/dist`. The focused suites still
  pass.
- The architecture inventory refresh also picked up an existing
  `analytics.operations_ledger_outbox.replay` handler that was present in source
  but absent from the stale inventory/catalog.

## Proof Status

Status: passed, source-only.

Runtime mutation: none.
