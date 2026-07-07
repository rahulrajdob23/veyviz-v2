# Greenfield GKE Bootstrap Runbook

## Purpose

This runbook prepares a greenfield GKE Standard regional bootstrap lane for the
2-day Veyviz enterprise handover candidate.

Scope:

- Bootstrap a new Kubernetes environment from the phase 1 scaffold.
- Prove local and GKE dev smoke paths before any tenant traffic.
- Keep all cloud identifiers, regions, DNS names, buckets, and secrets as
  operator-provided placeholders.

Out of scope:

- Data migration.
- Production traffic cutover.
- VM/Compose decommissioning.
- Real customer DNS, real secrets, or real bucket names in Git.

## Prerequisites

- Work is on branch `codex/2day-gke-greenfield-bootstrap-runbook`.
- Architecture inputs are accepted or explicitly marked as open:
  - `docs/k8s-migration-supervisor-pack.md`
  - `docs/adr/ADR-005-connectivity-and-ingress-model.md`
  - `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
  - `docs/adr/ADR-008-migration-and-rollback-strategy.md`
- Operator has a new or approved GCP project for the greenfield bootstrap.
- Operator has permissions to manage GKE, IAM, Secret Manager, Cloud SQL,
  Memorystore or chosen Redis, GCS, DNS, static IPs, firewall rules, and service
  accounts.
- Operator has `gcloud`, `kubectl`, `node`, `pnpm`, and PowerShell available.
- Local scaffold smoke passes before any GKE apply.
- No secret values, service-account JSON keys, production IDs, or production
  bucket names are written to this repo.
- Application images exist in an operator-approved registry, or smoke-only
  images are used for the bootstrap smoke lane.

## Required Operator Inputs

| Input | Placeholder | Notes |
| --- | --- | --- |
| GCP project ID | `<GCP_PROJECT_ID>` | Do not commit a real value. |
| GCP project number | `<GCP_PROJECT_NUMBER>` | Required for some IAM checks. |
| Environment profile | `<ENV_PROFILE>` | Use `dev` for first GKE smoke. |
| Region | `<GCP_REGION>` | Must match regional cluster and managed services. |
| Zones | `<GCP_ZONE_A>,<GCP_ZONE_B>,<GCP_ZONE_C>` | Same region, used for regional node spread. |
| Cluster name | `<GKE_CLUSTER_NAME>` | Greenfield cluster only. |
| Network and subnet | `<VPC_NAME>`, `<SUBNET_NAME>` | VPC-native cluster required. |
| Pod and service ranges | `<POD_RANGE_NAME>`, `<SERVICE_RANGE_NAME>` | Alias IP ranges. |
| Master CIDR | `<CONTROL_PLANE_CIDR>` | Non-overlapping private CIDR. |
| Cell tier | `<CELL_TIER>` | `shared` first unless premium-cell is required. |
| Cell name | `<CELL_NAME>` | Maps to namespace and GitOps placement. |
| Connectivity mode | `<CONNECTIVITY_MODE>` | `tailscale`, `customer-vpn`, `dual`, or `public-mtls`. |
| DNS zone | `<DNS_MANAGED_ZONE>` | Placeholder only in docs and Git. |
| Domain suffix | `<DOMAIN_SUFFIX>` | Example shape only, no real production domain. |
| App hostname | `<APP_HOSTNAME>` | Public HTTPS control plane. |
| IdP hostname | `<IDP_HOSTNAME>` | Keycloak public OIDC route. |
| Machine ingress hostname | `<MACHINE_INGRESS_HOSTNAME>` | Only when public mTLS is selected. |
| Static IP policy | `<STATIC_IP_POLICY>` | Shared by default, premium dedicated only when justified. |
| Artifact registry | `<IMAGE_REGISTRY>` | Image source for real workloads later. |
| Image tag | `<IMAGE_TAG>` | Immutable tag or digest for dev smoke. |
| Secret prefix | `<SECRET_PREFIX>` | Names only, values stay outside Git. |
| Cloud SQL instances | `<KEYCLOAK_SQL_INSTANCE>`, `<FORENSICS_SQL_INSTANCE>` | PostgreSQL targets. |
| Mongo endpoint | `<MONGO_ENDPOINT_REF>` | Managed Mongo preferred. |
| Redis endpoint | `<REDIS_ENDPOINT_REF>` | Transient, non-authoritative. |
| GCS buckets | `<ALERTS_BUCKET>`, `<WATCHLIST_BUCKET>`, `<RECORDINGS_BUCKET>`, `<REPORTS_BUCKET>`, `<FORENSICS_BUCKET>`, `<VELERO_BUCKET>` | Placeholder names only. |
| Rollback approver | `<ROLLBACK_APPROVER>` | Named human owner. |

## GCP Project Placeholder Inputs

Set local shell variables with placeholders. Replace values only in an operator
shell or private infra workspace, not in committed files.

```powershell
$env:GCP_PROJECT_ID = "<GCP_PROJECT_ID>"
$env:GCP_PROJECT_NUMBER = "<GCP_PROJECT_NUMBER>"
$env:GCP_REGION = "<GCP_REGION>"
$env:GKE_CLUSTER_NAME = "<GKE_CLUSTER_NAME>"
$env:VPC_NAME = "<VPC_NAME>"
$env:SUBNET_NAME = "<SUBNET_NAME>"
$env:POD_RANGE_NAME = "<POD_RANGE_NAME>"
$env:SERVICE_RANGE_NAME = "<SERVICE_RANGE_NAME>"
```

Enable required APIs after project approval:

```powershell
gcloud config set project $env:GCP_PROJECT_ID
gcloud services enable `
  container.googleapis.com `
  compute.googleapis.com `
  iam.googleapis.com `
  secretmanager.googleapis.com `
  sqladmin.googleapis.com `
  redis.googleapis.com `
  storage.googleapis.com `
  dns.googleapis.com `
  certificatemanager.googleapis.com
```

