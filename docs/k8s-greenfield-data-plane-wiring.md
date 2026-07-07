# Kubernetes Greenfield Data-Plane Wiring

Scope: phase 1 greenfield GKE data-plane setup for empty environments.

This is not a data migration plan. Do not import VM data, copy production dumps, backfill Redis, or treat any Redis snapshot as business-data recovery. All resource names below are templates; overlays must replace placeholders without committing real project IDs, real hostnames, real bucket names, or secret values.

Source inputs:

- `docs/adr/ADR-004-storage-strategy-phase-1-vs-phase-2.md`
- `docs/adr/ADR-006-redis-stability-and-eventing-strategy.md`
- `deploy/k8s/base/**`
- `docs/k8s-image-build-inventory.md`

## Locked Boundaries

- Cloud SQL PostgreSQL owns Keycloak and forensics durable state.
- Managed MongoDB owns topology/control-plane, alerts, analytics, watchlist, recordings, reports, and dashboard/domain metadata in phase 1.
- GCS owns object payloads for alerts, watchlist faces, recordings, and reports.
- Managed Redis is transient infrastructure only: cache, bounded streams, pubsub, rate limits, tickets, locks, and short-lived coordination.
- Redis must not be authoritative for Keycloak, forensics, topology, alerts, analytics, LNPR/LPR, watchlist, recordings, reports, tenant contract, or backup/restore workflows.
- Watchlist greenfield enablement still requires MongoDB authority in service code before acceptance; Redis-only watchlist authority remains a blocker.
- Forensics must not render a Redis durable-state binding.
- External ingest and live media endpoints must stay separated from browser ingress. No direct public Redis, MongoDB, PostgreSQL, raw RTSP, or raw MQTT endpoints.
- Image tags in base are still scaffold tags for most workloads; wire data-plane placeholders independently from image productionization.

## Naming Placeholders

Use placeholder templates in plans and overlays:

| Placeholder | Meaning |
| --- | --- |
| `<gcp-project-id>` | GCP project chosen by operator |
| `<region>` | GCP region |
| `<env>` | Environment such as dev, stage, or prod |
| `<cell-or-tier>` | Shared tier, premium cell, or dedicated cell label |
| `<tenant-or-cell-prefix>` | Tenant or cell scoped object prefix |
| `<version>` | Secret Manager version pin or alias |
| `<private-service-network>` | Private services access or PSC network path |
| `<managed-mongo-endpoint>` | Private managed MongoDB endpoint |
| `<managed-redis-endpoint>` | Private managed Redis endpoint |
| `<cloudsql-connection-name>` | Cloud SQL connection reference |

## Greenfield Setup Order

1. Create private data-plane network access.
   - Enable private service access or Private Service Connect for Cloud SQL, managed MongoDB, and managed Redis.
   - Keep database and Redis endpoints private. Overlay values may be private DNS names, private IPs, or sidecar/proxy names, but must not be public hosts.
   - Bind GKE workloads through Workload Identity Federation. Do not use service account JSON keys.

2. Create Cloud SQL PostgreSQL for Keycloak.
   - Create an empty PostgreSQL instance for Keycloak with automated backups and PITR.
   - Create database `<keycloak-postgres-database>` and user `<keycloak-postgres-user>`.
   - Fill `keycloak-config` placeholders: `KC_DB_URL`, `DB_ENDPOINT_HOST`, `DB_ENDPOINT_PORT`, `DB_NAME`, `DB_SSL_MODE`, and `CLOUD_SQL_CONNECTION_NAME_REF`.
   - Store admin and DB credentials in Secret Manager, synced to `keycloak-runtime-secrets` through `keycloak-secret-sync-placeholder`.
   - Grant only the Keycloak workload identity Cloud SQL client and Keycloak Secret Manager access.
   - Bootstrap an empty realm/client configuration for the greenfield tenant. Do not restore or import production realm data.

3. Create Cloud SQL PostgreSQL for forensics.
   - Create an empty PostgreSQL instance for forensics with automated backups and PITR.
   - Create database `<forensics-postgres-database>` and user `<forensics-postgres-user>`.
   - Fill `forensics-service-config` placeholders: `FORENSICS_DB_HOST`, `FORENSICS_DB_PORT`, `FORENSICS_DB_NAME`, `FORENSICS_DB_USER`, `FORENSICS_DB_SSLMODE`, and optional proxy/CA fields.
   - Store `FORENSICS_DB_PASSWORD`, `FORENSICS_DB_CA_CERT`, `FORENSICS_SERVICE_JWT_SECRET`, optional `FORENSICS_SERVICE_JWT_SECRETS`, and optional `FORENSICS_PROCESSOR_BEARER_TOKEN` in Secret Manager.
   - Keep `FORENSICS_REDIS_AUTHORITY_STATUS=omitted-from-base-non-authoritative-legacy-vm-env-only`.
   - Run only schema creation for the empty database; do not load old searches, tasks, callbacks, results, evidence, dispatch, or audit rows.

