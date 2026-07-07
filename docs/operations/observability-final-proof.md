# Observability Final Proof

Agent 6 source proof for the Veyviz real production cutover pack.

## Scope

- Worktree: `fpc-observability`
- Branch: `codex/fpc-observability`
- Approved environment: `vevyiz-tenants`
- Runtime mutation: none
- Deploy, Docker build/push, Kubernetes mutation, Terraform mutation: none
- Disallowed environment `surveillance-demo-490508`: not used

## Source-Proven Controls

| Requirement                       | Proof                                                                                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correlation IDs                   | Alerts, Reports, and API Gateway observability helpers sanitize and carry `correlationId`; request tracing remains in the gateway.                                                                                |
| Tenant-safe structured logs       | Tenant and recipient values are hashed or omitted in Alerts, Reports, Analytics ledger metric events, and API Gateway helper fields.                                                                              |
| Protected metrics endpoint        | `services/api-gateway/src/common/metrics-endpoint.ts` rejects anonymous requests and renders metrics only when `x-internal-token` matches the configured `METRICS_INTERNAL_TOKEN`.                                |
| Redaction proof                   | `services/api-gateway/src/common/audit-redaction.ts` redacts sensitive keys, hashes token-like keyed values, blocks prototype-pollution keys, and now redacts embedded bearer/token material in ordinary strings. |
| Notification delivery failures    | `veyviz_api_notification_delivery_failures_total` plus Alerts `notification_delivery_failures_total` structured events.                                                                                           |
| Report delivery failures          | `veyviz_api_report_delivery_failures_total` plus Reports `report_delivery_failures_total` structured events.                                                                                                      |
| Provider canary failures          | `veyviz_api_provider_canary_failures_total`.                                                                                                                                                                      |
| LPR ingest lag                    | `veyviz_api_lpr_ingest_lag_milliseconds`.                                                                                                                                                                         |
| LPR sessionization lag            | `veyviz_api_lpr_sessionization_lag_milliseconds`.                                                                                                                                                                 |
| Native LPR cutover state          | `veyviz_api_lpr_native_cutover_state`.                                                                                                                                                                            |
| Ledger outbox lag                 | `veyviz_api_operations_ledger_outbox_lag_milliseconds`.                                                                                                                                                           |
| Ledger dead letters               | `veyviz_api_operations_ledger_dead_letters_total` plus Analytics `operations_ledger_dead_letters_total` structured events.                                                                                        |
| Ledger replay failures            | `veyviz_api_operations_ledger_replay_failures_total`.                                                                                                                                                             |
| Queue breach ingestion            | `veyviz_api_queue_breach_ingestion_total`.                                                                                                                                                                        |
| Forensics callback/disabled state | `veyviz_api_forensics_processor_disabled_total` and `veyviz_api_forensics_callback_status_total`.                                                                                                                 |
| API Gateway downstream failures   | `veyviz_api_downstream_command_failures_total`.                                                                                                                                                                   |

## Tests Run

- `services/api-gateway`: `.\node_modules\.bin\jest.cmd common/audit-redaction.spec.ts common/metrics-endpoint.spec.ts common/production-observability.spec.ts --runInBand --no-cache`
  - Result: passed, `3` suites and `12` tests.
- `services/alerts`: `.\node_modules\.bin\jest.cmd observability/notification-observability.spec.ts notification.service.spec.ts --runInBand --no-cache`
  - Result: helper spec passed; broader `notification.service.spec.ts` did not run because the local service context could not resolve the workspace package `@veyviz/shared`.
- `services/reports`: `.\node_modules\.bin\jest.cmd observability/report-delivery-observability.spec.ts services/reports.service.spec.ts --runInBand --no-cache`
  - Result: helper spec passed; broader `reports.service.spec.ts` did not run because the local service context could not resolve the workspace package `@veyviz/shared`.
- `pnpm --filter @veyviz/api-gateway build`
  - Result: blocked by local workspace package resolution failures for `@veyviz/shared`, `@veyviz/contracts`, and `@veyviz/internal-rpc`, plus existing unrelated type errors surfaced by the package build.
- `git diff --check`
  - Result: passed.

## Runtime Proof Status

Runtime proof is source-limited in this lane. The endpoint, redaction, and failure metric behavior are unit-tested, but live scraping/token verification against `vevyiz-tenants` was not performed because this task explicitly forbids deploy/runtime mutation and does not provide operator metrics tokens.

The blocker artifact is recorded at `artifacts/ops-proof/observability.BLOCKED.json`.

## Runbooks

Use `docs/operations/production-observability-runbook.md` for incident triage covering provider delivery, LPR lag, Operations Ledger backlog/dead letters/replay, queue breach ingestion, forensics disabled/callback state, API Gateway downstream failure, and protected metrics endpoint access.

Use `docs/operations/production-observability-proof.md` for the previous source proof summary retained for continuity.
