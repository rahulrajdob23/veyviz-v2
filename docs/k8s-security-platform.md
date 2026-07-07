# Kubernetes Security Platform

## Purpose

This is the phase 1 operating guide for Veyviz Hub security platform services on
GKE Standard.

It implements ADR-007 and covers only:

- Workload Identity Federation for GKE
- Google Cloud Secret Manager
- selective Istio
- Velero
- native database and object backup/restore

It does not implement manifests, Helm charts, Terraform, or application code.

## Phase 1 Boundary

Phase 1 keeps the storage split from ADR-004:

- Cloud SQL PostgreSQL for Keycloak and forensics
- managed MongoDB for topology/control-plane, alerts, analytics, watchlist,
  recordings, and reports metadata
- GCS for alert, watchlist, recording, report, and forensics evidence objects
- managed Redis for transient cache, coordination, bounded streams, and pubsub

Phase 1 also keeps the ADR-006 rule that Redis is not a business-data restore
source.

## Identity Model

Use Workload Identity Federation for GKE for every pod that calls Google Cloud
APIs.

Naming convention:

| Item | Convention |
| --- | --- |
| Namespace | `veyviz-<env>-<cell-or-tier>` |
| Kubernetes service account | `<workload>` |
| Google service account | `veyviz-<env>-<cell-or-tier>-<workload>@<project>.iam.gserviceaccount.com` |
| Secret prefix | `veyviz-<env>-<cell-or-tier>-<service>-<name>` |

Examples:

- `veyviz-prod-shared-api-gateway-core`
- `veyviz-prod-shared-recordings`
- `veyviz-prod-cell-oasis-watchlist`

Rules:

- no production workload uses the node service account for application access
- no production workload uses a service-account JSON key
- no Google service account has project-wide editor/admin permissions
- no workload receives project-wide Secret Manager accessor
- no workload receives bucket-wide admin when prefix/object user is enough
- each premium cell can have its own Google service accounts and IAM bindings
- shared-tier workloads can use shared service accounts only when tenant data
  isolation is enforced by the application and storage prefix policy

## WIF Access Matrix

| Workload | Google service account purpose | Required access |
| --- | --- | --- |
| `web` | Web runtime identity | Read web/session/OIDC secrets only. |
| `api-gateway-core` | API edge identity | Read API, Keycloak, internal-token, JWT/signing, and RTSP token secrets. Add object signing only if gateway generates signed URLs. |
| `topology-service` | Tenant/control-plane identity | Read Mongo/Redis connection secrets, device CA private key, service-client CA private key, and connectivity automation secrets if enabled. |
| `alerts-service` | Alert metadata/object identity | Read service secrets; read/write alert object prefix; sign alert URLs only if it owns URL generation. |
| `recordings-service` | Recording object identity | Read service secrets; read/write recording object prefix; sign playback URLs only if it owns URL generation. |
| `watchlist-service` | Watchlist metadata/object identity | Read service secrets; read/write watchlist face prefix; no Redis durable authority. |
| `reports-service` | Report object identity | Read service secrets; read/write report prefix; sign report URLs only if it owns URL generation. |
| `analytics-service` | Analytics runtime identity | Read Mongo/Redis/LNPR compatibility secrets. Avoid object access unless implementation requires it. |
| `forensics-service` | Forensics DB/evidence identity | Cloud SQL client for forensics DB; read/write forensics-owned prefixes; read approved evidence prefixes; read processor/callback secrets. |
| `keycloak` | Identity provider identity | Cloud SQL client for Keycloak DB; read admin, DB, client, and SMTP secrets. |
| `mqtt-bridge` and `signaling` | Machine/media control identity | Read MQTT, TLS, and bridge secrets only. |
| `MediaMTX`, `TURN`, `cloud-processor`, `live-transcoder` | Media runtime identity | Read only required media credentials, private keys, and processor secrets. |
| `runtime-config-controller` | Kubernetes reconciliation identity | Prefer Kubernetes RBAC only; add Secret Manager access only for unavoidable DB/config secrets. |
| Secret Manager CSI or External Secrets controller | Secret delivery identity | Read only namespace/cell-approved secrets. |
| `velero` | Cluster recovery identity | Backup bucket access and volume snapshot permissions. No application Secret Manager access. |

## Secret Manager Contract

