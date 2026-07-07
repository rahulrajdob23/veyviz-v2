# ADR-007 Security Platform: WIF, Secret Manager, Istio, Velero, Backups

## Status

Accepted for phase 1 design. Implementation not started in this ADR.

## Context

The Kubernetes migration supervisor pack requires the phase 1 security and
recovery platform to settle before broad code migration.

This ADR builds on:

- ADR-001 `TenantDeploymentProfile`
- ADR-002 `CapabilityPack` and `ServicePack`
- ADR-003 `runtime-config-controller`
- ADR-004 phase 1 storage strategy
- ADR-006 Redis stability and eventing strategy

The locked rules are:

- use Workload Identity Federation for GKE where possible
- use Google Cloud Secret Manager for real application secrets
- keep human auth and machine auth separate
- use Istio selectively, not as a full phase 1 mesh
- use Velero for cluster object and PV recovery, not as the only DB backup
- keep Redis transient and non-authoritative
- preserve database-native backup and restore for PostgreSQL, MongoDB, and
  object payloads

## Decision

Phase 1 uses a layered model:

1. Workload Identity Federation for GKE is the only normal way pods receive
   Google Cloud API identity.
2. Google Cloud Secret Manager is the source of truth for application secrets.
3. Kubernetes `Secrets` are only delivery/cache objects created by a Secret
   Manager CSI driver or an External Secrets-style reconciler when an
   application cannot consume mounted files directly.
4. Istio is opt-in. Sidecar injection is disabled by default and enabled only
   for documented HTTP control-plane and machine-auth surfaces.
5. Velero protects Kubernetes objects and non-database PVs for cluster recovery.
6. PostgreSQL, MongoDB, GCS object data, Redis recovery behavior, and Secret
   Manager version rollback are covered by native backup and restore paths.

Service-account JSON keys are not application secrets and must not be mounted
into production pods.

## WIF Usage

Phase 1 uses Workload Identity Federation for GKE with namespace-scoped
Kubernetes service accounts mapped to least-privilege Google service accounts.

The identity shape is:

- one Kubernetes service account per workload or closely related workload group
- one Google service account per workload, environment, and cell where practical
- no shared default Google service account for all pods
- no project-wide `roles/editor`
- no project-wide Secret Manager accessor
- no long-lived service-account key files

Suggested naming:

- namespace: `veyviz-<env>-<cell-or-tier>`
- Kubernetes service account: `<workload>`
- Google service account:
  `veyviz-<env>-<cell-or-tier>-<workload>@<project>.iam.gserviceaccount.com`

### Workload Identity Matrix

| Workload group | WIF requirement | Minimum Google Cloud access |
| --- | --- | --- |
| `web` | Required if it reads Google Cloud secrets directly | Secret Manager access only to web secrets such as `NEXTAUTH_SECRET` and OIDC client secret values. No GCS writer role. |
| `api-gateway-core` and API edge services | Required | Secret Manager access to API, token, JWT, Keycloak, RTSP signing, and internal-service secrets. GCS/signing access only when that service directly creates signed URLs. |
| `topology-service` and control-plane services | Required | Secret Manager access to Mongo/Redis credentials, device/service-client CA private keys, and optional connectivity automation secrets. No broad storage admin. |
| `alerts-service` | Required | Secret Manager access to service secrets; object access to alert snapshot/clip bucket or prefix; signing permission only if it creates signed URLs. |
| `recordings-service` | Required | Secret Manager access to service secrets; object access to recording bucket or prefix; signing permission only if it creates signed URLs. |
| `watchlist-service` | Required | Secret Manager access to service secrets; object access to watchlist face bucket or prefix. Durable watchlist metadata remains MongoDB-backed. |
| `reports-service` | Required | Secret Manager access to report service secrets; object access to report bucket or prefix. |
| `analytics-service` | Required if it reads managed secrets directly | Secret Manager access to Mongo/Redis/LNPR compatibility credentials. No GCS authority unless an implementation proves direct evidence-object access is required. |
| `forensics-service` | Required | Secret Manager access to forensics secrets; Cloud SQL client access for the forensics PostgreSQL database; read access to approved evidence buckets/prefixes; write access only to forensics-owned artifact prefixes. |
| `keycloak` | Required | Cloud SQL client access for Keycloak PostgreSQL; Secret Manager access to Keycloak admin, DB, SMTP, and client secrets. |
| `mqtt-bridge`, `signaling`, `cloud-processor`, `live-transcoder`, `MediaMTX`, `TURN` | Required only for the services that read GCP secrets or objects | Secret Manager access to only their MQTT, TLS, RTSP, TURN, or processor credentials. No blanket storage role. |
| `runtime-config-controller` | Not required by default | Prefer Kubernetes RBAC only. Add Secret Manager access only if the implementation cannot receive database connection data through its namespace delivery mechanism. |
| Secret delivery controller or Secret Manager CSI identity | Required | Secret Manager `secretAccessor` only on the exact secrets allowed for the namespace/cell. |
| `velero` | Required | Backup bucket access and volume snapshot permissions. No application Secret Manager access. |
| CI/CD deployer | Required for cloud deploys | WIF from the CI identity to a deployer service account. No checked-in or stored JSON key. |