4. Create managed MongoDB.
   - Use private connectivity and TLS.
   - Create separate logical databases or collections per domain: topology/control-plane, dashboard, alerts, analytics/LNPR/LPR, watchlist, recordings, and reports.
   - Create least-privilege users per service and store connection URIs in Secret Manager.
   - Apply indexes and TTL indexes required by service startup or migrations against empty databases only.
   - Do not copy VM MongoDB dumps into this path.

5. Create managed Redis.
   - Use private connectivity, TLS, and dedicated credentials or ACL users where supported.
   - Create endpoint refs for topology, dashboard, alerts, analytics, watchlist, and any explicitly enabled live-video cache path.
   - Enforce TTLs on coordination keys and `MAXLEN` or consumer trimming on streams/lists.
   - Flush/recreate Redis in staging as an acceptance drill. The drill must not lose durable business state.
   - Do not use Redis snapshots or persistence as a business-data backup.

6. Create GCS buckets and prefixes.
   - Create private buckets or cell-scoped buckets for alerts, watchlist, recordings, and reports.
   - Enable versioning where restore needs object-version recovery.
   - Apply lifecycle policy per product retention, not as a replacement for metadata backups.
   - Grant service workload identities only prefix-appropriate read/write/sign permissions.
   - Keep `GCS_PUBLIC_READ=false`; signed URLs are required for private objects.

7. Create Secret Manager entries.
   - Use name templates from `deploy/k8s/base/**/config-secret-bindings.yaml` and SecretProviderClass placeholders.
   - Store only secret values in Secret Manager. ConfigMaps keep non-secret settings and endpoint placeholders.
   - Pin secret versions in overlays or use an explicit operator-approved alias.
   - Do not commit secret values, service account keys, real Secret Manager resource names, or real project IDs.

8. Patch overlays.
   - Fill namespace, workload identity annotations, image tags/digests, config placeholders, endpoint refs, bucket/prefix refs, and secret version refs.
   - Keep base manifests placeholder-only.
   - Keep service-pack enablement and tenant contract state in durable control-plane data, not env-only config.

## Data-Plane Resource Plan

| Resource | Greenfield target | Placeholder refs | Required controls |
| --- | --- | --- | --- |
| Cloud SQL Keycloak | Empty PostgreSQL instance and database | `keycloak-postgres`, `cloud-sql-keycloak`, `CLOUD_SQL_CONNECTION_NAME_REF` | Private endpoint or proxy, automated backups/PITR, Keycloak-only DB user, Keycloak-only Secret Manager access |
| Cloud SQL forensics | Empty PostgreSQL instance and database | `forensics-cloudsql-postgres` | Private endpoint or proxy, automated backups/PITR, forensics-only DB user, schema create only, no Redis authority |
| Managed MongoDB | Private managed cluster with domain databases | `topology-mongodb`, `dashboard-mongodb`, `alerts-mongodb`, `analytics-mongodb`, `watchlist-mongodb`, `recordings-mongodb`, `reports-mongodb` | TLS, least-privilege users, provider backups/PITR, domain indexes, no data import |
| Managed Redis | Private managed Redis endpoint(s) | `topology-redis`, `dashboard-redis`, `alerts-redis`, `analytics-redis`, `watchlist-redis`, live-video `REDIS_URL` when enabled | TLS, ACLs where available, TTL/retention, no public endpoint, no durable authority |
| GCS alerts | Alert snapshot/clip object prefix | `alerts-gcs`, `GCS_ALERTS_BUCKET`, `GCS_ALERTS_PREFIX` | Private bucket, signed URLs, lifecycle/versioning policy, alerts-service prefix IAM |
| GCS watchlist | Face attachment object prefix | `watchlist-gcs`, `GCS_WATCHLIST_BUCKET`, `GCS_WATCHLIST_PREFIX` | Private bucket, signed URLs, lifecycle/versioning policy, watchlist-service prefix IAM |
| GCS recordings | Recording media object prefix | `recordings-gcs`, `GCS_RECORDINGS_BUCKET`, `GCS_RECORDINGS_PREFIX` | Private bucket, signed URLs, lifecycle/versioning policy, recordings-service prefix IAM |
| GCS reports | Generated report file prefix | `reports-gcs`, `GCS_REPORTS_BUCKET`, `GCS_REPORTS_PREFIX` | Private bucket, signed URLs, lifecycle/versioning policy, reports-service prefix IAM |
| Secret Manager | Workload-scoped secret entries | `projects/<gcp-project-id>/secrets/veyviz-<env>-<cell-or-tier>-<service>-<name>/versions/<version>` | Workload Identity access only, no JSON keys, no secret values in Git |

