# External Contract Protection

This document defines the public and private integration contracts that must remain stable while internal service boundaries are extracted.

## Phase 0 Contract Status

Phase 0 does not change external behavior:

- no public route changes;
- no Redis stream changes;
- no service-client certificate changes;
- no connector certificate changes;
- no tenant catalog changes;
- no database changes;
- no deployment or traffic changes.

## Phase 1 Contract Status

Phase 1A removed only unsafe internal `ALERTS_HOST` and `ALERTS_PORT` fallback usage outside the alerts service.

Phase 1B installs `docs/gke-ai-service-integration-bible.md` as the required GKE operating guide for multitenant AI, cell, endpoint, and service-client behavior. The guardrail command now fails if the required external contract docs are missing or if the GKE Bible stops covering tenant, service-client, Redis, and mTLS concepts.

Phase 1 does not change public routes, mTLS ingest routes, service-client bootstrap or rotation, connector device identity, Redis stream names, payload aliases, tenant catalog behavior, database wiring, deployment state, or external AI behavior.

## Phase 2A Contract Status

Phase 2A adds internal contract and RPC chassis scaffolding only. It does not change public routes, mTLS ingest routes, service-client bootstrap or rotation, connector device identity, Redis stream names, payload aliases, tenant catalog behavior, database wiring, deployment state, or external AI behavior.

The generated internal command catalog is an inventory artifact for future tenant-preserving migration work. External AI and connector clients must continue using documented public machine-ingress and private Redis contracts, not internal Nest TCP commands or service DNS names.

## Phase 2B Contract Status

Phase 2B does not change external AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts, recordings, or forensics contracts. It only adds an internal adapter for future gateway-to-service calls.

## Phase 2C Contract Status

Phase 2C changes one internal gateway-to-alerts read call only. External AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, and forensics contracts remain unchanged.

## Phase 2D Contract Status

Phase 2D changes one internal gateway-to-reports read call only. External AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, and forensics contracts remain unchanged.

## Phase 3A Database Authority Boundary

Phase 3A changes no external contract. Database authority catalog work is internal architecture scaffolding. External AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, and forensics contracts remain unchanged.

## Phase 3B Database Config Schema Boundary

Phase 3B changes no external contract. Service-specific database environment schema work is internal architecture scaffolding only. It is not imported by runtime services and does not change public routes, mTLS ingress, service-client bootstrap or rotation, connector identity, Redis stream names, payload aliases, tenant catalog behavior, database wiring, deployment state, or external AI behavior.

## Phase 3C Contract Status

Phase 3C changes no external contract. Generated DB env examples are internal architecture references only. External AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, and forensics contracts remain unchanged.

## Phase 4A-C Contract Status

Phase 4A-C adds runtime health readiness source for `reports` and `api-gateway` only. `api-gateway` exposes `/health/live`, `/health/ready`, and `/health/deep`, while preserving the existing `/api/health` compatibility route. `reports` exposes internal TCP handlers for `health.live`, `health.ready`, and `health.deep`.

These health responses use the shared `@veyviz/contracts` `HealthResponse` shape and include tenant-safety and external-contract-safety blocks with false exposure fields. They do not expose tenant payloads, service-client secrets, Redis credentials, mTLS material, internal tokens, certificates, bootstrap material, Mongo URIs, or private connection strings.

External AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, and forensics contracts remain unchanged. External AI services still must not call internal Nest TCP services directly.

## Phase 4A-F Contract Status

Phase 4A-F is read-only QA evidence. It confirms the existing health endpoints and internal TCP health commands remain healthy after approved probe work. It does not expose internal TCP services as an external contract and does not change external AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, or forensics contracts.

The internal TCP checks are kubelet/container health validation only. External AI services must continue using documented machine-ingress and private Redis contracts.

## Phase 4A-Y Contract Status

Phase 4A-Y closes the health/readiness track without changing any external contract. It confirms that health/probe work remains an internal QA Kubernetes concern and does not create a public or external-to-internal TCP integration path.

External AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, and forensics contracts remain unchanged. Public QA ingress and production promotion require separate explicit approval.

## Phase 4B-A Non-Regression Status

Phase 4B-A records external-contract non-regression for the QA handoff pack. External AI, connector, service-client, mTLS, API Gateway, and tenant authorization semantics remain unchanged; internal TCP health remains non-public; and public ingress, NATS, service mesh, CQRS, observability, DB expansion, cleanup, and production promotion remain deferred.