If a workload only talks to in-cluster services and does not access Google Cloud
APIs directly, it can run without a Google service account binding.

## Secret Manager Scope

An application secret is any value an application must receive at runtime to
authenticate, sign, decrypt, connect to a protected service, or prove identity.

Application secrets remain in Secret Manager in phase 1.

### Secrets That Remain Application Secrets

| Secret family | Examples |
| --- | --- |
| Database credentials | Keycloak PostgreSQL password, forensics PostgreSQL password, MongoDB credentials or credential-bearing URI, migration/cutover logical dump credentials. |
| Redis credentials | primary Redis password, service-specific Redis URLs with credentials, AI/occupancy writer password, watchlist Redis compatibility credential. |
| Identity and session secrets | `NEXTAUTH_SECRET`, Keycloak admin password, Keycloak admin basic-auth hash, Keycloak client secrets, Keycloak bridge/client secrets, demo bootstrap passwords when enabled. |
| Internal service auth | `INTERNAL_SERVICE_TOKEN`, service-client shared tokens that have not yet moved to mTLS/JWT exchange, metrics internal token. |
| Signing keys | RTSP publish JWT private key, service-client CA private key, device CA private key, webhook signing keys, any private key used for application-layer JWT or certificate signing. |
| Media and broker credentials | MQTT passwords, VerneMQ internal-user passwords if used, MediaMTX read/publish passwords, TURN user password, TURN CLI password, TLS client private keys. |
| External provider credentials | Twilio auth token, SMTP password, billing API key, forensics processor bearer token, Tailscale OAuth client secret or short-lived auth-key seed material, Cloud VPN/IPsec PSKs when automated. |
| Legacy secrets pending retirement | `VAULT_TOKEN` and any legacy vault playback token while compatibility remains. |

### Values That Are Not Application Secrets

These belong in `ConfigMaps`, `TenantDeploymentProfile`, GitOps values, or
generated runtime `ConfigMaps`:

- public hostnames, internal service DNS names, and ports
- GCP project IDs
- GCS bucket names and object prefixes
- Redis stream names, TTLs, max lengths, and trim intervals
- Keycloak realm names, public issuer URLs, public client IDs, and JWKS URLs
- capability pack, service pack, menu projection, environment profile,
  connectivity mode, and isolation tier
- public CA certificates and certificate chains
- Kubernetes resource names and Secret Manager resource names
- generated VerneMQ ACLs when they contain only users/topics/permissions and no
  password material

`GOOGLE_APPLICATION_CREDENTIALS` must not point at a mounted JSON service
account key in Kubernetes. If an application library still requires that shape,
phase 1 treats it as a migration blocker for that workload.

## Secret Delivery

Preferred order:

1. Use the GKE Secret Manager CSI integration to mount secret values as files
   when the application can consume file-mounted secrets.
2. Use an External Secrets-style reconciler only when an existing application
   requires environment variables or Kubernetes `Secret` references.
3. Label generated Kubernetes `Secrets` so Velero excludes secret values from
   cluster backups.
4. Roll secrets by adding new Secret Manager versions and triggering a narrow
   rollout of only the affected workloads.

Production rollouts should record the Secret Manager version used by each
workload in a pod annotation, deployment annotation, or release artifact. Do not
write secret values to annotations, logs, ConfigMaps, ADRs, runbooks, or GitOps
repositories.

## Selective Istio Scope