## Secret Manager Entry Inventory

Create these entries with placeholder names only. Values come from the operator secret source.

| Scope | Entries |
| --- | --- |
| `web` | `web-nextauth-secret`, `web-oidc-client-secret` |
| `api-gateway-core` | `api-internal-service-token`, `api-jwt-signing-private-key`, `api-rtsp-publish-jwt-private-key` |
| `topology-service` | `topology-mongo-uri`, `topology-redis-url`, `topology-service-client-ca-private-key` |
| `keycloak` | `keycloak-admin-username`, `keycloak-admin-password`, `keycloak-db-username`, `keycloak-db-password`, optional `keycloak-smtp-password` |
| `api-gateway-alerts` | `api-alerts-internal-service-token`, `api-alerts-metrics-internal-token`, `api-alerts-jwt-signing-private-key`, `api-alerts-ws-ticket-secret` |
| `alerts-service` | `alerts-internal-service-token`, `alerts-mongo-uri`, `alerts-redis-url`, optional `alerts-twilio-auth-token`, optional `alerts-smtp-password` |
| `analytics-service` | `analytics-internal-service-token`, `analytics-mongo-uri`, `analytics-redis-url` |
| `forensics-service` | `forensics-db-password`, `forensics-db-ca-cert`, `forensics-service-jwt-secret`, optional `forensics-service-jwt-secrets`, optional `forensics-processor-bearer-token` |
| `external-ingest` | `external-ingest-bootstrap-token-signing-key`, `external-ingest-webhook-signing-key`, `external-ingest-internal-token`, `external-ingest-service-client-ca-bundle`, `external-ingest-mtls-edge-trust-bundle` |
| `live-video` | `live-video-internal-service-token`, `live-video-ws-ticket-secret`, `live-video-mqtt-password`, `live-video-device-ca-cert`, `live-video-mqtt-client-cert`, `live-video-mqtt-client-key`, `live-video-mqtt-server-cert`, `live-video-mqtt-server-key`, `live-video-mediamtx-webrtc-cert`, `live-video-mediamtx-webrtc-key`, `live-video-turn-static-auth-secret`, `live-video-turn-pass`, `live-video-turn-tls-cert`, `live-video-turn-tls-key`, `live-video-internal-http-ca-cert`, optional `live-video-processor-ai-bearer-token` |
| `recordings-service` | `recordings-internal-service-token`, `recordings-mongo-uri` |
| `reports-service` | `reports-internal-service-token`, `reports-mongo-uri`, `reports-smtp-user`, `reports-smtp-pass`, optional `reports-summary-llm-api-key` |
| `watchlist-service` | `watchlist-internal-service-token`, `watchlist-mongo-uri`, `watchlist-redis-url` |

## Service Pack Wiring Matrix