Secret Manager is the source of truth for real application secrets.

Keep these in Secret Manager:

- Keycloak admin password, admin basic-auth hash, DB password, client secrets,
  bridge secrets, demo bootstrap passwords when enabled
- `NEXTAUTH_SECRET`
- MongoDB credentials or credential-bearing URI
- Redis primary and service-specific credentials
- AI/occupancy Redis writer credential
- forensics DB password and processor bearer token
- internal service token and metrics internal token
- MQTT passwords and TLS client private keys
- RTSP publish JWT private key
- MediaMTX read/publish passwords
- TURN user and CLI passwords
- SMTP password and Twilio auth token
- billing API key
- device CA private key and service-client CA private key
- Tailscale OAuth client secret, short-lived auth-key seed material, and VPN PSKs
  if connectivity automation stores them
- legacy `VAULT_TOKEN` until that path is retired

Do not keep these as application secrets:

- service-account JSON keys
- project IDs
- bucket names and prefixes
- public URLs, hosts, and ports
- public Keycloak realm, issuer, JWKS URL, and public client ID
- Redis stream names and retention settings
- capability/menu/deployment contracts
- public CA certificates
- Secret Manager secret names

## Secret Delivery Rules

Preferred delivery:

1. Secret Manager CSI file mount.
2. External Secrets-style Kubernetes `Secret` sync only for applications that
   require env vars or `Secret` references.
3. Direct SDK reads only for services that already need runtime secret refresh.

Operational rules:

- label synced Kubernetes `Secrets` with `velero.io/exclude-from-backup=true`
- never log secret values or rendered env files
- annotate deployments with secret version IDs used for release tracking
- rotate by adding a new Secret Manager version, restarting only affected
  workloads, then disabling the old version after validation
- use separate secrets per environment and cell

## Istio Phase 1 Scope

Istio is opt-in. Default namespace injection stays disabled.

### Enable

| Namespace or surface | Workloads | Controls |
| --- | --- | --- |
| Control-plane HTTP surface | `web`, `api-gateway-core`, topology, alerts, analytics, watchlist, recordings, reports, integration dispatcher | Sidecars after smoke tests, `PeerAuthentication` `STRICT` only inside the participating boundary, `AuthorizationPolicy` for service-to-service calls. |
| Public HTTPS control-plane ingress | Web/API ingress if ADR-005 chooses Istio ingress | Gateway TLS policy, route policy, telemetry. |
| Public mTLS machine-auth ingress | Service-client or external machine APIs selected by `connectivity.mode=public-mtls` | mTLS at ingress, separate policy from human OIDC auth. |
| Keycloak HTTP path | Keycloak app/admin HTTP routes | Enable only after login, token mint, JWKS, admin-gate, and health checks pass with sidecars. |

### Disable

| Namespace or surface | Workloads or protocols |
| --- | --- |
| Media plane | MediaMTX, RTSP, RTP/RTCP, WebRTC media, TURN UDP/TCP relay, live transcoder media paths. |
| Broker/data plane | VerneMQ, raw MQTT listeners, MQTT client-cert broker paths. |
| Stateful data | Redis, MongoDB, PostgreSQL, Cloud SQL connectors/proxies, managed database endpoints. |
| Runtime config controller | `runtime-config-controller` until implementation and tests prove value. |
| Observability/security utilities | Loki, Promtail, ClamAV unless a later ADR opts them in. |
| Customer connectivity | customer connectors, DVR/NVR traffic, Tailscale path, customer VPN path. |

Phase 1 must not apply cluster-wide `STRICT` mTLS. Apply `STRICT` only to
selectors/namespaces where every caller and callee has a sidecar and a passing
smoke test.

## Velero Scope

Velero backs up cluster state for recovery and migration support.

Include:

- namespaces
- service accounts and RBAC
- deployments, statefulsets, daemonsets, jobs, cronjobs
- services, gateways, ingress resources, network policies
- HPAs, PDBs, config maps without secret data
- Istio, certificate, SecretProviderClass, ExternalSecret, and platform CRDs
- runtime-config-controller request/status/generated config objects
- selected non-database PVCs
- manual pre-cutover and pre-migration cluster snapshots

Exclude:

- Secret Manager secret values
- synced Kubernetes `Secrets`
- service-account tokens
- service-account JSON keys
- Cloud SQL data
- managed MongoDB data
- GCS object payloads
- Redis business data
- self-managed database PVs as authoritative backup source
- node-local caches and rebuildable temp data

Velero storage:

- one GCS backup bucket per environment or cluster trust boundary
- restricted IAM for `velero` Google service account
- retention policy and audit logging enabled
- encryption at rest
- restore drill in staging before production cutover

Velero can snapshot database PVCs only as an extra fast-recovery aid for a
self-managed database exception. Native database backup is still mandatory.

## Native Backup Scope

| Store | Required backup | Required restore drill |
| --- | --- | --- |
| Keycloak Cloud SQL PostgreSQL | automated backups and PITR; logical dump and realm export before cutover | restore clone; verify login, token mint, JWKS, admin console, realm/client readback |
| Forensics Cloud SQL PostgreSQL | automated backups and PITR; `pg_dump` before schema-risk changes | restore clone; verify searches, tasks, callbacks, results, evidence, dispatch/outbox, audit |
| Managed MongoDB | provider continuous backup/PITR where available; `mongodump --archive --gzip` before cutover | restore staging DB; verify tenant contract, topology, alerts, analytics, watchlist, recordings, reports |
| GCS object buckets | versioning or replication where required; lifecycle policy; inventory/manifests for critical prefixes | restore sample alert, face, recording, report, and forensics evidence objects; verify signed URLs |
| Redis | managed HA/snapshot for availability only | flush/recreate; verify no critical data loss and projections rebuild |
| Secret Manager | version history, IAM audit, rotation records | roll back or reissue version; restart affected workload; verify intended version |
| Self-managed DB exception | database-native logical/physical backup to GCS | restore through native DB process before using any Velero PV snapshot |

## Restore Order

Use this order for a cluster recovery drill:

1. Recreate or repair GKE cluster, node pools, network, WIF base config, backup
   bucket access, and Secret Manager IAM.
2. Reapply GitOps source for namespaces, controllers, RBAC, CRDs, and baseline
   manifests.
3. Restore Velero backup for cluster objects and selected non-database PVs that
   are not already reconstructed by GitOps.
4. Restore Cloud SQL PostgreSQL clones or point-in-time instances for Keycloak
   and forensics.
5. Restore managed MongoDB to a staging target, validate, then promote or
   repoint according to the incident plan.
6. Restore required GCS object versions or replicas.
7. Recreate or fail over Redis and let services rebuild caches/projections.
8. Roll Secret Manager versions forward or back as required.
9. Run runtime, login, protected-route, domain readback, object signed-URL, and
   Redis-loss validation checks.

Do not restore production by importing Velero database PV snapshots before
native database restore validation.

## Validation Gates

Before phase 1 production acceptance:

- WIF audit shows no production service-account JSON key mounts.
- IAM audit shows no project-wide editor/admin grants to workload identities.
- Secret Manager audit shows per-workload access only.
- Kubernetes `Secrets` sourced from Secret Manager are excluded from Velero.
- Istio injection report shows only approved phase 1 participants.
- Control-plane Istio mTLS smoke passes where `STRICT` is enabled.
- Media, broker, and database workloads run without Istio sidecars.
- Velero restore drill recovers cluster objects and selected non-DB PVs in
  staging.
- Keycloak Cloud SQL restore drill passes identity checks.
- Forensics Cloud SQL restore drill passes record readback checks.
- Managed MongoDB restore drill passes tenant/domain readback checks.
- GCS object restore drill passes signed URL checks.
- Redis flush/recreate drill passes without critical business-data loss.
- Watchlist Redis-only durable authority is removed or phase 1 remains blocked.

## Known Gaps

- ADR-005 Connectivity and Ingress Model is still missing, so public ingress
  ownership and exact `public-mtls` gateway placement remain provisional.
- The VM backup runbook is Docker Compose scoped. Kubernetes needs a separate
  dated restore drill record once manifests exist.
- VM env examples still expose `GOOGLE_APPLICATION_CREDENTIALS` and legacy
  `VAULT_TOKEN` compatibility fields. Kubernetes production must use WIF and
  retire vault compatibility when dependent workflows are gone.
- Watchlist durable Redis usage remains a blocker from ADR-004 and ADR-006 until
  MongoDB/GCS authority is implemented and proven by a Redis-loss drill.
