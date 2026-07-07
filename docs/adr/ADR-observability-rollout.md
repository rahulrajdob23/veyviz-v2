# ADR: Production Observability Rollout

Status: proposed for approved production rollout

## Decision

Veyviz will roll out production observability in two phases:

1. Source-ready instrumentation in application code and runbooks.
2. Approved collector/exporter deployment by the operator after credentials, routing, retention, and alert policies are reviewed.

This change implements the source-ready portion only.

## Guardrails

- No live migration was performed.
- No collector deployment was performed.
- No Helm or Terraform mutation was performed.
- No production secrets, tokens, connection strings, or recipient values are logged by the new helpers.

## Critical Flow Correlation

The current source-ready implementation preserves or adds correlation signals for these flows:

- HTTP edge requests continue to emit `x-request-id` through the API gateway tracing interceptor.
- LPR recognition ingest and visit-session rebuild now record lag metrics at the API gateway edge.
- Alert notification failures emit structured `metric_event` logs with `correlationId` derived from alert metadata.
- Report delivery failures emit structured `metric_event` logs with `correlationId` from the report run or report id.
- Forensics callback writes record callback status metrics after successful service-client validation.

## Tenant-Safe Structured Logs

Structured metric events intentionally use:

- hashed recipient values, not raw email addresses or phone numbers;
- hashed tenant values where tenant context is needed;
- error type labels, not provider error messages;
- bounded correlation ids with control characters normalized.

Raw tenant payload logging remains disallowed.

## Metric Contract

Gateway Prometheus metrics added:

- `veyviz_api_notification_delivery_failures_total`
- `veyviz_api_report_delivery_failures_total`
- `veyviz_api_lpr_ingest_lag_milliseconds`
- `veyviz_api_lpr_sessionization_lag_milliseconds`
- `veyviz_api_operations_ledger_dead_letters_total`
- `veyviz_api_queue_breach_ingestion_total`
- `veyviz_api_forensics_processor_disabled_total`
- `veyviz_api_forensics_callback_status_total`
- `veyviz_api_provider_canary_failures_total`

Service-local structured metric events added:

- Alerts: `notification_delivery_failures_total`
- Reports: `report_delivery_failures_total`
- Analytics Operations Ledger compatibility path: `operations_ledger_dead_letters_total`

## Health And Readiness

Existing health/readiness surfaces remain the rollout anchors:

- API gateway: `/health/live`, `/health/ready`, `/health/deep`, `/metrics`
- Analytics: `/health/live`, `/health/ready`, `/health/deep`
- Reports: TCP health commands `health.live`, `health.ready`, `health.deep`
- Alerts: TCP health commands plus dispatcher health
- Forensics: `health.live`, `health.ready`, `health.deep` plus HTTP metadata on the controller
- LPR: `/health/live`, `/health/ready`, `/health/deep`, `/health/workflow`
- Operations Ledger: `/health/live`, `/health/ready`, `/health/deep`, `/observability/metrics`

HTTP metrics exposure outside the API gateway and Operations Ledger remains a deployment decision, not part of this source-only change.

## Rollout

1. Merge source instrumentation and run focused tests.
2. Review dashboards and alerts in the runbook.
3. Obtain explicit approval for any collector/exporter deployment.
4. Deploy the affected services with the canonical deployment process.
5. Verify health, `/metrics`, and service-local structured log queries.

## Rollback

Rollback is a code redeploy of the previous service image. The instrumentation does not mutate tenant data or database schemas.