## Phase 5A Contract Status

Phase 5A changes no external contract. It adds recordings source-level DB opt-in resolution only, preserves the default shared Mongo fallback path, and does not change API Gateway routes, external AI, connector, service-client, mTLS, Redis, public ingress, tenant authorization, or machine-ingress behavior.

## Phase 5B Contract Status

Phase 5B changes no external contract. It validates recordings DB opt-in in internal QA only and does not change API Gateway routes, external AI, connector, service-client, mTLS, Redis, public ingress, tenant authorization, machine-ingress behavior, NATS, service mesh, CQRS, or observability.

## Phase 5G Contract Status

Phase 5G changes no external contract. It closes the reports plus recordings DB opt-in track and holds further expansion. No public route, API Gateway route, external AI path, connector path, service-client flow, mTLS behavior, Redis stream, public ingress, tenant authorization rule, production config, NATS, service mesh, CQRS, or observability implementation changed.

External clients must continue using the documented public machine-ingress and private Redis contracts. Internal DB opt-in status remains an implementation boundary, not an external integration contract.

## Phase 8Z Contract Status

Phase 8Z changes no external contract. It records the final no-go status after Phase 8B through 8I and confirms that production promotion is not approved. External AI, connector, service-client, mTLS, Redis, watchlist, topology, LPR, alerts ingest, recordings ingest, reports, forensics, and public API Gateway contracts remain unchanged.

NATS expansion, JetStream, CQRS, Saga, read-model work, public ingress, and production config changes remain unapproved. External AI and service-client non-regression still require execution evidence before production promotion.

## Phase 6A Contract Status

Phase 6A changes no external contract. It defines observability planning rules only and does not add telemetry instrumentation, OpenTelemetry runtime dependencies, collectors, exporters, sidecars, agents, NATS, CQRS, sagas, read models, service mesh, public ingress, or production configuration.

Future observability must remain internal and tenant-safe. External AI, connector, service-client, mTLS, Redis, topology sync, watchlist sync, alerts ingest, recordings ingest, reports, forensics, and public API Gateway contracts remain unchanged.

## Protected Contract Surfaces

### Public Authenticated HTTP

Browser and operator APIs continue to enter through `api-gateway`. Public route shapes, auth expectations, response shapes, and tenant scoping must stay compatible while internals move behind typed clients or extracted services.

### Public Machine-Ingress mTLS

External connector and AI write paths continue to use the documented machine-ingress endpoints for:

- bootstrap and certificate rotation;
- alert ingest;
- recording ingest;
- watchlist snapshot and delta sync;
- topology snapshot and delta sync;
- forensics callbacks;
- AI-rule measurement validation or ingest flows where currently exposed.

Internal services must not be exposed directly to external AI or connector clients. External clients should not call Nest TCP ports or service DNS names.

### Required External Documentation

The external contract documentation set is now a Phase 1 guardrail:

- `docs/gke-ai-service-integration-bible.md` is required and is the GKE operating guide for multitenant AI runtime partitioning, tenant/cell operations, endpoint grounding, onboarding, removal, and service-client behavior.
- `docs/external-service-ingest-spec.md` remains the normative reusable request/response and delivery contract.
- `docs/ai-service-hub-integration-manual.md` remains the AI service integration manual and must point readers to the GKE Bible before live GKE assumptions are made.
- `docs/external-service-ingest-guide.md` remains the environment-specific runbook and validation history; historical `app.example.test` values are examples, not current GKE truth.
- `docs/premium-shared-tenant-catalog.md` remains the tenant catalog guide for menu, capability, and runtime behavior.

Future phases must preserve these external contracts unless a later phase explicitly owns a backward-compatible, versioned migration.

### Service-Client Identity

Service-client certificates are tenant-scoped identities. The documented subject form includes tenant identity and service-client identity. Future code must preserve those identity properties even if certificate issuing, registry storage, or validation moves out of the current topology service.

Required invariants:

- a service-client identity belongs to exactly one tenant context;
- a service-client certificate cannot be used outside its tenant context;
- a connector device certificate cannot be reused as an AI service-client certificate;
- rotation preserves the service-client identity and tenant partition;
- revocation is checked by tenant and service-client identity.

### Connector Device Identity

Connector devices use their own bootstrap, enrollment, certificate, mapping, and rotation flows. Future extraction must keep device identity separate from service-client identity.

Required invariants:

- a device identity belongs to exactly one tenant context;
- device mappings remain tenant-scoped;
- device certificates are not accepted as service-client credentials;
- service-client certificates are not accepted as connector device credentials.

