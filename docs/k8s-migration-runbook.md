# Kubernetes Migration Runbook

## Purpose

This runbook executes ADR-008 for the VM/Docker Compose to GKE Standard
migration. It is intentionally data-first and tenant-scoped.

Use it for staging rehearsal, pilot tenant migration, rollback, and operator
handover. Do not use it as permission to change production DNS, secrets, VM
state, or customer traffic without the named cutover owner.

## Required Inputs

Read these before starting:

- `docs/k8s-migration-supervisor-pack.md`
- `docs/adr/ADR-001-tenant-deployment-profile.md`
- `docs/adr/ADR-002-capability-pack-deployment-model.md`
- `docs/adr/ADR-003-runtime-config-controller-replacement.md`
- `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md`
- `docs/adr/ADR-006-redis-stability-and-eventing-strategy.md`
- `docs/adr/ADR-008-migration-and-rollback-strategy.md`

Block production cutover until connectivity and security/backup ADRs are in the
same integration branch and accepted.

## Roles

| Role | Owns |
| --- | --- |
| Cutover lead | Go/no-go, change window, rollback decision, stakeholder updates. |
| Platform/SRE | GKE, ingress, DNS, Secret Manager, Workload Identity/WIF, backups, observability. |
| Identity owner | Keycloak, human auth, machine auth, client separation, token checks. |
| Data owner | PostgreSQL, MongoDB, GCS, migration checkpoints, restore evidence. |
| Service owner | ServicePack readiness, smoke tests, logs, SLOs, rollback for owned service. |
| Tenant owner | Pilot tenant approval, user communications, business validation. |
| Support owner | Incident channel, known issues, handover and on-call readiness. |

## Migration Control Record

Create one control record for every rehearsal and pilot cutover.

```text
Environment:
Tenant:
Isolation tier:
Connectivity mode:
Enabled CapabilityPacks:
Enabled ServicePacks:
VM source revision:
Kubernetes target revision:
Cutover owner:
Rollback approver:
Change window:
Rollback window:
Evidence folder:
Known blockers:
```

Store long logs in `logs/` or `artifacts/` and link them from the active task
state.

## Phase 0: Preflight

1. Confirm no broad code migration is bundled into the docs/planning change.
2. Confirm ADR-001, ADR-002, ADR-003, ADR-004, ADR-006, and ADR-008 are
   available in the same integration branch.
3. Confirm ADR-005 and ADR-007 decisions are not blocking the selected
   environment. If they are missing, limit work to rehearsal or docs-only.
4. Confirm the tenant candidate has an owner, maintenance window, support
   channel, and rollback approver.
5. Capture VM/Compose service versions, image tags, environment profile,
   public URLs, DNS records, ingress paths, and active service inventory.
6. Capture tenant menu config, expected CapabilityPacks, ServicePacks, routes,
   permissions, machine clients, external AI producers, cameras, and agents.
7. Capture baseline SLOs: login success, API health, 5xx rate, latency, media
   live path, ingest lag, Redis stream lengths, queue lag, pod/container health.
8. Confirm no `.env.vm` or secret values are being committed or transferred as
   part of this migration planning work.

Go/no-go: continue only when the tenant, data authorities, rollback owner, and
evidence path are known.

## Phase 1: Backup and Restore Proof

Do this before any tenant traffic moves.

| Store | Required proof |
| --- | --- |
| Keycloak PostgreSQL | Backup or PITR point exists; staging restore proves login, token mint, admin readback, and realm/client readback. |
| Forensics PostgreSQL | Backup or PITR point exists; staging restore proves searches, tasks, callbacks, results, evidence, audit, and dispatch/outbox records are readable. |
| MongoDB | Backup or dump exists; staging restore proves topology, tenant contract/control-plane, alerts, analytics, watchlist, recordings, and reports records are readable with indexes. |
| GCS | Versioning/retention/lifecycle is documented; sample alert, face, recording, and report objects can be read or restored. |
| Secret Manager | Secret versioning and IAM audit are visible; pods can roll to a known good secret version. |
| Redis | Flush/recreate drill proves no critical business data is lost and rebuild paths work. |
| Kubernetes objects/PVs | GitOps source and Velero scope are known; Velero is not treated as database backup. |