Project guardrails:

- Use WIF for workloads. Do not create application service-account JSON keys.
- Grant Secret Manager access per workload and per secret, not project-wide.
- Keep Velero IAM separate from application Secret Manager access.
- Keep DNS, static IPs, and WAF policies operator-owned until ingress is proven.

## Region Placeholder Inputs

Use one region for the first greenfield dev cluster and its managed services.

Required placeholders:

```text
GCP_REGION=<GCP_REGION>
GCP_ZONE_A=<GCP_ZONE_A>
GCP_ZONE_B=<GCP_ZONE_B>
GCP_ZONE_C=<GCP_ZONE_C>
```

Regional rules:

- Cluster type: GKE Standard, regional.
- Node spread: at least two zones for dev smoke, three zones for enterprise HA
  rehearsal when quota allows.
- Managed stores: create Cloud SQL, Mongo, Redis, and GCS in the same region or
  in an approved multi-region posture.
- Network ranges: avoid overlap with customer VPN, Tailscale routes, pod CIDRs,
  service CIDRs, and control-plane CIDR.
- Do not mix production DNS or production stores into the dev bootstrap.

## DNS Placeholder Inputs

DNS is a placeholder until ingress smoke is approved.

Required placeholders:

```text
DNS_MANAGED_ZONE=<DNS_MANAGED_ZONE>
DOMAIN_SUFFIX=<DOMAIN_SUFFIX>
APP_HOSTNAME=<APP_HOSTNAME>
IDP_HOSTNAME=<IDP_HOSTNAME>
MACHINE_INGRESS_HOSTNAME=<MACHINE_INGRESS_HOSTNAME>
```

DNS rules:

- Public HTTPS may route browser app, browser APIs, OIDC, websocket, WHEP, and
  connector bootstrap paths.
- Public mTLS must use a separate machine hostname when selected.
- Raw RTSP publish, raw MQTT, Redis, MongoDB, PostgreSQL, internal actuators,
  and internal metrics must not be exposed through public HTTPS.
- Shared tier uses shared public HTTPS ingress by default.
- Premium-cell may request a dedicated static external IP only for justified
  public HTTPS control-plane or public-mTLS isolation.
- TURN, VPN endpoint IPs, and outbound egress NAT are separate decisions.

## GKE Standard Regional Cluster Decision

Decision: use GKE Standard regional for this bootstrap.

Reasons:

- Node pools can be split by application, media edge, and optional batch needs.
- Media workloads may need taints, labels, network tuning, and future dedicated
  placement.
- Regional control plane and node spread match the enterprise handover target.
- The scaffold already declares `gke-standard-regional` in environment and cell
  profiles.

Bootstrap command shape:

```powershell
gcloud container clusters create $env:GKE_CLUSTER_NAME `
  --project $env:GCP_PROJECT_ID `
  --region $env:GCP_REGION `
  --release-channel regular `
  --enable-ip-alias `
  --network $env:VPC_NAME `
  --subnetwork $env:SUBNET_NAME `
  --cluster-secondary-range-name $env:POD_RANGE_NAME `
  --services-secondary-range-name $env:SERVICE_RANGE_NAME `
  --workload-pool "$env:GCP_PROJECT_ID.svc.id.goog" `
  --enable-private-nodes `
  --master-ipv4-cidr "<CONTROL_PLANE_CIDR>" `
  --node-locations "<GCP_ZONE_A>,<GCP_ZONE_B>,<GCP_ZONE_C>" `
  --num-nodes 1
```

Do not run this against a production project until the operator signs off on
quota, network ranges, IAM, deletion policy, and cost owner.

## Node Pool Plan

| Node pool | Workloads | Placement plan | Notes |
| --- | --- | --- | --- |
| `apps-shared` | `web`, API gateways, topology/IAM, Keycloak, alerts, analytics, watchlist, recordings, reports, forensics, runtime-config-controller | Default on-demand pool, no taint, label `veyviz.com/node-pool=apps-shared` | First pool for dev smoke and platform-core. |
| `media-edge` | signaling, mqtt-bridge, VerneMQ, MediaMTX, TURN, live-transcoder, optional cloud-processor | Dedicated pool with label `veyviz.com/node-pool=media-edge` and taint `veyviz.com/media-edge=true:NoSchedule` | Tune later for network, CPU, and protocol needs. Keep media outside phase 1 Istio sidecars. |
| `batch-optional` | reports jobs, forensics processors, scan/cleanup jobs, backfills when explicitly approved | Optional tainted pool with label `veyviz.com/node-pool=batch-optional` and taint `veyviz.com/batch=true:NoSchedule` | Dev may use spot only for non-critical jobs. No data migration in this runbook. |

Create extra pools only after the base cluster is reachable:

```powershell
gcloud container node-pools create apps-shared `
  --cluster $env:GKE_CLUSTER_NAME `
  --region $env:GCP_REGION `
  --project $env:GCP_PROJECT_ID `
  --machine-type "<APPS_MACHINE_TYPE>" `
  --num-nodes "<APPS_NODES_PER_ZONE>" `
  --node-labels "veyviz.com/node-pool=apps-shared"

gcloud container node-pools create media-edge `
  --cluster $env:GKE_CLUSTER_NAME `
  --region $env:GCP_REGION `
  --project $env:GCP_PROJECT_ID `
  --machine-type "<MEDIA_MACHINE_TYPE>" `
  --num-nodes "<MEDIA_NODES_PER_ZONE>" `
  --node-labels "veyviz.com/node-pool=media-edge" `
  --node-taints "veyviz.com/media-edge=true:NoSchedule"
```

## Namespace Bootstrap Order

Apply in waves. Keep actual apply under GitOps or a reviewed operator shell.

| Wave | Namespace or owner | Source | Purpose |
| --- | --- | --- | --- |
| `00` | `veyviz-system` | `deploy/k8s/base/foundation/namespaces` | Platform foundation and common metadata. |
| `00` | `cert-manager` | `deploy/k8s/base/foundation/namespaces` | Certificate controller namespace. |
| `00` | `external-secrets` | `deploy/k8s/base/foundation/namespaces` | External Secrets or Secret Manager delivery controller namespace. |
| `00` | `istio-system` | `deploy/k8s/base/foundation/namespaces` | Optional selective Istio control plane. Injection disabled by default. |
| `00` | `velero` | `deploy/k8s/base/foundation/namespaces` | Cluster object recovery. |
| `00` | `veyviz-ingress` | `deploy/k8s/base/foundation/namespaces` | Public HTTPS and private machine/media ingress placement. |
| `01` | `veyviz-shared` or `veyviz-cell-<CELL_NAME>` | `deploy/k8s/cells` and overlays | Shared or premium-cell workload placement. |
| `02` | `veyviz-<ENV_PROFILE>-platform-core` | `deploy/k8s/overlays/platform-core/env/dev` | Platform-core workloads. |
| `03` | `veyviz-<ENV_PROFILE>-runtime-config` | runtime-config overlays | Runtime config controller in shadow first. |
| `04` | Capability namespaces or tenant overlays | `deploy/k8s/base/<capability>` and `deploy/k8s/overlays/tenants/*` | Add only selected ServicePacks. |

Order rules:

- Install required CRDs before applying custom resources such as
  `SecretProviderClass`, `ExternalSecret`, certificate resources, Gateway/Istio
  resources, Velero resources, and future Veyviz CRDs.