Phase 1 installs or reserves an Istio control plane only for targeted traffic
controls. It does not make every workload a mesh participant.

Namespace sidecar injection is disabled by default. Mesh participation is
enabled by explicit namespace or pod labels for the workloads listed below.

### Enabled In Phase 1

| Surface | Istio phase 1 use | Reason |
| --- | --- | --- |
| Public HTTPS control-plane ingress | Enable Istio ingress gateway if ADR-005 selects Istio for ingress; otherwise keep this as the supported Istio path for later ingress adoption. | Central TLS policy, routing, authz policy, and telemetry for web/API control-plane traffic. |
| `public-mtls` machine-auth API ingress | Enable at the Istio gateway or dedicated machine-auth ingress when public mTLS is selected by tenant connectivity mode. | Machine auth is a separate trust boundary from human OIDC auth. |
| Internal HTTP control-plane services | Enable sidecars for `api-gateway-core`, topology, alerts, analytics, watchlist, recordings, reports, and integration dispatcher after smoke tests pass. Use namespace or workload-level `PeerAuthentication` `STRICT` only for participating services. | Adds mTLS, authorization policy, and service-to-service telemetry where protocol risk is low. |
| Keycloak HTTP app path | Enable only after OIDC login, token mint, JWKS, admin-gate, and health checks pass with sidecars. | Identity traffic benefits from policy and telemetry, but regression risk must be tested. |

### Disabled In Phase 1

| Surface | Reason |
| --- | --- |
| Media plane: `MediaMTX`, RTSP, RTP/RTCP, WebRTC media, TURN UDP/TCP relays, and live transcoder media paths | Protocol and latency risk is too high for phase 1. Keep media connectivity explicit through Tailscale, customer VPN, dual mode, or public mTLS decisions outside the mesh. |
| MQTT broker and MQTT data plane: VerneMQ and raw MQTT listener traffic | Broker protocol behavior, client cert handling, and ACL reload behavior should not be coupled to sidecar injection in phase 1. |
| Redis, MongoDB, PostgreSQL, and managed database connectors | Database transport security, network controls, and managed-service IAM are handled outside Istio. Velero and native database backups must remain independent of mesh state. |
| `runtime-config-controller` | It already has a tight namespace-scoped Kubernetes API surface and should avoid sidecar complexity until the controller exists and is tested. |
| Batch/security/observability utilities such as ClamAV, Loki, and Promtail | They do not need mesh semantics for phase 1 acceptance. |
| Customer-site connectors and DVR/NVR traffic | These are connectivity-mode concerns, not cluster service-mesh concerns. |

Cluster-wide `STRICT` mTLS is prohibited in phase 1. Apply `STRICT` only inside
the explicit control-plane mesh boundary after every caller and callee on that
path has a sidecar.

## Velero Scope

Velero is the cluster recovery tool, not the database recovery tool.

Phase 1 Velero backs up:

- namespaces, service accounts, roles, role bindings, deployments, statefulsets,
  daemonsets, services, jobs, cronjobs, HPAs, PDBs, network policies, gateway and
  ingress resources, and non-secret ConfigMaps
- selected CRDs and custom resources required to reconstruct platform behavior,
  such as SecretProviderClass/ExternalSecret objects, certificate resources,
  Istio resources, and runtime-config-controller request/status/generated
  objects
- non-database PVCs when the workload has no stronger native backup path
- manual pre-cutover and pre-migration snapshots of Kubernetes object state

Phase 1 Velero does not back up as the authoritative source:

- Cloud SQL PostgreSQL data
- managed MongoDB data
- GCS object payloads for alerts, watchlist, recordings, reports, or forensics
- Redis business data
- Secret Manager secret values
- service-account tokens or service-account JSON keys
- database PVs when self-managed DBs are used; those PV snapshots may be kept
  only as a fast recovery aid and never as the only restore path

Velero backup storage must be a GCS bucket with restricted IAM, retention, audit
logging, and encryption. The Velero Google service account must not be able to
read application secrets from Secret Manager.

## Native Backup And Restore Scope

The phase 1 recovery source of truth is:

| Store | Backup source of truth | Restore source of truth | Required validation |
| --- | --- | --- | --- |
| Cloud SQL PostgreSQL: Keycloak | Cloud SQL automated backups and PITR; logical dump and realm export before cutover or risky migrations. | Restore backup/PITR to clone first; promote only after validation. | Login, token mint, JWKS, admin console, realm/client readback. |
| Cloud SQL PostgreSQL: forensics | Cloud SQL automated backups and PITR; logical `pg_dump` before cutover or schema-risk changes. | Restore to clone; point staging forensics service at clone. | Search, task, callback, result, evidence, dispatch/outbox, and audit records readable. |
| Managed MongoDB | Provider continuous backup/PITR where available; `mongodump --archive --gzip` before cutover. | Restore to staging cluster or database before production promotion. | Topology, tenant contract, alerts, analytics, watchlist, recordings, and reports records readable with indexes. |
| GCS buckets | Object versioning or replication where required; lifecycle policy; inventory/manifests for critical prefixes. | Restore object generation/version or replica. | Signed URLs work for sample alert, face, recording, report, and forensics evidence objects. |
| Redis | Managed HA/snapshot only for availability. No business-data restore. | Recreate, flush, or fail over; services rebuild from PostgreSQL, MongoDB, and GCS. | Redis flush/recreate causes no critical business-data loss. |
| Secret Manager | Secret version history, IAM audit, and controlled rotation records. | Roll back to previous version or reissue secret, then restart affected workloads narrowly. | Affected pods read intended version and no secret appears in repo/logs. |
| Self-managed database exception | Database-native logical/physical backup to GCS plus restore drill. | Native database restore first; Velero PV snapshot only optional aid. | Same domain readback checks as managed equivalent. |

## Consequences

Positive:

- removes service-account key distribution from normal Kubernetes runtime
- makes cloud access auditable through IAM and workload identity
- keeps real secrets out of GitOps and cluster backups
- avoids phase 1 mesh regressions on media, broker, and stateful protocols
- separates cluster recovery from database and object-store recovery
- aligns backup strategy with ADR-004 and ADR-006

Tradeoffs:

- more Google service accounts and IAM bindings must be managed
- some existing applications may need small config changes to read mounted
  secrets instead of environment variables
- Istio coverage starts narrower than a full zero-trust mesh
- restore drills must cover both Velero and native datastore restores

## Known Blockers And Contradictions

- ADR-005 Connectivity and Ingress Model is not present on this branch. This ADR
  can define selective Istio scope, but final ingress ownership for public HTTPS
  and `public-mtls` still depends on ADR-005.
- ADR-004 and ADR-006 identify watchlist Redis-only durable state as a phase 1
  blocker. This ADR assumes watchlist authority moves to MongoDB/GCS before
  phase 1 acceptance.
- The current VM backup runbook includes Redis and MQTT snapshots. In
  Kubernetes phase 1, those snapshots are availability aids only and must not be
  treated as critical business-data restore paths.
- Existing VM env examples still include `GOOGLE_APPLICATION_CREDENTIALS` and
  `VAULT_TOKEN` compatibility fields. Kubernetes phase 1 must replace service
  account key use with WIF and keep legacy vault tokens only while a dependent
  workflow still exists.

## Acceptance Criteria

- Every workload that calls Google Cloud APIs uses Workload Identity Federation
  for GKE or has a documented exception with a removal plan.
- No production pod mounts a service-account JSON key.
- Every Google service account is scoped to the exact API/resources the workload
  needs.
- Every application secret is in Secret Manager, not GitOps, ConfigMaps,
  `TenantDeploymentProfile`, or committed env files.
- Generated Kubernetes `Secrets` are excluded from Velero backups.
- Istio sidecar injection is disabled by default and enabled only on documented
  phase 1 control-plane or machine-auth surfaces.
- No phase 1 media-plane, broker, Redis, MongoDB, PostgreSQL, or TURN workload
  depends on Istio sidecar injection.
- Velero restore drill can recover cluster objects and selected non-DB PVs
  without restoring application secrets from the Velero archive.
- Cloud SQL Keycloak restore drill passes login/token/admin validation.
- Cloud SQL forensics restore drill passes record readback validation.
- Managed MongoDB restore drill passes tenant/domain sample readback validation.
- GCS object restore drill passes signed URL validation for all object-owning
  domains.
- Redis flush/recreate drill passes without critical business-data loss.
- Backup and restore evidence records exact backup source, restore target,
  commands or automation path, validation checks, and residual gaps.
