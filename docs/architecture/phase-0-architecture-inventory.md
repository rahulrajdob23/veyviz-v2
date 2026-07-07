# Phase 0 Architecture Inventory

Phase 0 creates read-only evidence for the Veyviz architecture rework. It does not change runtime behavior, deployment manifests, public API routes, external ingest contracts, database schemas, tenant scoping, service-client authorization, Redis contracts, mTLS enrollment, connector flows, watchlist behavior, topology contracts, LPR/LNPR behavior, or forensics behavior.

Run the inventory with:

```powershell
pnpm run architecture:inventory
```

The command writes:

- `artifacts/architecture/latest/architecture-inventory.json`
- `artifacts/architecture/latest/architecture-inventory.md`

## Guardrail Scope

Every later extraction phase must preserve tenant context as a first-class input and output. No internal service boundary may infer a tenant from global state when the caller already has a tenant-scoped request. Every data read, data write, cache key, Redis stream, service-client lookup, watchlist policy, topology query, LPR/LNPR event, forensics search, connector publish ticket, and external AI measurement path must remain tenant-scoped.

External AI and service-client ingest contracts remain stable. Phase 0 intentionally does not rename endpoints, alter mTLS requirements, change bootstrap bundles, change Redis topic semantics, alter criteria hashes, or weaken scoped service-client identity checks.

## Inventory Coverage

The generated inventory records:

- workspace services and whether they expose a package, Dockerfile, and `src/main.*` entry point;
- Nest `@MessagePattern({ cmd })` commands under `services/**`;
- direct API Gateway `client.send({ cmd })` calls;
- legacy `ALERTS_HOST` and `ALERTS_PORT` fallback references outside the alerts service;
- shared Mongo defaults that still point at `mongodb://mongo:27017/veyviz` or `MONGO_DB=veyviz`;
- loose `@Payload() payload: any` and `Record<string, unknown>` handlers;
- TCP-only readiness/liveness checks in YAML;
- presence and tenant/security keyword coverage for external contract docs.

## Non-Goals

Phase 0 does not fix coupling. It only makes coupling visible before the rework begins. Service-specific configuration validation, typed internal contracts, tenant-carrying payload types, and application-level health checks belong to later phases after the audit thread accepts this baseline.

## Phase 1 Update

Phase 1A removed the unsafe `ALERTS_HOST` and `ALERTS_PORT` fallback pattern outside `services/alerts`. The change is non-breaking because GKE service config already provides service-specific listen variables and the VM Compose profile now provides explicit downstream service variables for analytics.

Phase 1B installs `docs/gke-ai-service-integration-bible.md` as the canonical GKE operating guide for multitenant AI runtime partitioning, tenant/cell operations, endpoint grounding, onboarding, removal, and service-client behavior. `pnpm run architecture:guardrails` now fails if any required external contract document is missing or if the GKE Bible stops covering tenant, service-client, Redis, and mTLS concepts.

Phase 1 does not change public routes, external AI/service-client contracts, Redis stream names, database wiring, tenant semantics, service extraction boundaries, or deployment state. Shared Mongo defaults, loose payload types, TCP-only health checks, direct gateway sends, and service extraction remain future-phase work.

## Review Notes

Inventory counts are evidence, not architecture approval. Reviewers should treat every finding as a migration prompt and confirm each later fix keeps tenant, cell, scoped service-client, and mTLS assumptions intact.
