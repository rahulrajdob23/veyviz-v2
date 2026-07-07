# ADR-008 Migration and Rollback Strategy

## Status

Final draft for phase 1 architecture freeze.

## Scope

This ADR defines the data-first migration order, parallel-run strategy, cutover
order, rollback triggers, pilot tenant strategy, and handover package for the
VM/Docker Compose to GKE Standard migration.

This ADR does not implement Kubernetes manifests, operators, data migrations,
Secret Manager changes, DNS changes, or production traffic changes.

## Context

The migration target is GKE Standard, regional, using cell-based multi-tenancy:
shared tier, premium-cell tier, and dedicated-cluster tier only when explicitly
needed.

The migration must preserve these locked decisions:

- `TenantDeploymentProfile` is the tenant deployment source of truth.
- `CapabilityPack` drives menu projection, route/API access, and ServicePack
  deployment.
- `runtime-config-refresher` is replaced by a Kubernetes-native
  `runtime-config-controller`.
- No `docker.sock`, `dockerode`, Docker API, or file-generation plus Docker
  restart orchestration is carried into Kubernetes.
- Phase 1 does not include a full MongoDB to PostgreSQL rewrite.
- Redis is transient infrastructure only. It is not a durable source of truth
  for critical business workflows.
- Keycloak and forensics use PostgreSQL. Topology/control-plane, alerts,
  analytics, watchlist, recordings, reports, and tenant contract metadata remain
  Mongo-oriented in phase 1.
- GCS owns alert, watchlist, recording, and report objects.
- Human auth and machine auth remain separate.
- Real secrets are referenced through Secret Manager.
- Workload Identity or WIF is used where possible.
- Istio is selective in phase 1, not a full mesh everywhere.
- Velero may protect cluster objects/PVs, but database and object backup
  strategies remain separate.

## Decision

Use a data-first, tenant-scoped migration with rollback intact until the pilot
tenant proves the new path under real traffic.

The migration order is:

1. freeze source-of-truth contracts and platform prerequisites
2. prove backup and restore before moving traffic
3. move authoritative stores and object ownership before services
4. move tenant contract and capability deployment truth before menu projection
5. run Kubernetes services in shadow or read-only mode before tenant writes
6. cut over one tenant and one capability surface at a time
7. keep the VM/Compose path recoverable until pilot success and handover

## Data-First Migration Order

| Order | Migration slice | Required gate | Rollback position |
| --- | --- | --- | --- |
| 0 | Architecture freeze | ADR-001, ADR-002, ADR-003, ADR-004, ADR-006, ADR-008 accepted in the same integration branch. Connectivity and security/backup ADRs resolved before live traffic. | No runtime change. |
| 1 | Inventory and baseline | Tenant list, enabled menus, capability candidates, service ownership, DB sizes, GCS prefixes, Redis keys/streams, secrets, ingress/DNS, and VM service versions captured. | No runtime change. |
| 2 | Backup and restore proof | Keycloak PostgreSQL, forensics PostgreSQL, MongoDB, GCS, Secret Manager versioning, and Redis recreation drills have evidence. | No data migration starts without proof. |
| 3 | Managed storage provisioning | Cloud SQL, managed MongoDB, GCS IAM/lifecycle, managed Redis, and private connectivity are provisioned without public traffic. | Delete or abandon unused target resources. |
| 4 | Identity data | Keycloak database is migrated or cloned to Cloud SQL; login, token minting, admin readback, and machine-client separation pass in staging. | Point identity traffic back to VM-backed Keycloak before production cutover. |
| 5 | Domain metadata | Managed MongoDB receives topology/control-plane, alerts, analytics, watchlist, recordings, reports, and tenant contract metadata. Indexes and tenant-scoped sample reads pass. | Stop Kubernetes writers and restore or resync target MongoDB from the VM source. |
| 6 | Object authorities | GCS buckets, prefixes, IAM, signed URL settings, lifecycle, and sample object reads pass for alerts, watchlist faces, recordings, and reports. | Rebind services to existing VM object config before public cutover. |
| 7 | Redis transient layer | Managed Redis has TTL/retention rules, stream bounds, ACL users, monitoring, and a flush/recreate drill. Watchlist Redis-only authority is closed or accepted as a blocker. | Recreate Redis; never restore critical business data from Redis. |
| 8 | Tenant contract | `TenantDeploymentProfile`, `CapabilityPack`, `ServicePack`, and `MenuProjection` render from durable control-plane data. Env menu config is bootstrap/default only. | Keep VM env/menu path active until tenant contract parity passes. |
| 9 | Runtime config shadow | `runtime-config-controller` renders deterministic ACL/manifest ConfigMaps in shadow mode and reports diffs without patching active workloads. | Keep `runtime-config-refresher` as active owner. |
| 10 | Kubernetes control plane | Web, API gateways, topology/IAM, alerts, analytics, watchlist, forensics, recordings, reports, and integration dispatcher run against managed stores with no tenant traffic or with read-only shadow traffic. | Route back to VM services; stop Kubernetes writers. |
| 11 | Kubernetes media plane | Signaling, mqtt-bridge, VerneMQ, MediaMTX, TURN, live-transcoder, cloud-processor, and external ingest paths pass internal and shadow checks. | Keep VM media path active. |
| 12 | Tenant cutover | Pilot tenant traffic moves by route, capability, and service pack after final sync and smoke checks. | Use tenant-scoped rollback before decommission gates close. |