| Service pack | Config required | Secret required | Endpoint required | Object bucket/prefix | Cache/stream dependency |
| --- | --- | --- | --- | --- | --- |
| `platform-core` | `web-config`, `api-gateway-core-config`, `topology-service-config`, `keycloak-config` | Web, API gateway, topology, and Keycloak entries listed above | `keycloak-postgres`, `topology-mongodb`, `topology-redis`, internal `keycloak` and `topology-service` services | None | `topology-redis` for derived registry/cache and short-lived coordination only |
| `admin-iam` | Inherits `api-gateway-core-config`, `topology-service-config`, `keycloak-config` | Inherits platform-core Keycloak, API gateway, and topology entries | `keycloak-postgres`, `topology-mongodb`, `keycloak`, `api-gateway-core`, `topology-service` | None | No pack-owned Redis; any topology cache remains rebuildable from MongoDB |
| `dashboard` | `web-config`, `api-gateway-core-config`, tenant menu/query projection config from durable control-plane contract | Inherits web and API gateway entries | `dashboard-mongodb`, optional `dashboard-redis`, plus domain service refs for topology, alerts, and analytics | None | `dashboard-redis` may cache dashboard projections only; Mongo/domain services remain authority |
| `site-topology` | `topology-service-config`; media refs when live-video enabled | Inherits topology-service entries, plus live-video entries when media services are enabled | `topology-mongodb`, `topology-redis`, optional `mqtt-bridge`, `vernemq`, `mediamtx` service refs | None | `topology-redis` for AI camera registry projection and bounded events such as `ai:camera:events`; MongoDB owns topology |
| `alerts` | `api-gateway-alerts-config`, `alerts-service-config` | API alerts and alerts-service entries listed above | `alerts-mongodb`, `alerts-redis`, `alerts-service`, `topology-service`, `keycloak` | `alerts-gcs`: `GCS_ALERTS_BUCKET` and `GCS_ALERTS_PREFIX` | `alerts:realtime` pubsub on `alerts-redis`; no retention, API refresh recovers missed UI updates |
| `analytics` | `analytics-service-config`, `analytics-mongo-authority-placeholders`, `analytics-redis-stream-placeholders` | Analytics-service entries listed above | `analytics-mongodb`, `analytics-redis`, `alerts-service`, `topology-service`, `api-gateway-core`, `keycloak` | None owned; evidence URLs may reference alerts, recordings, or watchlist objects | Bounded `analytics:perimeter`, `analytics:footfall`, optional `analytics:stream`; MongoDB owns accepted events/history |
| `lnpr` | Reuses `analytics-service-config`, `analytics-lnpr-compatibility-placeholders`, analytics Mongo/Redis stream profiles | Analytics-service entries, plus external-ingest machine auth entries for canonical producer path | `analytics-mongodb`, `analytics-redis`, `external-ingest`, `/ingest-api/api/lpr/recognitions`, API gateway human analytics routes | None owned; evidence may point at existing object stores | `analytics:lnpr` compatibility stream only, bounded by `LNPR_STREAM_MAXLEN` or `REDIS_STREAM_MAXLEN`; MongoDB owns `lnpr_events`, sessions, policies, and purposes |
| `external-ingest` | `ingest-bootstrap-config`, `ingest-api-config`, machine ingress and CA binding profiles | External-ingest entries listed above | `/ingest-bootstrap`, `/ingest-api`, service-client CA bundle, `api-gateway-core`, optional `api-gateway-alerts` route handoff | None | None. Direct Redis ingest is forbidden; machine ingest must use service-client mTLS and domain APIs |
| `forensics` | `forensics-service-config`, Cloud SQL, processor callback, and source allowlist profiles | Forensics-service entries listed above | `forensics-cloudsql-postgres`, processor endpoint/callback, approved source allowlists, API gateway callback routes, topology service-client authority | None owned; reads only approved recording/watchlist/processor evidence URLs | None rendered by base. Redis durable state is forbidden |
| `live-video` | `signaling-config`, `mqtt-bridge-config`, `vernemq-config`, `mediamtx-config`, `turn-config`, `live-transcoder-config`, `cloud-processor-config`, runtime ConfigMaps | Live-video entries listed above | `signaling`, `mqtt-bridge`, `vernemq`, `mediamtx`, `turn`, `live-transcoder`, optional `cloud-processor`, internal `api-gateway-core`, optional AI endpoint | None | MQTT topics and runtime ConfigMaps for media control; optional `mqtt-bridge` `REDIS_URL` is transient frame/state cache only |
| `recordings` | `recordings-service-config`, Mongo metadata, GCS object store, signed URL profiles | Recordings-service entries listed above | `recordings-mongodb`, API gateway route group, service-client recordings ingest | `recordings-gcs`: `GCS_RECORDINGS_BUCKET` and `GCS_RECORDINGS_PREFIX` | None in phase 1 |
| `reports` | `reports-service-config`, report settings, GCS, SMTP, optional LLM, and ClamAV profiles | Reports-service entries listed above | `reports-mongodb`, API gateway route group, optional `reports-smtp`, optional `reports-summary-llm`, `clamav-upload-scan` | `reports-gcs`: `GCS_REPORTS_BUCKET` and `GCS_REPORTS_PREFIX` | No durable Redis. Optional cache/lease only after distributed lock/idempotent runner exists; keep replicas at one until then |
| `watchlist` | `watchlist-service-config`, watchlist config-secret binding, upload scan dependency | Watchlist-service entries listed above | `watchlist-mongodb`, `watchlist-redis`, API gateway route group, topology service-client authority, optional `clamav-upload-scan` | `watchlist-gcs`: `GCS_WATCHLIST_BUCKET` and `GCS_WATCHLIST_PREFIX` | `watchlist:change:stream` and `watchlist:upload:stream` on `watchlist-redis`; cache/change stream only, rebuild from MongoDB and GCS |

## Endpoint Fill Checklist

