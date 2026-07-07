# ADR-004 Storage Strategy Phase 1 vs Phase 2

Status: draft

Scope: operational storage ownership for the Kubernetes migration. Connectivity, ingress, and runtime-controller internals are out of scope except where storage ownership is affected.

## Locked Rules

- No full MongoDB to PostgreSQL rewrite in phase 1.
- Redis must not be durable source of truth for critical business workflows.
- Keycloak and forensics use PostgreSQL.
- Topology, alerts, analytics, watchlist, recordings, reports, and control-plane metadata stay Mongo-oriented in phase 1.
- Alerts, watchlist, recordings, and reports object payloads stay in GCS.
- Velero may protect cluster objects/PVs, but it is not the only DB backup strategy.

## Decision

Phase 1 keeps the current domain storage split and moves it to managed Kubernetes-compatible state:

- Cloud SQL PostgreSQL: Keycloak and forensics.
- Managed MongoDB: topology/control-plane, alerts, analytics, watchlist, recordings, reports metadata.
- GCS: alert snapshots/clips, watchlist face attachments, recording media, report files.
- Managed Redis: cache, bounded streams, pubsub, and short-lived coordination only.

Watchlist stays on MongoDB in phase 1. No repo-backed blocker was found that justifies keeping watchlist durable state in Redis. The current `WatchlistStore` Redis implementation is a phase-1 blocker to close, not the accepted target.

## Domain Storage Matrix

| Domain | Owning service | Current authoritative store | Redis role today | Object store role | Phase 1 owner/store | Phase 2 candidate |
| --- | --- | --- | --- | --- | --- | --- |
| Topology | `services/topology` | MongoDB models for cameras, agents, sites, zones, devices, IAM, service clients, certificates, runtime refresh state, topology sync events, integration subscriptions | Derived AI camera registry and transient caches only | None for core topology | Topology service owns MongoDB collections in managed MongoDB | Selective relational model only after tenant contract/runtime-controller ADRs settle |
| Alerts | `services/alerts` | MongoDB `alerts`, `alert_types`, `alerts_daily`; topology references read from Mongo | Redis pubsub `alerts:realtime` for non-durable UI fanout | GCS alert snapshots and alert clips via bucket/object keys | Alerts service owns MongoDB metadata; GCS owns binaries | JetStream/outbox for replayable alert events, not storage |
| Analytics | `services/analytics` | MongoDB perimeters, perimeter events, `lnpr_events`, `lpr_visit_sessions`, LPR policy/purpose | Redis Streams `analytics:perimeter`, `analytics:footfall`, `analytics:lnpr` for ingest compatibility | Evidence URLs may point to alert/recording/watchlist objects | Analytics service owns MongoDB history/session/policy state | JetStream for replay/backpressure; OLAP/time-series store if product needs long analytics history |
| Watchlist | `services/watchlist` | Target/current-truth must be MongoDB for people, face metadata, matches, subscribers, sync config, signing settings | Current code stores people/matches/subscribers/sync config in Redis DB 1; allowed phase-1 role is cache/change notification only | GCS watchlist face attachments | Watchlist service owns MongoDB metadata; GCS owns faces; Redis-only authority must be removed | JetStream for durable sync fanout; Postgres only by later domain ADR |
| Recordings | `services/recordings` | MongoDB `recordings` metadata and object pointers | None as authority | GCS recording media; signed URL generation; legacy Vault fallback | Recordings service owns MongoDB metadata; GCS owns media | Lifecycle/archive/search indexes |
| Forensics | `services/forensics` | PostgreSQL via `FORENSICS_DB_*` and `ForensicsDbService`; searches, tasks, callbacks, results, evidence, audit, dispatch/outbox | `FORENSICS_REDIS_URL` exists as legacy/reserved config; older docs mention Redis state, but current code is Postgres | Reads recording/watchlist/approved URL evidence; does not own those objects | Forensics service owns Cloud SQL PostgreSQL schema | JetStream for dispatch/callback event bus with Postgres as authority |
| Reports | `services/reports` | MongoDB report settings plus Mongo-backed source reads from topology/alerts/analytics/recordings | No durable Redis role; optional future cache only | GCS report PDFs/attachments | Reports service owns MongoDB settings/source reads; GCS owns generated files | Durable report-run records or queue if audit/retry grows |
| Tenant contract / control plane | Topology/control-plane services; web/api-gateway currently read env menu config | Today split: `VV_TENANT_MENU_CONFIG_JSON` is env-only visibility config; service-client registry, integration subscriptions, certs, runtime refresh state are MongoDB | Redis must not own tenant contract, menu truth, capabilities, isolation tier, connectivity mode, or deployed packs | None | Phase 1 tenant deployment contract should be durable MongoDB control-plane data, with env only as bootstrap/default; no new Postgres rewrite required | Postgres may be evaluated later for relational constraints after ADR-001/002/003 |

