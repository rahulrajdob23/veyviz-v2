# Production Observability Runbook

## Guardrails

- No live migration during observability validation.
- No collector deployment without explicit approval.
- No Helm or Terraform mutation without explicit approval.
- Do not print secrets, recipient values, signed URLs, browser tokens, or storage state.

## Dashboards

Create or update dashboards for:

- API request latency: `veyviz_api_http_request_duration_seconds`
- Notification delivery failures: `veyviz_api_notification_delivery_failures_total`
- Report delivery failures: `veyviz_api_report_delivery_failures_total`
- Provider canary failures: `veyviz_api_provider_canary_failures_total`
- LPR ingest lag: `veyviz_api_lpr_ingest_lag_milliseconds`
- LPR sessionization lag: `veyviz_api_lpr_sessionization_lag_milliseconds`
- Native LPR cutover state: `veyviz_api_lpr_native_cutover_state`
- Operations Ledger outbox lag: `veyviz_api_operations_ledger_outbox_lag_milliseconds`
- Operations Ledger dead letters: `veyviz_api_operations_ledger_dead_letters_total`
- Operations Ledger replay failures: `veyviz_api_operations_ledger_replay_failures_total`
- Queue breach ingestion: `veyviz_api_queue_breach_ingestion_total`
- Forensics processor disabled: `veyviz_api_forensics_processor_disabled_total`
- Forensics callback status: `veyviz_api_forensics_callback_status_total`
- API Gateway downstream command failures: `veyviz_api_downstream_command_failures_total`
- Service-local structured events:
  - Alerts: `notification_delivery_failures_total`
  - Reports: `report_delivery_failures_total`
  - Analytics compatibility: `operations_ledger_dead_letters_total`

## Log Queries

Use structured log filters equivalent to:

- `jsonPayload.event="metric_event" jsonPayload.metric="notification_delivery_failures_total"`
- `jsonPayload.event="metric_event" jsonPayload.metric="report_delivery_failures_total"`
- `jsonPayload.event="metric_event" jsonPayload.metric="operations_ledger_dead_letters_total"`

Expected fields are low-cardinality labels such as `service`, `metric`, `channel`, `provider`, `flow`, `reason`, `source`, `count`, `recipientHash`, `tenantHash`, and `correlationId`.

Do not use raw tenant ids, recipient values, provider responses, bearer tokens, cookies, Mongo URLs, Redis URLs, signed URLs, or storage state as labels or incident notes. Use `tenantHash`, `recipientHash`, `requestId`, and `correlationId` to join events.

## Health Checks

Before deployment:

1. Run focused service tests for edited helpers.
2. Run `git diff --check`.

After approved deployment:

1. API gateway: check `/health/live`, `/health/ready`, `/health/deep`, and `/metrics`.
2. Analytics: check `/health/live`, `/health/ready`, and `/health/deep`.
3. Reports: run TCP health commands.
4. Alerts: run TCP health commands and dispatcher health.
5. Forensics: run `health.live`, `health.ready`, and `health.deep`.
6. LPR: check `/health/live`, `/health/ready`, `/health/deep`, and `/health/workflow`.
7. Operations Ledger: check `/health/live`, `/health/ready`, `/health/deep`, and `/observability/metrics`.

## Alert Suggestions

Start with warning-only alerts:

- LPR ingest lag above the accepted SLO for 10 minutes.
- LPR sessionization lag above the accepted SLO for 10 minutes.
- Any forensics processor disabled event in production.
- Callback status `error` above baseline.
- Provider canary failure count greater than zero during a canary window.
- Notification or report delivery failures above baseline.
- Operations Ledger dead letters greater than zero.

## Incident Paths

### Notification Delivery Failure

1. Check `veyviz_api_notification_delivery_failures_total` by `channel`, `provider`, and `reason`.
2. Join to Alerts structured logs with `jsonPayload.metric="notification_delivery_failures_total"` and `correlationId`.
3. Confirm provider status outside app logs. Store provider evidence as a redacted artifact reference only.
4. Do not paste recipient addresses, Twilio tokens, SMTP credentials, or provider raw payloads.

### Report Delivery Failure

1. Check `veyviz_api_report_delivery_failures_total` by `flow`, `channel`, and `reason`.
2. Join to Reports structured logs with `jsonPayload.metric="report_delivery_failures_total"` and `correlationId`.
3. Verify report generation and attachment path separately from SMTP/provider delivery.
4. Keep recipient lists out of logs; use recipient counts and redacted proof refs.

### Provider Canary Failure

1. Check `veyviz_api_provider_canary_failures_total` by `provider`, `surface`, and `reason`.
2. Inspect the canary artifact path, not secret values.
3. If the failure is external-provider-side, attach provider dashboard evidence as a redacted artifact reference.

### LPR Lag Or Cutover Drift

1. Check `veyviz_api_lpr_ingest_lag_milliseconds` and `veyviz_api_lpr_sessionization_lag_milliseconds`.
2. Check `veyviz_api_lpr_native_cutover_state` for the current source/runtime cutover posture.
3. Use `/health/workflow` and LPR `/observability/metrics` for backlog context without payload inspection.

### Operations Ledger Backlog Or Replay Failure

1. Check `veyviz_api_operations_ledger_outbox_lag_milliseconds`.
2. Check `veyviz_api_operations_ledger_dead_letters_total` and `veyviz_api_operations_ledger_replay_failures_total`.
3. Join to Analytics compatibility `metric_event` logs by source and correlation id where present.
4. Do not run replay, backfill, cleanup, or destructive DB commands without explicit operator approval.

### Queue Breach Ingestion Regression

1. Check `veyviz_api_queue_breach_ingestion_total` by source and status.
2. Compare against Analytics `analytics.queue_breaches` health and product evidence.
3. Preserve tenant isolation by using aggregate counts only.

### Forensics Processor Or Callback Failure

1. Check `veyviz_api_forensics_processor_disabled_total` first; disabled can be expected until real processor activation evidence exists.
2. Check `veyviz_api_forensics_callback_status_total` by callback status and outcome.
3. Confirm callback service-client capability and allowlist state without printing bearer material.

### API Gateway Downstream Failure

1. Check `veyviz_api_downstream_command_failures_total` by service, command, and reason.
2. Use the gateway `requestId` and `correlationId` to inspect downstream service health.
3. Keep downstream error bodies redacted; record error class/reason only.

## Triage

1. Capture `x-request-id` or the structured event `correlationId`.
2. Check the service health surface before inspecting downstream dependencies.
3. Use hashed tenant/recipient fields only for grouping; do not attempt to reverse them.
4. If provider failures involve real sends, collect provider-side evidence outside app logs.

## Rollback

Rollback is a narrow redeploy of the affected service image. This observability change does not create schemas, migrate data, deploy collectors, or change Helm/Terraform.