### Private Redis Streams

External AI and connector integrations rely on documented private Redis stream names and aliases. Future internal event work must not remove or rename these streams without a versioned migration:

- `img:stream`
- `analytics:perimeter`
- `analytics:footfall`
- `analytics:lnpr` as a legacy compatibility surface where currently documented

Internal NATS or another event backbone can be added later, but it must bridge from or to the stable external Redis contract until clients are migrated through an explicitly approved versioned contract.

### Watchlist Sync

Watchlist snapshot and delta behavior must remain stable:

- snapshot APIs continue to provide a complete tenant-scoped view;
- delta APIs continue to support cursor-based incremental sync;
- client recovery semantics stay compatible when a cursor is expired or invalid;
- watchlist policy and sync configuration stay tenant-scoped.

### Topology Sync

Topology snapshot and delta behavior must remain stable:

- snapshots and changes remain tenant-scoped;
- agent, camera, site, zone, polygon, feature, and mapping data remains scoped to the authenticated tenant;
- topology sync event ordering and cursor semantics remain compatible with existing clients.

### Premium Shared Tenant Catalog

The premium shared tenant catalog remains the source of truth for tenant menus, capabilities, reporting config, operations-ledger config, route groups, and enabled runtime behavior. Extraction work must not hard-code tenant names or fork behavior outside the catalog-derived configuration.

## Tenant Context Rules

Every future internal contract must carry tenant context as trusted metadata derived from authentication, not as an arbitrary body field.

Rules:

- internal calls include tenant ID or equivalent authenticated tenant context;
- realm or tenant realm context is preserved where current code depends on it;
- caller identity and service-client identity are carried separately;
- body tenant hints are rejected or ignored when they conflict with authenticated context;
- tenant-scoped reads include tenant filters;
- tenant-scoped writes stamp or validate tenant ownership;
- cache keys, Redis keys, event subjects, and outbox rows include tenant identity when tenant data is present;
- background workers that operate across tenants must enumerate tenants from approved catalog or configuration sources.

## Internal Extraction Rules

When moving a handler, model, or database collection to a new service:

- preserve the public gateway route and response shape;
- preserve current auth guards and tenant filters;
- preserve service-client and connector identity validation;
- add compatibility adapters before changing transport;
- keep old command names available until gateway callers are migrated;
- record the migration in the boundary inventory;
- add tests for cross-tenant rejection and same-tenant success.

## Negative Tests Required Before Runtime Cutover

Every runtime phase after Phase 0 should include negative tests for:

- authenticated user from tenant A cannot read tenant B cameras, sites, zones, alerts, recordings, reports, LPR data, watchlist entries, or operations-ledger data;
- service-client from tenant A cannot ingest alerts, recordings, callbacks, watchlist deltas, topology deltas, or AI-rule measurements for tenant B;
- connector device from tenant A cannot publish or rotate identity for tenant B;
- revoked service-client certificate cannot access write endpoints;
- revoked connector device certificate cannot access connector endpoints;
- request body tenant mismatch does not override authenticated tenant context;
- missing tenant context fails closed for tenant-scoped operations;
- cache/event/read-model data is partitioned by tenant.

## Compatibility Tests Required Before Runtime Cutover

Every runtime phase after Phase 0 should include compatibility tests for:

- public machine-ingress alert ingest;
- public machine-ingress recording ingest;
- forensics callback ingest;
- watchlist snapshot and delta sync;
- topology snapshot and delta sync;
- Redis stream consumption for documented streams and legacy aliases;
- browser auth entry;
- protected-route matrix;
- tenant catalog derived menu and capability behavior.

## Phase 3D Contract Status

Phase 3D changes no external contract. It adds an opt-in reports-service DB resolver only. External AI, service-client, connector, Redis, mTLS, watchlist, topology, LPR, alerts ingest, recordings ingest, report generation, and forensics contracts remain unchanged.

## Phase 3E Contract Status

Phase 3E changes no external contract. It adds tests and non-production validation references for the reports DB opt-in path only.

## Phase 3F Contract Status

Phase 3F changes no external contract. It adds a non-production-only reports DB opt-in overlay scaffold.

## Phase 3G Contract Status

