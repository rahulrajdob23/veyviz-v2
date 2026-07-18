# TPC Final Deployment Rollout Proof (Historical Revision 216)

> Historical input only. The current release decision and revision 348 evidence
> are in `total-production-closure-go-no-go.md`.

Date: 2026-07-09

Environment: `vevyiz-tenants`

Result: Helm revision `216` deployed successfully.

## What Changed

- Final TPC images were built by Cloud Build and pinned by digest in Helm values.
- Terraform plan was clean: no infrastructure changes and no Secret Manager version replacement.
- Helm initially failed on revision `213` because `integrations-dispatcher-egress-boundary` rendered a placeholder CIDR.
- Rollback revision `214` failed because Helm history expected `mongodb-logical-backup` during rollback.
- Chart/values were fixed, then Helm upgrade succeeded as revision `215`.
- Provider config was then corrected to use AiSensy as the primary WhatsApp provider and remove the raw Twilio SID from Helm/runtime config.
- Helm upgrade succeeded again as revision `216`.

## Helm Guardrail Fix

- `integration-dispatcher-webhook-egress-cidrs` is now explicitly empty in base/prod Helm values.
- `runtime-bundle` templates skip unresolved placeholder values before rendering webhook egress CIDRs.
- This does not weaken network policy. Empty CIDR means no broad public webhook egress block is added.

## Provider Config Fix

- `ALERTS_WHATSAPP_PROVIDER=aisensy`
- `ALERTS_TWILIO_ENABLED=false`
- `TWILIO_ACCOUNT_SID` renders empty.
- `AISENSY_DRY_RUN=false`
- `AISENSY_CRITICAL_ALERT_CAMPAIGN=veyviz_critical_alert_v1`
- AiSensy campaign key remains Secret Manager/file-mounted and was not printed or committed.

## Focused Validation

- Helm runtime chart validation: pass.
- Helm lint: pass.
- Helm template placeholder scan: pass.
- Affected rollout status: pass for alerts, API gateways, recordings, reports, runtime-config-controller, topology, watchlist, and web.
- App health: `https://app.veyviz.com/api/healthz` returned HTTP `200`.

## Ingest Note

`https://ingest.veyviz.com/ingest-api/healthz` is not documented as a public health endpoint. The documented ingest routes are machine-facing mTLS routes. Windows curl reported missing TLS `close_notify`; Node/Python unauthenticated clients saw connection close/reset. This is recorded as an ingest proof gap unless a documented unauthenticated ingest health route is added or a service-client mTLS proof is run.

## Remaining NO_GO Items

- Native LPR live-authoritative proof incomplete.
- Ledger durable replay/restart live proof incomplete.
- Full topology split incomplete beyond runtime-config owner slice.
- DB migration/restore/readback proof incomplete.
- Provider canaries not yet proven from the final deployed product path.
- SD/HD_AI stream proof and RPI five-camera load proof incomplete.
- Ops backup/restore/rollback/audit closure incomplete.