## Workflows That Cannot Rely On Redis As Durable Truth

- Keycloak users, realms, clients, sessions, credentials, and admin config.
- Forensics searches, tasks, dispatch attempts, callbacks, results, evidence metadata, and audit history.
- Topology source state: sites, floors, zones, cameras, agents, devices, IAM, service clients, certificates, tenant contract, capability packs, environment profile, connectivity mode, and isolation tier.
- Alerts metadata, taxonomy, daily rollups, alert media pointers, and notification audit state.
- Analytics history, LNPR/LPR detections, visit sessions, vehicle policies, and footfall totals after accepted ingestion.
- Watchlist people, face attachment metadata, match history, subscribers, sync config, webhook signing settings, and snapshot baseline.
- Recording metadata, object pointers, playback entitlement, and media objects.
- Report settings, source data, generated report object pointers, and report files.
- Any backup/restore procedure for critical business data.

## Backup/Restore Matrix

| Datastore | Owns | Backup owner | Phase 1 backup method | Restore method | Acceptance check |
| --- | --- | --- | --- | --- | --- |
| Cloud SQL PostgreSQL: Keycloak | Keycloak realm/users/clients/identity config | Platform/SRE plus identity owner | Cloud SQL automated backups and PITR; logical dump before cutover | Restore to clone or point-in-time instance; promote only after validation | Login, token mint, admin console, and realm export readback pass |
| Cloud SQL PostgreSQL: forensics | Forensics searches, tasks, callbacks, dispatch/outbox, results, evidence, audit | Platform/SRE plus forensics owner | Cloud SQL automated backups and PITR; add logical `pg_dump` before migration/cutover | Restore to clone; run forensics service against clone in staging | Existing search/result/callback/audit records read back |
| Managed MongoDB | Topology/control-plane, alerts, analytics, watchlist, recordings, reports metadata | Platform/SRE plus domain owners | Provider continuous backups/PITR where available; `mongodump --archive --gzip` before cutover | Restore to staging cluster/db; validate indexes and tenant-scoped reads | Sample topology, alert, analytics, watchlist, recording, report records read back |
| GCS buckets | Alert/watchlist/recording/report binary objects | Platform/SRE plus domain owners | Bucket versioning or replication where required; lifecycle policy; inventory/manifests for critical prefixes | Restore object version or replica; rebind IAM; regenerate signed URLs | Signed URLs resolve for sample alert, face, recording, and report objects |
| Redis | Cache, bounded streams, pubsub, sessions, derived registries, short-lived coordination | Platform/SRE | Managed Redis HA/snapshot optional for availability only | Recreate/flush and let services rebuild; no critical-data restore from Redis | Redis recreation causes no critical business-data loss |
| Secret Manager | DB passwords, Redis credentials, signing secrets, service tokens | Platform/SRE/security | Secret Manager versioning and IAM audit | Roll back secret version or reissue secret with controlled rollout | Pods restart with correct version; no secret committed to repo |
| Kubernetes objects/PVs | Manifests, CRDs, non-DB cluster state | Platform/SRE | GitOps source plus Velero for cluster objects/PVs | Reapply GitOps state and restore Velero snapshot where applicable | Cluster recovers without relying on Velero as DB backup |