Phase 3G changes no external contract. It adds a manual non-production validation runbook, compatibility runbook path, evidence templates, and checker guardrails for the reports DB opt-in overlay. It does not apply the overlay, deploy anything, change service source, change public routes, change mTLS ingress, change service-client bootstrap or rotation, change connector identity, change Redis stream names, change payload aliases, change tenant catalog behavior, change production database wiring, or introduce NATS/service mesh behavior.

## Phase 3H Contract Status

Phase 3H changes no external contract. It blocks DB opt-in expansion until manual non-production reports validation evidence exists.

## Phase 3I Contract Status

Phase 3I changes no external contract. It only inventories the QA GCP project and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3J Contract Status

Phase 3J changes no external contract. It creates a QA provisioning plan only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-A Contract Status

Phase 3K-A changes no external contract. It only enables the Cloud Resource Manager API in QA if missing and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-B Contract Status

Phase 3K-B changes no external contract. It creates only the QA Docker image repository and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-C Contract Status

Phase 3K-C changes no external contract. It creates an identity plan only and leaves AI, service-client, mTLS, Redis, internal RPC, tenant authorization, and runtime multi-tenancy behavior unchanged.

## Phase 3K-D Contract Status

Phase 3K-D changes no external contract. It creates QA Google service account identities only and leaves AI, service-client, mTLS, Redis, internal RPC, tenant authorization, and runtime multi-tenancy behavior unchanged.

## Phase 3K-E Contract Status

Phase 3K-E changes no external contract. It creates QA secret metadata only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-F Contract Status

Phase 3K-F changes no external contract. It plans secret access IAM only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-Y Contract Status

Phase 3K-Y-STD changes no external contract. It closes the Phase 3 QA runtime foundation as an internal-only evidence and checker gate. External AI services must still send facts through approved contracts and must not call internal Nest TCP services directly. mTLS machine ingest, Redis private writer contracts, service-client bootstrap, connector identity, topology/watchlist sync, and tenant partitioning remain unchanged.

## Phase 3K-G Contract Status

Phase 3K-G changes no external contract. It applies QA Secret Manager IAM bindings only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-H-PLAN Contract Status

Phase 3K-H-PLAN changes no external contract. It plans QA networking only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-I-PLAN Contract Status

Phase 3K-I-PLAN changes no external contract. It plans QA GKE only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-J Contract Status

Phase 3K-J changes no external contract. It creates QA VPC/subnet resources only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-K-PLAN Contract Status

Phase 3K-K-PLAN changes no external contract. It plans the QA reports DB connection only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-L-PLAN Contract Status

Phase 3K-L-PLAN changes no external contract. It plans QA image naming and tagging only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-M-PLAN Contract Status

Phase 3K-M-PLAN changes no external contract. It creates a secret-value operator runbook only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-N-PLAN Contract Status

Phase 3K-N-PLAN changes no external contract. It plans QA Kubernetes identity only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-O-PLAN Contract Status

Phase 3K-O-PLAN changes no external contract. It plans the QA GKE node service account only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-P Contract Status

Phase 3K-P changes no external contract. It creates the QA GKE node service account only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-Q Contract Status

Phase 3K-Q changes no external contract. It grants minimal QA GKE node IAM only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-S-PLAN Contract Status

Phase 3K-S-PLAN changes no external contract. It creates a final QA GKE creation gate only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-T-PLAN Contract Status

Phase 3K-T-PLAN changes no external contract. It resolves a QA GKE command plan only and leaves AI/service-client/mTLS/Redis contracts unchanged.

## Phase 3K-U-STD Contract Status

Phase 3K-U-STD changes no external contract. It creates QA Standard GKE bootstrap infrastructure and pushes QA images only. No public route, Redis stream name, mTLS route, service-client flow, connector flow, internal RPC contract, tenant authorization rule, NATS adoption, or service mesh adoption changed.

## Phase 3K-V-STD Contract Status

Phase 3K-V-STD changes no external contract. It deploys internal-only QA runtime smoke workloads behind ClusterIP Services only. No public Ingress, LoadBalancer, NodePort, public route, Redis stream, mTLS route, external AI path, service-client flow, connector flow, NATS adoption, or service mesh adoption changed.

## Phase 3K-W-STD Contract Status

Phase 3K-W-STD added QA-only internal authenticated smoke coverage for reports. It did not expose public ingress, change production config, change service source, or change external contracts. No public Ingress, LoadBalancer, NodePort, public route, Redis stream, mTLS route, external AI path, service-client flow, connector flow, NATS adoption, service mesh adoption, or tenant authorization rule changed.

## Phase 3K-X-STD Contract Status

