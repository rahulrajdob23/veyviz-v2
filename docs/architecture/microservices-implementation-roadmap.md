# Microservices Implementation Roadmap

Phase 0 is a baseline-only phase. It records the current architecture, service boundaries, contract surfaces, and extraction gates without changing runtime behavior, database state, routes, manifests, traffic, DNS, secrets, or tenant-scoping logic.

## Phase 0 Status

- Status: implemented as documentation and inventory tooling only.
- Runtime impact: none.
- Database impact: none.
- External AI impact: none.
- Multi-tenancy impact: none.
- Canonical generated inventory: `artifacts/architecture/latest/architecture-inventory.json` and `artifacts/architecture/latest/architecture-inventory.md`.
- Inventory command: `pnpm run architecture:inventory`.

## Current Diagnosis

The platform is already deployed as multiple packages, but several packages still carry broad domain ownership:

- `api-gateway` is the public entry point and already supports route groups through `API_GATEWAY_ROUTE_GROUPS`, but its `core`, `topology`, `analytics`, and companion bundles still wire many user, device, service-client, media, IAM, and domain APIs in one process.
- `analytics` owns analytics, LPR/LNPR, AI-rule measurement ingest, and operations-ledger command handlers and models.
- `topology` owns inventory, live state, device identity, service-client certificate authority flows, IAM, policy audit, legal acceptance, runtime configuration refresh state, topology sync, integration subscriptions, and Redis publisher access.
- Internal service calls are still centered on Nest TCP message names and gateway `send()` calls.
- Several services still have shared Mongo URI/database defaults.
- Some internal clients still have unsafe fallback host/port behavior that must be removed before services are treated as independently deployable production boundaries.
- Several Kubernetes and Compose probes are TCP-level only and do not yet prove domain readiness.

The current platform is multi-tenant and must stay that way. Every future boundary extraction must preserve tenant identity propagation, authenticated principal scoping, tenant catalog behavior, service-client identity partitioning, and tenant-filtered data access.

## Target Shape

The target architecture is a set of deployable domain services behind a stable public API gateway:

- `api-gateway` remains the public HTTP, WebSocket, auth, and machine-ingress front door.
- Domain services own their command handlers, data access, migrations, and readiness signals.
- Internal service communication uses typed contracts that carry tenant context explicitly.
- External AI and connector contracts stay stable through public mTLS, authenticated HTTP, and private Redis interfaces.
- Tenant context is part of every internal request envelope, event envelope, persistence filter, cache key, and authorization decision.
- Shared infrastructure is configuration-driven so a service can move from shared cluster/database to dedicated cluster/database without changing public contracts.

## Phased Roadmap

### Phase 0: Architecture Baseline And Guardrails

Deliverables:

- Generate the current service and command inventory.
- Document current boundaries and known drifts.
- Document protected external contracts.
- Document the staged roadmap and acceptance gates.

Acceptance gates:

- Inventory generation is deterministic enough for review.
- No runtime code changes.
- No database migrations.
- No public route changes.
- No service-client, connector, Redis, or AI contract changes.

### Phase 1: Internal Contract Envelope

Phase 1 starts with non-breaking endpoint hardening before the broader internal contract envelope work. The first accepted Phase 1 component removes unsafe `ALERTS_HOST` and `ALERTS_PORT` fallback usage outside the alerts service, adds an architecture guardrail, and keeps all public behavior unchanged.

Acceptance gates:

- `services/alerts/src/main.ts` remains the only allowed listener-side use of `ALERTS_HOST` or `ALERTS_PORT`.
- No file outside `services/alerts` uses `ALERTS_HOST` or `ALERTS_PORT` as an internal fallback.
- `pnpm run architecture:guardrails` passes with zero unsafe env fallback findings.
- Tenant, realm, service-client, connector, camera, agent, zone, cell, Redis stream, mTLS ingest, and public route semantics are unchanged.
- Shared Mongo findings, loose payload types, TCP-only health checks, direct gateway sends, and service extraction remain later phases.

The broader internal contract envelope still remains in Phase 1/Phase 2 follow-up work. That later work must include authenticated tenant context, realm context where available, caller identity, correlation ID, and idempotency metadata where the target command mutates state.

### Phase 2: Gateway Client Hardening

Replace direct ad hoc `send()` usage with typed internal clients per service boundary. Remove unsafe internal host/port fallbacks.

Acceptance gates:

- Service host and port configuration is explicit in production profiles.
- Gateway client errors are mapped consistently.
- Tenant context is passed by typed client helpers.
- Existing public routes keep the same request and response shapes.

### Phase 3: Readiness And Runtime Health

Promote service readiness from TCP reachability to domain health.

Acceptance gates:

- Every extracted service exposes health that proves required dependencies are reachable and configured.
- Kubernetes probes check meaningful service readiness where feasible.
- Runtime smoke checks distinguish gateway liveness, downstream availability, and tenant-scoped authorization failures.

### Phase 4: Data Ownership Preparation

Make service data ownership explicit while leaving the first production move conservative.

Acceptance gates:

- Each service has a documented owned model list.
- Each service has a configurable Mongo database name and user.
- Shared database fallback is removed from production profiles after compatibility verification.
- Cross-service reads are routed through contracts or documented read-model projections.

### Phase 5: Topology Boundary Split

Split the broad topology domain into smaller owned boundaries without changing public gateway routes.

Candidate boundaries:

- Inventory: agents, cameras, sites, zones, polygons, features, live topology reads.
- Device identity: connector devices, bootstrap tokens, device certificates, device mappings.
- Service-client identity: AI/service-client registry, bootstrap tokens, service-client certificates.
- IAM and policy audit: roles, permissions, bindings, revocations, audit records.
- Legal and compliance state: legal documents and tenant acceptance.
- Runtime topology sync: topology snapshots, deltas, subscriptions, publisher access.

Acceptance gates:

- Tenant scoping remains enforced for all inventory, IAM, device, and service-client operations.
- Connector device certificates cannot be reused as AI service-client certificates.
- Service-client certificate subjects remain partitioned by tenant and service-client ID.
- Existing external topology sync endpoints remain stable.

### Phase 6: Analytics Boundary Split

Split analytics into domain-aligned services while keeping public analytics routes stable.

Candidate boundaries:

- Occupancy and traffic analytics.
- LPR/LNPR.
- Operations ledger.
- AI-rule measurement ingest and validation bridge.

Acceptance gates:

- Existing Redis stream names and legacy aliases stay compatible.
- Existing analytics and LPR HTTP routes keep the same shape.
- Operations-ledger tenant catalog behavior remains unchanged.
- Tenant-scoped analytics reads cannot cross tenant boundaries.

### Phase 7: Event Backbone

Introduce an internal event backbone for cross-service events after typed RPC and data boundaries are proven.

Acceptance gates:

- External Redis and mTLS contracts remain stable.
- Internal events carry tenant context, correlation ID, schema version, and idempotency key.
- Producers use outbox-style durability for critical domain events.
- Consumers have retry and dead-letter behavior.

### Phase 8: Database Isolation

Move from shared database defaults toward service-owned databases.

Default production strategy:

- Use one Mongo cluster with logical database and least-privilege user per service as the first isolation step.
- Keep tenant filters in each service even after data ownership is separated.
- Add per-service migration and backup/restore runbooks before moving any production data.

Future expansion:

- Allow dedicated service or domain clusters through configuration and infrastructure modules.
- Make the database endpoint, database name, user, and secret references service-specific.
- Keep the application contract unchanged when a service moves from logical isolation to physical cluster isolation.

Acceptance gates:

- No production data move happens without backup, restore rehearsal, rollback plan, and tenant-scoped verification.
- Cross-service data reads are either removed, converted to service APIs, or backed by explicit read models.

### Phase 9: Service Mesh Evaluation

Evaluate a mesh only after service contracts, readiness, observability, and data ownership are stable.

Acceptance gates:

- Mesh adoption must not be required to make basic service boundaries correct.
- Any mesh identity must complement, not replace, existing application tenant and service-client authorization.
- Rollout can be scoped to non-public internal traffic first.

### Phase 10: Production Cutover And Decomposition Closure

Complete production hardening, monitoring, rollback, and audit signoff.

Acceptance gates:

- Runtime smoke, auth entry, protected-route matrix, and tenant isolation tests pass.
- Each service has ownership documentation, health checks, dashboards, and rollback instructions.
- External AI and connector compatibility tests pass without client changes.
- Production deployment uses the narrowest safe rollout.

## Internal Messaging Strategy

Nest TCP remains the current internal transport during Phase 0. Future work should introduce typed contracts first, then consider NATS JetStream for internal asynchronous events.

NATS JetStream is a future internal backbone candidate for:

- durable domain events;
- replayable integration events;
- dead-letter queues;
- fan-out between extracted services;
- event-driven read-model updates.

NATS is not a replacement for existing external contracts. The public machine-ingress HTTP/mTLS contract and private Redis streams used by external AI and connector systems must remain stable unless the engineering team explicitly approves a versioned migration.

## Data Strategy

The safest default path is logical database isolation first:

- one logical Mongo database per service;
- one least-privilege Mongo user per service;
- one migration path per service;
- explicit production configuration for database name and credential secret;
- no shared database fallback in production once cutover gates pass.

Dedicated clusters remain a later infrastructure option for high-volume or compliance-sensitive domains. Application code should be written so database endpoint, database name, credentials, TLS configuration, and backup policy are runtime configuration, not hard-coded architecture assumptions.

## Multi-Tenant Gates

Every phase must prove:

- authenticated tenant context is passed into internal service calls;
- tenant-scoped filters remain present on reads and writes;
- cross-tenant access tests fail closed;
- tenant catalog changes remain the source for enabled tenant/menu/capability behavior;
- cache keys, Redis keys, event subjects, and outbox records include tenant identity where tenant data is present;
- service-client and connector identity cannot be used outside its tenant.

## Rollback Gates

Every runtime phase after Phase 0 must include:

- the exact services changed;
- the exact feature flags or configuration toggles changed;
- the data migration state, if any;
- the command to redeploy the previous image or disable the new path;
- a verification command proving the old path still works or the rollback succeeded.