Abort criteria:

- any authoritative store lacks backup evidence
- restore drill cannot read sample records
- Redis flush loses critical business data
- watchlist still has Redis-only durable authority without an accepted blocker

## Phase 2: Data-First Migration

Execute in this order.

1. Provision managed state without tenant traffic: Cloud SQL, managed MongoDB,
   GCS IAM/lifecycle, managed Redis, private connectivity, Secret Manager
   references, Workload Identity/WIF bindings.
2. Move or clone Keycloak data to Cloud SQL; verify human auth and machine auth
   separately.
3. Move or clone MongoDB domain metadata; validate tenant-scoped sample reads
   for topology/control-plane, alerts, analytics, watchlist, recordings,
   reports, and tenant contract data.
4. Validate GCS bucket/prefix ownership, lifecycle, signed URL settings, IAM,
   and sample object reads.
5. Configure Redis as transient infrastructure only: ACL users, TLS/private
   networking, TTLs, stream bounds, metrics, and rebuild sources.
6. Render `TenantDeploymentProfile`, `CapabilityPack`, `ServicePack`, and
   `MenuProjection` from durable control-plane data.
7. Prove disabled capabilities produce no menu entry, route, API access, job,
   machine credential, or tenant IAM seed.

Checkpoint:

- durable stores own critical business state
- Redis has no critical authority
- tenant contract controls deployment and menu/API availability
- VM remains active production path

## Phase 3: Kubernetes Shadow Run

Run Kubernetes without active tenant writes first.

1. Deploy target namespace/cell with no public tenant route.
2. Start control-plane services against managed stores in read-only or shadow
   mode where possible.
3. Start `runtime-config-controller` in `shadow` mode.
4. Render shadow ConfigMaps for ACL, processor manifest, and transcoder
   manifest.
5. Compare Kubernetes service reads against VM API reads for the pilot tenant.
6. Compare tenant route visibility and protected-route behavior against
   expected CapabilityPacks.
7. Validate logs, metrics, dashboards, alerts, readiness, and SLO baselines.
8. Validate media-plane components internally before public traffic:
   signaling, mqtt-bridge, VerneMQ ACL, MediaMTX, TURN, live-transcoder,
   cloud-processor.
9. Mirror or replay external AI/ingest traffic only as shadow data unless the
   service owner has approved idempotent active writes.

Exit criteria:

- shadow read parity passes
- runtime-config hashes are deterministic or diffs are explained
- no cross-tenant route/API access
- Redis streams remain bounded
- service SLOs meet pilot threshold
- rollback path still points to VM

## Phase 4: Pilot Cutover

Cut over one tenant and one ServicePack slice at a time.

1. Announce start of change window.
2. Freeze nonessential tenant config changes.
3. Record VM checkpoints: service versions, data snapshots/PITR points, object
   prefixes, tenant contract, and relevant stream positions.
4. Run final data sync/check.
5. Enable Kubernetes tenant environment profile and secrets.
6. Verify `TenantDeploymentProfile` and generated `MenuProjection`.
7. Verify identity first:
   - login
   - token mint
   - token refresh
   - logout
   - admin readback
   - machine token mint
   - service-client guard checks
8. Route web/API read-heavy tenant paths to Kubernetes.
9. Move topology/IAM and tenant contract writes.
10. Move data-backed ServicePacks:
    - alerts
    - analytics/LNPR/LPR
    - watchlist
    - recordings
    - reports
    - forensics
11. Switch `runtime-config-controller` to `enforce` for the tenant only after
    shadow config parity passes.
12. Move media-plane paths:
    - signaling
    - mqtt-bridge
    - VerneMQ ACL consumption
    - MediaMTX routes
    - TURN
    - live-transcoder
    - cloud-processor
13. Move external AI and machine-ingest producers after credentials, ACLs,
    stream bounds, and duplicate handling pass.
14. Run post-cutover verification.
15. Keep VM/Compose services on standby until the rollback window closes.

Post-cutover verification:

- health endpoints pass for web/API and moved services
- auth entry checks pass
- protected-route matrix passes
- disabled CapabilityPacks are denied through menu, route, API, job, and
  machine-auth paths