Phase 3K-X-STD changes no external contract. It collects QA runtime validation evidence and records an internal-only ingress decision. No public Ingress, LoadBalancer, NodePort, public route, Redis stream, mTLS route, external AI path, service-client flow, connector flow, internal RPC contract, NATS adoption, service mesh adoption, or tenant authorization rule changed.

## Phase 4A-A Contract Status

Phase 4A-A changes no external contract. It defines future health/readiness guardrails only and leaves AI/service-client/mTLS/Redis contracts unchanged. External AI services still must not call internal Nest TCP services directly, and readiness checks must not expose service-client certificates, bootstrap tokens, Redis credentials, mTLS material, or internal tokens.

## Phase 4A-B Contract Status

Phase 4A-B changes no external contract. It adds shared health contract types only and requires every future `HealthResponse` to include external contract safety fields proving external contracts remain unchanged and service-client secrets, Redis credentials, mTLS material, and internal tokens are not exposed. External AI services still must not call internal Nest TCP services directly.

## Phase 6D Contract Status

Phase 6D changes no external contract. It validates reports observability evidence in QA using read-only inspection only. It adds no public route, API Gateway route, connector route, external AI contract, service-client flow, mTLS behavior, Redis contract, NATS contract, service mesh contract, CQRS/Saga contract, Ingress, LoadBalancer, NodePort, DNS, TLS, collector, exporter, sidecar, agent, or global observability rollout.

## Phase 6E Contract Status

Phase 6E changes no external contract. It is an observability expansion decision gate only and approves `api-gateway` as the next future service for separate implementation. It adds no API Gateway route, public route, connector route, external AI contract, service-client flow, mTLS behavior, Redis contract, internal TCP contract, NATS contract, service mesh contract, CQRS/Saga contract, Ingress, LoadBalancer, NodePort, DNS, TLS, collector, exporter, sidecar, agent, or global observability rollout.

Future API Gateway observability must remain internal and tenant-safe. It must not expose internal Nest TCP services, service DNS names, private connection metadata, tenant payloads, credentials, or telemetry backends as external integration contracts.

## Phase 6G Contract Status

Phase 6G changes no external contract. It validates API Gateway observability metadata in QA using read-only inspection only. It adds no API Gateway route, public route, connector route, external AI contract, service-client flow, mTLS behavior, Redis contract, internal TCP contract, NATS contract, service mesh contract, CQRS/Saga contract, Ingress, LoadBalancer, NodePort, DNS, TLS, collector, exporter, sidecar, agent, runtime instrumentation, or global observability rollout.

The observed metadata remains internal evidence and does not create an external telemetry endpoint or external-to-internal integration path.

## Phase 6H Contract Status

Phase 6H changes no external contract. It decides that approved reports plus API Gateway observability evidence is sufficient to begin a NATS eventing evaluation and architecture-planning phase, but it does not approve or implement NATS.

No public route, connector route, external AI contract, service-client flow, mTLS behavior, Redis stream, internal TCP contract, NATS contract, JetStream resource, service mesh contract, CQRS/Saga contract, Ingress, LoadBalancer, NodePort, DNS, TLS, collector, exporter, sidecar, agent, runtime instrumentation, or global observability rollout changed.

Future NATS work must preserve documented machine-ingress and Redis compatibility contracts unless a separately approved, versioned migration changes them.

## Phase 6I Contract Status

Phase 6I changes no external contract. It creates an internal QA NATS eventing architecture plan only and does not create public routes, connector routes, external AI contracts, service-client flows, mTLS behavior, Redis stream changes, internal TCP contracts, NATS runtime contracts, JetStream resources, service mesh contracts, CQRS/Saga contracts, Ingress, LoadBalancer, NodePort, DNS, TLS, collectors, exporters, sidecars, agents, runtime instrumentation, or global observability rollout.

The planned internal subjects must remain implementation details unless a separately approved versioned migration exposes or bridges them. Existing public machine-ingress and Redis compatibility contracts remain authoritative.

## Phase 6J Contract Status

Phase 6J changes no external contract. It approves only the boundary for a future QA-only Core NATS reports publish-only pilot and does not implement NATS, JetStream, runtime publishers, runtime consumers, Redis bridges, outbox behavior, service mesh, CQRS, sagas, read models, public routes, connector routes, external AI contracts, service-client flows, mTLS behavior, Redis stream changes, Ingress, LoadBalancer, NodePort, DNS, TLS, or production promotion.

