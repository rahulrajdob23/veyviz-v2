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

Singleton caution:

- Keep `reports-service` at one replica until a durable distributed lock or
  idempotent report job runner exists. Scheduled runs and email delivery can
  duplicate when more than one pod executes the cron loop.
- Redis must not be the durable authority for report settings, generated report
  records, object pointers, or report files. Redis may only be a future
  short-lived cache or lease layer with TTLs over MongoDB/GCS authority.

Deferred:

- real Gateway/HTTPRoute resources and hostnames
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
- real MongoDB, GCS, SMTP, LLM, and ClamAV values
- durable report-run record schema and retry/audit workflow
- distributed lock or idempotent scheduled job coordination
- production lifecycle, retention, archive, and restore policies for reports
- production-grade probes, autoscaling, disruption budgets, and egress policy
