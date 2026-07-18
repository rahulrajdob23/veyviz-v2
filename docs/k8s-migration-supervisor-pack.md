# Kubernetes Migration Supervisor Pack

> **Historical migration plan.** This document is retained as architecture
> history. Its descriptions of VM/Compose as the current production runtime are
> superseded by `vevyiz-tenants` GKE via Cloud Build, Terraform, and Helm.

## Purpose

This file is the master migration guide for moving this product from VM/Docker Compose to Kubernetes on GKE Standard.

It is for:

- Codex supervisor thread
- Codex implementation threads
- human review
- later engineer handoff

It is not a magic file that completes the migration by itself.
It is the control document that keeps all migration work aligned.

---

## Locked migration rules

1. Use GKE Standard, regional.
2. Use cell-based multi-tenancy:
   - shared tier
   - premium-cell tier
   - dedicated-cluster tier only when explicitly needed
3. Tenant contract must drive:
   - menu visibility
   - enabled capabilities
   - deployed service packs
   - environment profile
   - connectivity mode
   - isolation tier
4. Menu config must not remain UI-only.
5. Replace `runtime-config-refresher`.
6. Do not carry forward:
   - docker.sock
   - dockerode
   - file generation + docker restart orchestration
7. Keep human auth and machine auth separate.
8. Do not do a full Mongo -> Postgres rewrite during phase 1.
9. Redis must not remain the durable source of truth for critical business workflows.
10. Default connectivity is tailscale, but tenant contract must support:

- tailscale
- customer-vpn
- dual
- public-mtls

11. Environment switching must be profile-based:

- dev
- stage
- prod

12. Use Workload Identity / WIF for cloud access where possible.
13. Use Secret Manager for real application secrets.
14. Use Istio selectively, not full mesh everywhere in phase 1.
15. Use Velero for cluster object/PV recovery, but not as the only DB backup strategy.
16. One static external IP is acceptable for a premium tenant HTTPS control plane, but not as a universal answer for every protocol.

---

## Current repo truths to respect

- The repo is already a real multi-service product, not just a dashboard.
- The current production runtime is still heavily VM/Docker Compose shaped.
- Current menu config is mostly a visibility contract, not deployment truth.
- `runtime-config-refresher` is a portability blocker and must be replaced.
- Current stack includes:
  - web app
  - split API gateways
  - topology/IAM
  - alerts
  - analytics
  - watchlist
  - forensics
  - recordings
  - reports
  - signaling
  - mqtt-bridge
  - Keycloak
  - MongoDB
  - Redis
  - PostgreSQL
  - VerneMQ
  - MediaMTX
  - TURN
  - ClamAV
  - Loki/Promtail

---

## Migration target

### Control plane

- web
- api gateways
- topology/IAM
- alerts
- analytics
- watchlist
- forensics
- recordings
- reports
- integration dispatcher

### Media plane

- signaling
- mqtt-bridge
- VerneMQ
- MediaMTX
- TURN
- live-transcoder
- optional cloud-processor

### Managed state target

- Cloud SQL PostgreSQL for Keycloak and forensics
- managed Redis
- managed Mongo preferred, or self-managed only if strongly justified
- GCS for alerts/watchlist/recordings/reports

---

## Mandatory architecture outcomes

1. A single tenant deployment contract exists.
2. That contract controls both:
   - menu visibility
   - actual deployed/enabled features
3. Premium tenants can run only the requested packs.
4. Shared-tier tenants can still use shared services, but feature disablement must be honored at tenant level.
5. Runtime config becomes Kubernetes-native.
6. Storage decisions are phased, not rewritten all at once.
7. Connectivity is abstracted from hardcoded tailscale-only assumptions.

---

## Required ADRs before broad code migration

- ADR-001 Tenant Deployment Profile
- ADR-002 Capability Pack Deployment Model
- ADR-003 Runtime Config Controller Replacement
- ADR-004 Storage Strategy Phase 1 vs Phase 2
- ADR-005 Connectivity and Ingress Model
- ADR-006 Redis Stability and Eventing Strategy
- ADR-007 Security Platform: WIF, Secret Manager, selective Istio, Velero
- ADR-008 Migration and Rollback Strategy

---

## Migration order

1. Freeze architecture decisions
2. Define tenant contract + capability packs
3. Replace runtime-config-refresher design
4. Freeze storage strategy
5. Freeze connectivity strategy
6. Freeze Redis/eventing strategy
7. Freeze security/backup strategy
8. Define GitOps/env profile structure
9. Implement in bounded workstreams
10. Pilot migration with rollback intact

---

## Non-goals for phase 1

- full database unification
- full service mesh everywhere
- single giant “migrate everything” PR
- replacing every broker/streaming system at once
- feature hiding without deployment truth