- Keep Istio injection disabled unless a workload is explicitly in the phase 1
  control-plane mesh scope.
- Runtime-config-controller starts in `shadow`, not `enforce`.
- Disabled capabilities must not create routes, jobs, machine credentials, APIs,
  or menu entries.

## WIF And Secret Manager Placeholder Sequence

Use ADR-007 as the source of truth.

1. Create the cluster with Workload Identity enabled:

```powershell
gcloud container clusters describe $env:GKE_CLUSTER_NAME `
  --region $env:GCP_REGION `
  --project $env:GCP_PROJECT_ID `
  --format "value(workloadIdentityConfig.workloadPool)"
```

Expected placeholder shape:

```text
<GCP_PROJECT_ID>.svc.id.goog
```

2. Create one Google service account per workload or close workload group:

```powershell
gcloud iam service-accounts create "<GSA_NAME>" `
  --project $env:GCP_PROJECT_ID `
  --display-name "<WORKLOAD_NAME> WIF runtime"
```

3. Bind each Kubernetes service account to its Google service account:

```powershell
gcloud iam service-accounts add-iam-policy-binding "<GSA_EMAIL>" `
  --project $env:GCP_PROJECT_ID `
  --role roles/iam.workloadIdentityUser `
  --member "serviceAccount:<GCP_PROJECT_ID>.svc.id.goog[<K8S_NAMESPACE>/<KSA_NAME>]"
```

4. Annotate the Kubernetes service account through overlays:

```text
iam.gke.io/gcp-service-account: <GSA_EMAIL>
```

5. Grant least privilege only:

- `web`: Secret Manager access for web session and OIDC secrets only.
- `api-gateway-core`: API, JWT, Keycloak, internal-token, and RTSP signing
  secrets. GCS signing only when it owns signed URL creation.
- `topology-service`: Mongo, Redis, device CA, service-client CA, and optional
  connectivity automation secrets.
- `keycloak`: Cloud SQL client and Keycloak admin, DB, SMTP, client secrets.
- `forensics-service`: Cloud SQL client, forensics secrets, approved evidence
  read, and forensics-owned prefix write.
- media services: media, MQTT, TURN, TLS, RTSP, or processor secrets only.
- `velero`: backup bucket and snapshot permissions only. No application
  Secret Manager access.

6. Create Secret Manager secret resources by name only:

```powershell
gcloud secrets create "<SECRET_NAME>" `
  --project $env:GCP_PROJECT_ID `
  --replication-policy "automatic"
```

7. Add secret versions from a private operator shell or approved secret system.
   Do not paste secret values into terminal transcripts, Git, ConfigMaps, ADRs,
   or runbooks.

8. Install Secret Manager CSI or External Secrets in the cluster after CRDs are
   present.

9. Apply `SecretProviderClass` or `ExternalSecret` overlays only after replacing
   placeholders in a private environment overlay. Generated Kubernetes Secrets
   must carry:

```text
velero.io/exclude-from-backup=true
secrets.veyviz.com/source=google-secret-manager
```

## Cloud SQL, Mongo, Redis, And GCS Placeholder Setup

No data migration is included here. Create empty or bootstrap-only greenfield
targets.

### Cloud SQL PostgreSQL

Targets:

- `<KEYCLOAK_SQL_INSTANCE>` for Keycloak.
- `<FORENSICS_SQL_INSTANCE>` for forensics.

Rules:

- Private IP preferred.
- Automated backups and PITR enabled before any app write.
- Credentials stored in Secret Manager.
- Workload access through WIF and Cloud SQL client permission.
- Validate with empty-schema or bootstrap-schema smoke only.

### Mongo

Target:

- `<MONGO_ENDPOINT_REF>` for topology, tenant contract, alerts, analytics,
  watchlist, recordings, and reports metadata in phase 1.

Rules:

- Managed Mongo preferred.
- Continuous backup or PITR enabled where provider supports it.
- Private connectivity preferred.
- Credentials or credential URI stored in Secret Manager.
- No Mongo to Postgres rewrite in phase 1.

### Redis

Target:

- `<REDIS_ENDPOINT_REF>` for transient coordination, streams, queues, pubsub,
  and compatibility paths.

Rules:

- Redis is not a durable source of truth.
- Define TTLs, stream max lengths, memory policy, ACL users, and monitoring.
- Run a flush/recreate drill in dev before production design acceptance.
- Services must recover critical state from PostgreSQL, Mongo, or GCS.