Current VM scripts already back up MongoDB, Keycloak Postgres, Redis, Loki, MQTT state, and MQTT PKI. They do not make Redis a durable authority, and phase-1 Kubernetes backup work must add forensics Cloud SQL coverage explicitly.

## Phase 1 Split

Phase 1 keeps:

- PostgreSQL for Keycloak and forensics, migrated to Cloud SQL.
- MongoDB for topology/control-plane, alerts, analytics, watchlist, recordings, and reports metadata.
- GCS for alerts, watchlist faces, recordings, and reports.
- Redis for sessions, caches, bounded streams, pubsub, derived registry, and short-lived coordination.
- Current Redis producer contracts for occupancy, analytics, and LNPR compatibility.

Phase 1 must change:

- Watchlist durable data moves behind MongoDB authority before acceptance.
- Analytics and LNPR Redis streams must have enforceable bounded retention, either producer-side `MAXLEN` or consumer-side trim.
- Forensics backup/restore runbooks must include the forensics PostgreSQL database.
- Tenant contract/control-plane storage must stop being env-only for deployment truth. Env menu config can remain a bootstrap/default, not the durable contract.
- Every Redis key/stream/list must have an owner, class, TTL or retention rule, and rebuild source.

Phase 1 does not include:

- Full MongoDB to PostgreSQL migration.
- Full broker/eventing replacement.
- Redis-as-database rescue for watchlist or forensics.
- Connectivity redesign.
- Object payload migration into databases.

## Phase 2 Split

Phase 2 can consider:

- Domain-by-domain MongoDB to PostgreSQL migrations only with separate ADRs and rollback plans.
- Postgres for tenant contract/control-plane data if relational constraints become more valuable than preserving MongoDB parity.
- NATS JetStream for durable event fanout, replay, consumer groups, acknowledgement, and DLQ.
- Time-series or OLAP storage for high-volume analytics history.
- Stronger GCS retention, versioning, replication, archive, and per-tenant bucket isolation.

Phase 2 must not:

- Treat JetStream as a database.
- Use Redis persistence as a substitute for database/object-store backups.
- Hide a full database rewrite inside an eventing migration.

## Validation Matrix

| Validation | Method | Required result | Phase gate |
| --- | --- | --- | --- |
| Keycloak restore | Restore Cloud SQL backup/PITR clone in staging | Login, token mint, admin console, realm readback pass | Phase 1 |
| Forensics restore | Restore forensics DB clone and run service readback | Search, task, result, callback, audit, dispatch state readable | Phase 1 |
| Mongo restore | Restore managed MongoDB backup or dump to staging | Topology, alerts, analytics, watchlist, recordings, reports records readable | Phase 1 |
| GCS object restore | Restore/read sample objects from each bucket/prefix | Signed URL generation works for alert, face, recording, report | Phase 1 |
| Redis recreation | Flush/recreate Redis after seeded workflows | No critical business data lost; caches/registries rebuild | Phase 1 |
| Watchlist authority | Create person, face, sync config, subscriber, match; flush Redis DB 1 | Data survives through MongoDB and GCS; delta clients can snapshot recover | Phase 1 blocker |
| Analytics retention | Run producer load against `img:stream`, `analytics:*`, `watchlist:change:stream` | All streams/lists stay bounded and accepted data persists to MongoDB | Phase 1 |
| Tenant contract authority | Disable a capability through durable control-plane contract, not env-only config | Menu visibility and deployed/enabled pack decision agree | Phase 1 |
| Backup runbook completeness | Review/run backup procedure for Cloud SQL, MongoDB, GCS, Redis recreation, Secret Manager | RPO/RTO documented; forensics DB included | Phase 1 |
| Phase 2 readiness | Review per-domain ADR or JetStream ADR before migration | Source of truth, rollback, replay, DLQ, idempotency defined | Phase 2 |