The future pilot subjects must remain internal QA implementation details. Existing public machine-ingress, service-client, connector, mTLS, and Redis compatibility contracts remain authoritative and unchanged.

## Phase 6K Contract Status

Phase 6K changes no external contract. It implements reports-only Core NATS publish-only source code behind disabled-by-default QA gates and does not deploy it, create a broker, expose subjects publicly, or change public API Gateway routes, connector routes, external AI contracts, service-client flows, mTLS behavior, Redis stream names, production config, deployment manifests, Ingress, LoadBalancer, NodePort, DNS, TLS, or production promotion.

The implemented subjects remain internal QA implementation details:

- `qa.tenant.<tenantId>.reports.report-generated.v1`
- `qa.tenant.<tenantId>.reports.report-failed.v1`

The publisher emits metadata-only envelopes and does not create runtime consumers, request/reply flows, external subscription contracts, JetStream resources, outbox behavior, Redis bridges, service mesh behavior, CQRS, sagas, or read models. Existing public machine-ingress, service-client, connector, mTLS, and Redis compatibility contracts remain authoritative and unchanged.

## Phase 6L Contract Status

Phase 6L validates the reports-only Core NATS publish pilot in QA, but it does not create any external integration contract. The subject `qa.tenant.qa-nats-smoke.reports.report-generated.v1` is internal QA runtime evidence only. API Gateway public routes, connector routes, external AI contracts, service-client flows, mTLS behavior, Redis stream names, production config, deployment manifests, Ingress, LoadBalancer, NodePort, DNS, TLS, and production promotion remain unchanged.

No runtime consumer, request/reply contract, JetStream resource, durable stream, outbox behavior, Redis bridge, service mesh behavior, CQRS, saga, or read model is introduced. Existing public machine-ingress, service-client, connector, mTLS, and Redis compatibility contracts remain authoritative and unchanged.

## Phase 6M Contract Status

Phase 6M changes no external contract. It decides that JetStream is not required yet after the Phase 6L reports publish-only Core NATS pilot. The existing QA NATS subject evidence remains internal and does not expose or version a public integration contract.

No JetStream stream, consumer, durable consumer, replay path, retention policy, persisted event log, request/reply flow, external subscription contract, CQRS/Saga contract, read model, outbox, Redis bridge, service mesh behavior, public API route, connector route, external AI contract, service-client flow, mTLS behavior, Redis stream name, Ingress, LoadBalancer, NodePort, DNS, TLS, production config, or deployment manifest changed.

## Phase 6N Contract Status

Phase 6N changes no external contract. It keeps the existing QA Core NATS reports pilot for further evidence and approves no expansion, teardown, JetStream, stream, consumer, durable consumer, request/reply flow, external subscription contract, CQRS/Saga contract, read model, outbox, Redis bridge, service mesh behavior, public API route, connector route, external AI contract, service-client flow, mTLS behavior, Redis stream name, Ingress, LoadBalancer, NodePort, DNS, TLS, production config, or deployment manifest change.

The QA reports subjects remain internal pilot evidence only and must not be treated as public or external integration contracts.

## Phase 6O Contract Status

Phase 6O changes no external contract. It closes the eventing pilot decision track while retaining the existing QA Core NATS reports pilot. It approves no NATS expansion, teardown, JetStream, stream, consumer, durable consumer, request/reply flow, external subscription contract, CQRS/Saga contract, read model, outbox, Redis bridge, service mesh behavior, public API route, connector route, external AI contract, service-client flow, mTLS behavior, Redis stream name, Ingress, LoadBalancer, NodePort, DNS, TLS, production config, or deployment manifest change.

The QA reports subjects remain internal pilot evidence only and are not external integration contracts.

## Phase 8A Contract Status

Phase 8A changes no external contract. It creates the production-readiness gate only and approves no production promotion, public ingress, DNS, TLS, API route, connector route, external AI contract change, service-client flow change, machine mTLS behavior change, Redis contract change, NATS expansion, JetStream, CQRS/Saga contract, read model, outbox, Redis bridge, deployment manifest change, or production config change.

External AI, service-client, machine mTLS, connector, and Redis compatibility contracts must remain unchanged until a separately approved versioned migration changes them.

## Out Of Scope For Phase 0

Phase 0 does not:

- split a service;
- move a handler;
- move a Mongo model;
- add a database migration;
- introduce NATS;
- add a service mesh;
- change Kubernetes manifests;
- change Docker Compose runtime;
- change public API behavior;
- change external AI or connector integration behavior.