### GCS

Targets:

- `<ALERTS_BUCKET>`
- `<WATCHLIST_BUCKET>`
- `<RECORDINGS_BUCKET>`
- `<REPORTS_BUCKET>`
- `<FORENSICS_BUCKET>`
- `<VELERO_BUCKET>`

Rules:

- Use uniform bucket-level access unless a reviewed exception exists.
- Use prefix-level IAM boundaries where services share a bucket.
- Enable versioning or retention where object restore is required.
- Keep bucket names as placeholders in Git.
- Velero bucket is for cluster objects and selected non-database PVCs only, not
  database or Secret Manager value recovery.

## Cert-Manager And Ingress Placeholders

Cert-manager:

- Install controller and CRDs through an environment or cluster overlay.
- Keep issuers, DNS solver config, certificate private keys, and DNS zone IDs
  out of base manifests.
- Choose DNS01 or HTTP01 per environment after DNS ownership is confirmed.

Public HTTPS ingress:

- Surface source: `deploy/k8s/base/ingress/public-https`.
- Intended for app, browser API, OIDC, websocket, WHEP, connector bootstrap,
  and public-mTLS machine API only when selected.
- Browser hosts use normal HTTPS plus OIDC/JWT. Public mTLS machine hosts must
  be separate.
- Cloud Armor or equivalent WAF/rate policy should be attached at the edge.

Private machine/media ingress:

- Surface source: `deploy/k8s/base/ingress/private-machine-media`.
- Intended for connector control, RTSP publish, RTSP machine reads, and
  MQTT/device control through Tailscale, customer VPN, or dual mode.
- Shared-tier customer LAN routing is not allowed.
- Direct cloud-to-DVR pull is premium-cell only after route, NAT, firewall, and
  subnet overlap review.

Denied public exposure:

- Redis
- MongoDB
- PostgreSQL
- raw MQTT
- raw RTSP publish
- internal service ports
- internal metrics and actuators

## Local Smoke Before GKE

Run local render validation first:

```powershell
node tools/k8s/validate-local-cluster-bootstrap-smoke.mjs
```

Run helper without applying to a cluster:

```powershell
powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1
```

Optional local cluster apply:

```powershell
powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 `
  -Context "<LOCAL_KUBE_CONTEXT>" `
  -Apply
```

Manual equivalent:

```powershell
kubectl --context "<LOCAL_KUBE_CONTEXT>" apply -k deploy/k8s/overlays/local-cluster-smoke
kubectl --context "<LOCAL_KUBE_CONTEXT>" -n veyviz-local-platform-core rollout status deploy/web
kubectl --context "<LOCAL_KUBE_CONTEXT>" -n veyviz-local-platform-core rollout status deploy/api-gateway-core
kubectl --context "<LOCAL_KUBE_CONTEXT>" -n veyviz-local-platform-core rollout status deploy/topology-service
kubectl --context "<LOCAL_KUBE_CONTEXT>" -n veyviz-local-platform-core rollout status deploy/keycloak
kubectl --context "<LOCAL_KUBE_CONTEXT>" -n veyviz-local-runtime-config rollout status deploy/runtime-config-controller
```

Local smoke proves:

- foundation namespaces render
- platform-core local smoke deployments render
- runtime-config-controller local smoke renders
- service selectors, probes, ports, labels, RBAC, and namespace placement are
  coherent
- cloud bindings, WIF annotations, Secret Manager CSI, and scaffold-only kinds
  are excluded from the local smoke output

Local smoke does not prove:

- real app boot
- auth
- DB/storage connectivity
- ingress/DNS
- WIF/Secret Manager
- Istio sidecars
- Velero backup/restore
- GKE readiness
- production readiness

## GKE Dev Smoke

Goal: prove a new GKE dev cluster can run the scaffold smoke lane before real
cloud bindings or tenant traffic.

1. Get credentials:

```powershell
gcloud container clusters get-credentials $env:GKE_CLUSTER_NAME `
  --region $env:GCP_REGION `
  --project $env:GCP_PROJECT_ID
```

2. Confirm context:

```powershell
kubectl config current-context
kubectl cluster-info
kubectl get nodes -L veyviz.com/node-pool
```

3. Render environment and cell overlays without applying:

```powershell
kubectl kustomize deploy/k8s/overlays/env/dev
kubectl kustomize deploy/k8s/overlays/cells/shared
kubectl kustomize deploy/k8s/overlays/platform-core/env/dev
```

4. Apply the smoke-only bootstrap lane to GKE dev only after operator approval:

```powershell
powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 `
  -Context "<GKE_DEV_CONTEXT>" `
  -Apply `
  -AllowNonLocalContext
```

5. Capture smoke output:

```powershell
kubectl --context "<GKE_DEV_CONTEXT>" get ns
kubectl --context "<GKE_DEV_CONTEXT>" -n veyviz-local-platform-core get deploy,svc,pod
kubectl --context "<GKE_DEV_CONTEXT>" -n veyviz-local-runtime-config get deploy,cm,pod
```

6. If CRDs and controllers are installed, render and server-dry-run the next
   layer before any apply:

```powershell
kubectl --context "<GKE_DEV_CONTEXT>" apply --server-side --dry-run=server -k deploy/k8s/overlays/env/dev
kubectl --context "<GKE_DEV_CONTEXT>" apply --server-side --dry-run=server -k deploy/k8s/overlays/cells/shared
```

GKE dev smoke pass criteria:

- Cluster is reachable through the intended context.
- Nodes exist in the requested regional placement.
- Local bootstrap smoke deployments become ready in GKE dev.
- No real secret values are present in rendered manifests or Kubernetes
  ConfigMaps.
- No application pod mounts a service-account JSON key.
- Runtime-config-controller remains smoke/shadow only.
- No production DNS, customer routes, or production stores are referenced.

## Rollback And Deletion Steps

Because this is greenfield and has no data migration or production cutover,
rollback means stop the new lane and delete or quarantine unused resources.

Failed smoke rollback:

```powershell
kubectl --context "<GKE_DEV_CONTEXT>" delete -k deploy/k8s/overlays/local-cluster-smoke --ignore-not-found
kubectl --context "<GKE_DEV_CONTEXT>" delete namespace veyviz-local-platform-core --ignore-not-found
kubectl --context "<GKE_DEV_CONTEXT>" delete namespace veyviz-local-runtime-config --ignore-not-found
```

Cluster deletion, only with operator approval:

```powershell
gcloud container clusters delete $env:GKE_CLUSTER_NAME `
  --region $env:GCP_REGION `
  --project $env:GCP_PROJECT_ID
```

Cloud resource cleanup checklist:

- Remove placeholder DNS records from `<DNS_MANAGED_ZONE>`.
- Release unused static IPs only after ingress owner approval.
- Delete GSA bindings and GSAs created only for this bootstrap.
- Disable or delete Secret Manager secrets only after confirming no workload
  references them and no audit requirement keeps versions.
- Delete empty GCS buckets only after bucket owner approval.
- Delete empty Cloud SQL, Mongo, and Redis targets only after backup and cost
  owner signoff.
- Remove ArgoCD applications or ApplicationSets if they were installed for this
  dev bootstrap.
- Keep logs, command outputs, and decisions in `logs/` or `artifacts/` and link
  them from task state.

Rollback guardrails:

- Do not point production DNS at GKE during bootstrap.
- Do not route tenant traffic to the dev cluster.
- Do not run destructive data cleanup against any non-greenfield store.
- Do not assume Redis restore covers business data.
- Do not decommission VM/Compose rollback paths.

## What Is Not Production-Proven Yet

- GKE cluster creation has not been proven by this document alone.
- Real WIF IAM bindings are placeholder-only.
- Secret Manager CSI and External Secrets delivery are placeholder-only.
- Real cert-manager issuers, DNS solvers, certificates, Gateway API, ingress
  controllers, WAF, and static IPs are not implemented here.
- Tailscale, customer VPN, dual connectivity, and public-mTLS machine ingress
  are not proven.
- Cloud SQL, managed Mongo, Redis, and GCS connectivity are not proven.
- Velero has no real backup bucket or restore drill evidence here.
- Istio remains selective and disabled by default; no mesh production path is
  proven.
- Platform-core smoke uses pinned Kubernetes smoke images unless real images are
  wired later.
- Full app boot, login, token mint, protected routes, media publish/playback,
  LNPR/LPR ingest, reports, recordings, watchlist, and forensics workflows are
  not proven by this bootstrap.
- ArgoCD production bootstrap, tenant rendering, capability pack enforcement,
  and runtime-config-controller enforce mode remain future work.
- No data migration, production cutover, or customer traffic handoff is claimed.