## Parallel-Run Strategy

Parallel run is mandatory before cutover. It has four modes.

| Mode | Purpose | Writes allowed | Exit criteria |
| --- | --- | --- | --- |
| Shadow data read | Kubernetes services read cloned or replicated stores and compare results with VM APIs. | No production writes. | Tenant-scoped counts, sample records, permissions, and API responses match. |
| Shadow runtime config | Kubernetes controller renders ConfigMaps and status from the same topology state. | Shadow ConfigMaps/status only. No workload patch. | Hashes are deterministic and diffs are explained. |
| Shadow ingress/API | Edge or test clients send read-only requests to Kubernetes while production users remain on VM. | No production writes unless explicitly idempotent and owned. | Auth, tenant guards, route visibility, and SLOs match VM baseline. |
| Scoped active write | A pilot tenant or synthetic tenant writes to Kubernetes as the single active writer for an approved workflow. | Yes, but only after final sync and owner signoff. | Durable store contains expected records and VM path remains rollback target. |

Parallel run must not create duplicate business records. Dual writes are allowed
only when the workflow owner documents idempotency, dedupe key, replay behavior,
and rollback repair. Otherwise one path is the active writer and the other path
is read-only or shadow-only.

Runtime-config parallel run starts in `shadow` mode. The controller may move to
`enforce` only after its generated ACL, processor manifest, transcoder manifest,
status conditions, and drift repair behavior pass for the pilot tenant.

Redis streams and pubsub can be mirrored only as transient transport. Accepted
business events must still land in PostgreSQL, MongoDB, or GCS according to
ADR-004 and ADR-006.

## Cutover Order

Cutover is tenant-scoped first, then capability-scoped inside the tenant.

1. Confirm backups, restore evidence, and rollback owner on bridge.
2. Freeze nonessential tenant configuration changes for the cutover window.
3. Record VM source checkpoints for databases, object prefixes, tenant contract,
   Redis stream positions where relevant, and service versions.
4. Run final tenant data sync and validation.
5. Enable Kubernetes secrets, Workload Identity/WIF bindings, service accounts,
   and environment profile for the tenant.
6. Render `TenantDeploymentProfile`, `CapabilityPack`, `ServicePack`, and
   `MenuProjection`; verify disabled capabilities produce no route, API, job,
   machine credential, or menu access.
7. Move identity/auth verification first: login, token mint, refresh, logout,
   admin readback, machine token mint, and service-client guard checks.
8. Move web and API gateway tenant routes to Kubernetes for read-heavy paths.
9. Move topology/IAM and tenant contract writes.
10. Move alerts, analytics/LNPR/LPR, watchlist, recordings, reports, and
    forensics capability surfaces in ServicePack order.
11. Switch `runtime-config-controller` from `shadow` to `enforce` for the
    tenant only after generated config parity passes.
12. Move media-plane paths: signaling, mqtt-bridge, VerneMQ ACL consumption,
    MediaMTX routes, TURN, live-transcoder, and cloud-processor.
13. Move external AI and machine-ingest producers only after ACL, credentials,
    stream bounds, and duplicate handling are validated.
14. Run post-cutover smoke, SLO, auth, protected-route, data-readback,
    media-live, ingest, and object-read checks.
15. Keep VM/Compose standby for the rollback window. Do not decommission VM
    services until pilot acceptance and handover are complete.

## Rollback Triggers

Trigger rollback for the pilot tenant when any of these occur and cannot be
fixed inside the agreed incident window:

| Trigger | Example threshold | Initial action |
| --- | --- | --- |
| Data correctness failure | Missing tenant records, duplicate business events, wrong capability state, failed restore readback, unexpected Redis-only authority. | Stop Kubernetes writers and route tenant traffic back to VM. |
| Auth or authorization failure | Login/token mint failure, cross-tenant access, disabled capability reachable by route/API/job/machine auth. | Roll back edge routes and revoke/disable affected Kubernetes service path. |
| Runtime config failure | `runtime-config-controller` `Degraded`, stale generation, wrong ACL, bad processor/transcoder manifest, failed rollout. | Set request mode to `suspend`, restore previous generated ConfigMap/hash, and return active owner to VM refresher if still in migration window. |
| Service SLO failure | Sustained 5xx, latency, queue lag, pod crash loop, failed readiness, or health below pilot SLO. | Roll back affected ServicePack route or deployment. |
| Media-plane failure | Live view unavailable, TURN/signaling failure, MQTT ACL rejection, processor/transcoder unavailable. | Route media paths back to VM media services. |
| Redis stability failure | Unbounded stream growth, rejected connections, memory pressure, missing TTL on coordination keys, Redis outage causing data loss. | Recreate Redis where safe, stop affected ingest path, and use durable store for recovery. |
| Backup/restore gap | Required pre-cutover backup missing, restore drill invalid, object restore fails. | Abort cutover or roll back before new writes proceed. |
| Secret or identity exposure | Wrong secret version, unexpected public access, service account overreach, machine/human auth boundary break. | Disable affected Kubernetes workload and roll traffic back. |

