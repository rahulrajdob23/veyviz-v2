# Service Extraction Boundaries

This document defines the first guardrails for the Veyviz service extraction roadmap. It is intentionally conservative and documents invariants only; it does not authorize runtime changes.

## Required Context

Every extracted or hardened service boundary must carry the same context currently used by the working multi-tenant product:

- tenant identifier or tenant-scoped request context;
- authenticated user or scoped service-client identity;
- service/client role and resource scope;
- camera, site, floor, zone, rule, policy, or object identifiers scoped to the tenant;
- topology cursor, criteria hash, revision, or version fields when present today;
- mTLS proof for connector and external service-client flows.

Dropping, defaulting, or re-deriving those fields without an explicit checked contract is a tenant-isolation risk.

## Stable External Contracts

External AI contracts remain stable during Phase 0. The external service bootstrap, readiness, measurement ingest, Redis-facing AI contracts, and mTLS service-client paths must keep their current semantics until a later phase explicitly adds a backward-compatible versioned contract.

Connector contracts remain stable during Phase 0. Device enrollment, publish-ticket authorization, RTSP transport grants, certificate rotation, MQTT ACL material, and raw RTSP/MQTT exposure boundaries must not be changed by inventory work.

## Extraction Review Checklist

Before any later code phase changes a service boundary, reviewers should confirm:

- tenant context is required by the new interface and is forwarded to all downstream reads and writes;
- service-client identity is validated before accepting machine-originated events;
- payload typing makes tenant and scoped resource fields explicit;
- Mongo, Redis, and cache keys cannot cross tenants by default;
- health checks prove application readiness when the service depends on tenant-scoped backing stores;
- old env fallback names cannot silently route one service to another service endpoint;
- public routes, external ingest routes, and mTLS-only routes are unchanged unless the phase explicitly owns a versioned contract migration.

## Phase 0 Boundary

The Phase 0 inventory script may read repository files and write architecture artifacts. It must not mutate services, manifests, databases, environment examples, generated Helm output, public routes, or live infrastructure.

## Phase 1 Boundary

Phase 1A allowed one narrow runtime hardening change: non-alert services and gateway clients must stop using `ALERTS_HOST` and `ALERTS_PORT` as fallback endpoint names. Those names remain service-local listen variables for `services/alerts`.

Phase 1B adds a documentation guardrail only: `docs/gke-ai-service-integration-bible.md` is required as the GKE operating guide, and the required external contract docs must remain present. This does not authorize route, tenant, cell, service-client, connector, Redis, mTLS, database, deployment, or internal transport changes.

All tenant, realm, service-client, connector, camera, agent, zone, cell, Redis stream, mTLS ingest, and public API semantics remain unchanged. The Phase 1 guardrail command is `pnpm run architecture:guardrails`.

## Phase 2A Boundary

Phase 2A adds foundation-only internal contract scaffolding through `@veyviz/contracts`, `@veyviz/internal-rpc`, and the generated internal command catalog. It does not authorize runtime wiring, service extraction, gateway `client.send` replacement, transport changes, public route changes, external AI/service-client contract changes, Redis stream changes, mTLS route changes, database changes, NATS, service mesh, deployment, or production configuration changes.

The Phase 2A guardrail command is `pnpm run contracts:guardrails`. Direct gateway sends and existing `@MessagePattern` handlers intentionally remain unchanged until a later approved phase migrates one call family at a time behind tenant-preserving tests.