- tenant sample records read from PostgreSQL/MongoDB/GCS authorities
- alert creation/readback works
- analytics/LNPR/LPR ingest and readback work without duplicate business events
- watchlist person/face/match/sync/subscriber flows use durable authority
- recording/report object reads and signed URLs work
- media live path works
- runtime-config status is ready or intentionally shadowed
- Redis metrics show bounded streams and expected TTLs

## Phase 5: Rollback

Rollback when a trigger from ADR-008 fires and the cutover lead decides the
issue cannot be fixed inside the incident window.

Tenant-scoped rollback steps:

1. Announce rollback start and freeze new Kubernetes writes for the tenant.
2. Route tenant ingress back to VM/Compose.
3. Disable or scale down affected Kubernetes writers.
4. Set runtime-config request mode to `suspend`.
5. Restore previous generated ConfigMap content and hash annotations if the
   runtime-config path was enforced.
6. Switch topology runtime-config backend back to the VM/Mongo path while the
   VM refresher remains active.
7. Use `kubectl rollout undo` only for the affected Kubernetes deployment when
   a deployment rollout caused the defect.
8. Reconcile data from durable authorities. Use PostgreSQL, MongoDB, and GCS
   checkpoints. Do not use Redis as business-data restore.
9. Re-run VM health, auth, protected-route, data-readback, media, and ingest
   checks.
10. Record rollback reason, trigger, timeline, data repair actions, and
    follow-up owner.

Existing VM redeploy path remains the fallback while VM is standby:

```powershell
powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b
```

Restart only affected VM services:

```cmd
cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='web api-gateway-core analytics-service' ./vm-setup/start-stack.sh"
```

Replace `TARGET_SERVICES` with the narrow affected service list.

Rollback is complete when VM path is healthy, new Kubernetes writes are stopped
or proven safe, and data reconciliation has an owner.

## Pilot Tenant Strategy

Use this sequence:

1. P0: synthetic/staging tenant.
2. P1: internal or demo tenant.
3. P2: friendly shared-tier tenant.
4. P3: one premium-cell tenant with requested packs only.

Pilot entry requirements:

- stakeholder owner
- rollback approver
- maintenance window
- low or moderate traffic
- representative capabilities
- stable camera/agent inventory
- no active high-risk customer incident
- baseline metrics captured
- backup and restore proof complete

Pilot success requirements:

- P0 passes twice from a clean environment
- P1 runs 48 hours without critical auth, data, or media defects
- P2 runs 7 days or the agreed observation window without critical defect
- P3 proves premium-cell isolation and requested-pack-only deployment
- handover package is accepted by support and platform owners

## Handover Checklist

Complete this before removing VM rollback standby.

- ADRs and runbook linked.
- Pilot tenant, environment profile, isolation tier, connectivity mode, enabled
  CapabilityPacks, and enabled ServicePacks recorded.
- Git commit, image tags, GitOps/Helm/Kustomize revision, namespaces, and cell
  mapping recorded.
- Cloud project, region, cluster, node pools, ingress IPs, DNS names, and cert
  ownership recorded.
- Secret Manager names and service account bindings recorded without values.
- Database endpoints, backup policies, last backup time, restore evidence, and
  data-owner contacts recorded.
- GCS bucket/prefix ownership, lifecycle/retention, signed URL settings, and
  sample object-read evidence recorded.
- Redis owner/class/TTL/retention matrix and Redis-loss drill evidence
  recorded.
- Tenant contract render, capability catalog, ServicePack catalog, and
  MenuProjection evidence recorded.
- Runtime-config status, generated hashes, previous-good hashes, and rollback
  method recorded.
- Smoke test commands, last results, dashboards, alert names, and SLO thresholds
  recorded.
- Cutover timeline, routes changed, services moved, VM services left on
  standby, and decommission hold date recorded.
- Open blockers, accepted risks, and decision owners recorded.
- Rollback checklist, named approver, and communication channel recorded.

## Evidence Template

```text
Run date:
Tenant:
Stage:
Operator:
Git revision:
Target cluster/cell:
VM source revision:

Preflight result:
Backup/restore result:
Data migration result:
Shadow run result:
Cutover result:
Post-cutover verification:
Rollback drill/result:
Open blockers:
Accepted risks:
Next action:
```