Rollback must be tenant-scoped and ServicePack-scoped where possible.

Allowed rollback actions:

- route pilot tenant ingress back to VM/Compose
- switch topology runtime-config backend from `k8s` to `mongo` while VM path is
  active
- set runtime config request mode to `suspend`
- restore previous generated ConfigMaps and hash annotations
- run `kubectl rollout undo` for a bad Kubernetes deployment rollout
- scale down affected Kubernetes writers
- replay or repair from durable PostgreSQL, MongoDB, or GCS authorities
- redeploy/restart the existing VM service set through the repo VM runbook

Disallowed rollback assumptions:

- do not treat Redis snapshots as business-data restore
- do not hide data loss by re-enabling menu-only feature gates
- do not keep both VM and Kubernetes as active writers after rollback unless
  the workflow has documented idempotency and reconciliation
- do not decommission VM rollback path before pilot acceptance

## Pilot Tenant Strategy

Start with the smallest tenant that still exercises real product risk.

Pilot candidate requirements:

- explicit stakeholder owner and rollback approver
- low or moderate production load
- representative login, topology, alerts, analytics/LNPR/LPR, watchlist,
  recordings/reports, and live media usage
- no active high-risk incident or regulatory reporting window
- clear maintenance window and support channel
- stable camera/agent inventory before migration
- consent to a rollback window where route ownership may return to VM

Pilot stages:

| Stage | Tenant type | Goal | Exit gate |
| --- | --- | --- | --- |
| P0 | Synthetic/staging tenant | Prove runbook, backups, restore, shadow controller, tenant contract rendering, and smoke tests. | All gates pass twice from a clean environment. |
| P1 | Internal/demo tenant | Prove end-to-end Kubernetes path without external customer impact. | 48 hours stable, no critical data or auth defects. |
| P2 | Friendly shared-tier tenant | Prove tenant-scoped route, ServicePack, and data cutover under real user behavior. | 7 days stable or agreed observation window complete. |
| P3 | Premium-cell tenant | Prove requested-pack-only deployment and cell isolation. | Capability pack deployment, isolation, and cost/SLO evidence accepted. |

Pilot success requires:

- auth entry and protected-route matrix pass
- tenant capability disablement prevents menu, route, API, job, and machine
  access
- sample data readback passes for each durable store
- Redis flush/recreate drill passes in staging before production pilot
- runtime-config controller applies or intentionally shadows as expected
- media live path and external ingest path pass tenant checks
- SLO dashboards and alerts are visible to operators
- rollback drill is completed before production traffic or remains rehearsed and
  ready with named owners

## Handover Package

Handover is complete only when the next operator can identify the active owner,
current revision, rollback route, and data authority for every pilot surface.

Required handover contents:

- ADR set and this migration runbook
- pilot tenant ID, tier, environment profile, connectivity mode, isolation tier,
  and enabled CapabilityPacks/ServicePacks
- Git revision, image tags, Helm/Kustomize/GitOps revision, and Kubernetes
  namespace/cell mapping
- cloud project, region, cluster, node pools, ingress IPs, DNS names, and
  certificate ownership
- Secret Manager secret names and service account bindings, with no secret
  values in the handover
- database endpoints, backup policies, last backup time, restore evidence, and
  data-owner contacts
- GCS bucket/prefix ownership, lifecycle/retention policy, signed URL settings,
  and sample object-read evidence
- Redis owner/class/TTL/retention matrix and Redis-loss drill evidence
- tenant contract, capability catalog, ServicePack catalog, and MenuProjection
  render evidence
- runtime-config controller status, generated config hashes, previous-good
  hashes, and rollback method
- smoke test commands, last results, dashboard links, alert names, and known
  SLO thresholds
- exact cutover timeline, services moved, routes changed, VM services left on
  standby, and decommission hold date
- open blockers, accepted risks, and decision owners
- rollback checklist with named approver and communication channel

## Acceptance Criteria

- The migration follows the data-first order in this ADR.
- No pilot traffic moves before backup and restore evidence exists.
- Redis loss cannot delete critical business data.
- Tenant contract and capability packs control both deployment and menu/API
  availability.
- Kubernetes runs in shadow/read-only mode before becoming active writer.
- Cutover is tenant-scoped and ServicePack-scoped.
- Rollback triggers and actions are documented before cutover.
- Pilot tenant acceptance gates pass before broader migration.
- Handover package is complete before VM rollback path is removed.

## Known Prerequisite Gaps

The migration supervisor pack requires ADR-005 Connectivity and Ingress Model
and ADR-007 Security Platform before broad code migration. Those decisions must
be resolved before live tenant cutover because ingress, DNS, mTLS, WIF, Secret
Manager, Istio scope, and Velero recovery affect rollback safety.
