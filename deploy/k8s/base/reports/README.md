# Reports ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the `reports`
capability. It is placeholder-safe scaffold, not production-ready GKE wiring.

Included workload:

- `reports-service`

Surface model:

- Human/browser traffic remains on the shared `api-gateway-core` reports route
  group with Keycloak/OIDC and tenant permissions for report run, summary,
  template, upload, and recipient settings routes.
- `reports-service` stays internal TCP only behind the gateway route group.
- No public Service, hostname, Gateway, or HTTPRoute is rendered in this base.

Storage and delivery placeholders:

- MongoDB is the phase 1 durable authority for report settings, source reads,
  generated report records, and generated report object pointers.
- GCS is the durable object store for generated PDF files and attachments.
- SMTP is modeled as disabled-by-default placeholder config plus Secret Manager
  credential references. No SMTP host, user, or password is committed here.
- Optional report summary LLM config is disabled by default and references only
  placeholder endpoint, model, and Secret Manager key material.
- ClamAV is modeled as an upload-scan dependency placeholder for PDF uploads.

Replica policy:

- `reports-service` runs at one replica for cost, not for safety. More than one
  replica is safe: the scheduling tick is leased in `report_scheduled_ticks` by an
  atomic upsert against the unique index
  `report_scheduled_tick_tenant_key_unique` on `{ tenantId, tickKey }`, so the
  loser of the race fails on duplicate key instead of running a second report, and
  email delivery is claimed in `notification_delivery_jobs` by
  `claimToken`/`claimExpiresAt`. Both are tenant-scoped unique indexes.
- The Mongo user for reports must be able to create indexes on its own database:
  the index is the lock, and the service awaits `createIndexes()` before its first
  claim. It already can - `TenantIndexMaintenanceService` creates indexes at boot.
- Redis must not be the durable authority for report settings, generated report
  records, object pointers, or report files. Redis may only be a future
  short-lived cache or lease layer with TTLs over MongoDB/GCS authority.

Deferred:

- real Gateway/HTTPRoute resources and hostnames
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
- real MongoDB, GCS, SMTP, LLM, and ClamAV values
- durable report-run record schema and retry/audit workflow
- production lifecycle, retention, archive, and restore policies for reports
- production-grade probes, autoscaling, disruption budgets, and egress policy