| Placeholder | Fill with | Must not contain |
| --- | --- | --- |
| `KC_DB_URL` | JDBC URL to private Keycloak PostgreSQL endpoint or proxy | Public database host, password |
| `CLOUD_SQL_CONNECTION_NAME_REF` | Cloud SQL connection reference placeholder resolved by overlay | Real project ID in base |
| `FORENSICS_DB_HOST` | Private forensics PostgreSQL endpoint or local proxy host | Public database host |
| `MONGO_HOST` / `MONGO_PORT` | Private managed MongoDB endpoint for workload database | Credentials or URI passwords |
| `MONGO_URI` files | Secret Manager backed URI mounted as file | Literal value in ConfigMap or Git |
| `REDIS_HOST` / `REDIS_PORT` | Private managed Redis endpoint | Public Redis host |
| `REDIS_URL` / `WATCHLIST_REDIS_URL` files | Secret Manager backed Redis URI mounted as file | Durable-state claim |
| `GCS_PROJECT_ID` | Project placeholder resolved by overlay | Real project ID in base |
| `GCS_*_BUCKET` | Bucket placeholder resolved by overlay | Real bucket name in base |
| `GCS_*_PREFIX` | Tenant or cell scoped prefix | Cross-tenant shared writable prefix |
| Processor and webhook URLs | Approved endpoint placeholders resolved by overlay | Real processor host in base |

## Redis Non-Authority Rules

Every Redis consumer must declare:

- Owner workload.
- Redis class: cache, coordination, or stream/replay.
- Durable authority in PostgreSQL, MongoDB, or GCS.
- TTL, `MAXLEN`, or trim rule.
- Redis loss behavior.
- Duplicate and missed-delivery behavior.

Required greenfield defaults:

| Redis surface | Owner | Allowed use | Retention | Durable rebuild source |
| --- | --- | --- | --- | --- |
| `topology-redis` | `topology-service` | Derived AI camera registry, short-lived coordination | TTL or bounded event stream | Topology/control-plane MongoDB |
| `dashboard-redis` | Dashboard/web/API surface | Optional projection cache | TTL required | Domain services and control-plane MongoDB |
| `alerts-redis` | `alerts-service` | `alerts:realtime` pubsub | No retention; UI/API refresh required | Alerts MongoDB and alerts GCS prefix |
| `analytics-redis` | `analytics-service` | `analytics:perimeter`, `analytics:footfall`, optional `analytics:stream`, `analytics:lnpr` compatibility | `MAXLEN` or consumer trim required | Analytics MongoDB |
| `watchlist-redis` | `watchlist-service` | Cache, `watchlist:change:stream`, `watchlist:upload:stream` | `WATCHLIST_CHANGE_STREAM_MAXLEN`, default 20000 | Watchlist MongoDB and watchlist GCS prefix |
| Live-video Redis, when enabled | `mqtt-bridge` | Transient frame/state cache or websocket fanout | TTL required | Live media services and control-plane state |

Redis recreation acceptance: after seeding greenfield workflows, flush or recreate Redis in staging, restart dependent workloads, and confirm no durable business data is lost. Failed cache rebuild or stream resume is a service readiness issue, not a reason to promote Redis to authority.

## Greenfield Validation

- Keycloak: login, token mint, admin console, and realm/client readback pass against empty Cloud SQL PostgreSQL.
- Forensics: schema exists, service starts, search/task/callback/result/audit tables are writable, and no Redis endpoint is required.
- MongoDB: topology, alerts, analytics/LNPR, watchlist, recordings, reports, and dashboard/domain databases accept empty-state writes and expected indexes.
- GCS: sample private object write/read/sign checks pass for alerts, watchlist, recordings, and reports prefixes.
- Secret Manager: each workload starts with SecretProviderClass or ExternalSecret refs only; no secret value appears in rendered GitOps output.
- Redis: all streams/lists are bounded, coordination keys expire, and Redis flush/recreate causes no critical data loss.
- Ingress: public browser routes, private machine media routes, and external ingest mTLS routes remain separated.
- Reports: `reports-service` stays singleton until distributed locking or idempotent job execution is implemented.
- Watchlist: acceptance is blocked until MongoDB owns people, faces, matches, subscribers, sync config, and signing settings; Redis may only cache or transport changes.

## Explicit Non-Goals

- No VM to GKE data migration.
- No MongoDB to PostgreSQL rewrite.
- No object payload import.
- No Redis persistence rescue.
- No Secret Manager value generation in Git.
- No public database or Redis endpoint.
- No JetStream adoption in phase 1.
- No gate actuation or hardware-control implementation.
