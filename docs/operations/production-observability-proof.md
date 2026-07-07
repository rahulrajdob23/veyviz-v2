# Production Observability Proof

Agent 6 source proof for final production closure. This packet is source-only:
No live migration, No collector deployment, No Helm or Terraform mutation.

## Guardrail

- Production mutation: false.
- Runtime collector/exporter proof: blocked in this lane because no deploy or live collector change is allowed.
- Metrics endpoint proof: source verified in `services/api-gateway/src/main.ts`; `/metrics` requires `METRICS_INTERNAL_TOKEN` through the `x-internal-token` header and rejects anonymous access.
- Rollback impact: revert this source commit; no runtime state, database state, Helm state, Terraform state, or secret value changes are involved.

## Observability Coverage

| Requirement                             | Source proof                                                                                                                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correlation ID propagation              | `services/alerts/src/observability/notification-observability.ts`, `services/reports/src/observability/report-delivery-observability.ts`, `services/api-gateway/src/common/production-observability.ts` |
| Tenant-safe structured logs             | Tenant IDs are hashed or omitted in the observability helpers and delivery failure events.                                                                                                              |
| Notification delivery failures          | `notification_delivery_failures_total` event source in alerts service.                                                                                                                                  |
| Report delivery failures                | `report_delivery_failures_total` event source in reports service.                                                                                                                                       |
| Provider canary failures                | `veyviz_api_provider_canary_failures_total` in API Gateway metrics.                                                                                                                                     |
| LPR ingest/sessionization lag           | `veyviz_api_lpr_ingest_lag_milliseconds` and `veyviz_api_lpr_sessionization_lag_milliseconds`.                                                                                                          |
| Native LPR cutover state                | `veyviz_api_lpr_native_cutover_state` records current compatibility/cutover state without tenant labels.                                                                                                |
| Ledger outbox lag                       | `veyviz_api_operations_ledger_outbox_lag_milliseconds`.                                                                                                                                                 |
| Ledger dead letters                     | `veyviz_api_operations_ledger_dead_letters_total` and analytics dead-letter source logging.                                                                                                             |
| Ledger replay failures                  | `veyviz_api_operations_ledger_replay_failures_total`.                                                                                                                                                   |
| Queue breach ingestion                  | `veyviz_api_queue_breach_ingestion_total`.                                                                                                                                                              |
| Forensics disabled/callback status      | `veyviz_api_forensics_processor_disabled_total` and `veyviz_api_forensics_callback_status_total`.                                                                                                       |
| API Gateway downstream command failures | `veyviz_api_downstream_command_failures_total`.                                                                                                                                                         |

## Critical Incident Runbooks

Use `docs/operations/production-observability-runbook.md` for the critical incident paths:

- provider delivery outage;
- LPR ingest or sessionization lag;
- Operations Ledger outbox/dead-letter/replay failure;
- queue breach ingestion regression;
- forensics processor disabled or callback rejection;
- API Gateway downstream command failure;
- protected metrics endpoint access failure.

Each incident path is tenant-safe: use metric labels, correlation IDs, request IDs, hashed tenant fields, and source artifact paths. Do not paste raw tenant payloads, bearer tokens, SMTP/Twilio credentials, Redis URLs, Mongo URLs, or Secret Manager values into logs or incident notes.
