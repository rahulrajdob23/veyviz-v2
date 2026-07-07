# No Architecture Drift Checklist

Date: 2026-07-02

Use this checklist before merging any product-readiness branch for Drawing,
AI Rules, Analytics, LPR, Operations Ledger, Alerts provenance, Reports, or
Forensics.

## Route Stability

- [ ] No public route was renamed.
- [ ] Existing web routes still resolve:
  - `/analytics`
  - `/alerts`
  - `/lnpr`
  - `/operations-ledger`
  - `/forensics`
- [ ] Existing API route families still resolve:
  - `/api/lpr/*`
  - `/api/operations-ledger/*`
  - `/api/forensics/*`
  - `/api/alerts/*`
  - `/api/analytics/*`
- [ ] Existing web BFF proxy behavior remains compatible.
- [ ] Any new route is additive, permission-gated, tenant-scoped, and covered
      by tests.

## Service Boundary

- [ ] No service extraction was introduced.
- [ ] No API Gateway traffic switch was introduced.
- [ ] API Gateway public LPR reads remain on `analytics.*` compatibility
      commands unless an approved ADR exists.
- [ ] Native `lpr.*` handlers remain private and non-authoritative until
      runtime traffic switch and DB migration are explicitly approved.
- [ ] Analytics, Operations Ledger, LPR, Alerts, Reports, Topology, and
      Forensics ownership remains compatible with current runtime boundaries.
- [ ] Any owner-service delegation changes are additive and covered by contract
      tests.
- [ ] Any unavoidable boundary change has a written ADR before code.

## Data And Schema

- [ ] No DB migration was added without coordinator approval.
- [ ] No new index or unique constraint was added without an ADR or explicit
      coordinator approval.
- [ ] New fields are optional and backward-compatible.
- [ ] Existing payload fields remain readable.
- [ ] New event envelope fields are additive.
- [ ] Idempotency keys remain tenant-scoped.
- [ ] Dead-letter payloads redact sensitive fields.

## Tenant And Permissions

- [ ] Every new read path is tenant-scoped.
- [ ] Every new write path is tenant-scoped.
- [ ] Every new operator action is permission-gated.
- [ ] Visit decision writes do not bypass LPR policy permissions.
- [ ] `Also update plate policy` is visible only to users with
      `lpr.policies.write`.
- [ ] Forensics callback routes keep service-client and expected-purpose checks.
- [ ] Tests cover cross-tenant denial for new surfaces.

## Product Semantics

- [ ] Alert taxonomy remains separate from alert provenance.
- [ ] AI-rule provenance includes camera/rule/geometry/calibration/criteria
      details where available.
- [ ] Queue breach count is derived from accepted alert/measurement data, not
      hardcoded UI state.
- [ ] One-time LPR visit decisions do not mutate global vehicle policy.
- [ ] Global vehicle policy changes remain explicit admin or privileged actions.
- [ ] Ledger decisions record actor, time, decision, reason, and evidence
      context where available.
- [ ] Forensics UI does not claim AI execution when processor is disabled.

## Runtime Safety

- [ ] No production config was changed.
- [ ] No live data was mutated.
- [ ] No DNS, Secret Manager, Terraform, Helm production values, or GCP runtime
      changes were made unless explicitly requested.
- [ ] Local and mocked tests do not send real provider, webhook, report,
      WhatsApp, or forensics processor traffic.
- [ ] Live canary evidence remains explicitly external/operator-supplied.

## Required Test Classes

- [ ] Focused unit tests for changed helpers/contracts.
- [ ] API/controller tests for new DTOs or route behavior.
- [ ] Web tests for new UI state and permission visibility.
- [ ] Idempotency tests for event ingestion.
- [ ] Dead-letter tests for malformed event envelopes.
- [ ] E2E/UAT tests for business chains when all upstream slices exist.
- [ ] `git diff --check` passes.

## Merge Gate

Do not merge if any answer is true:

- [ ] A public route changed name.
- [ ] A production config changed.
- [ ] A live system was mutated.
- [ ] A DB migration or index was added without approval.
- [ ] A one-time LPR decision can silently change global policy.
- [ ] An alert export loses provenance needed by the UI.
- [ ] Ledger can create duplicate exceptions for the same replayed event.
- [ ] Forensics UI claims processor work while processor is disabled.
- [ ] New behavior lacks tenant or permission coverage.
