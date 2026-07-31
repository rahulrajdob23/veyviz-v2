# Veyviz Hub Product Operations Manual

This manual explains how to operate Veyviz Hub as an admin, SRE, product owner, developer, and security/operator user. It describes the current GKE production path, the Terraform and Helm ownership boundary, tenant models, service toggles, sidecars, one-time jobs, user-to-tenant association, and scaling behavior.

Values in this document are operational names and commands only. Do not paste secret values into Git, docs, tickets, logs, or chat.

## Current Production Shape

Current live environment:

- Product: Veyviz Hub.
- Cloud: GCP project `surveillance-demo-490508`.
- Region: `asia-south1`.
- Kubernetes namespace: `veyviz-prod`.
- Active product profile: premium-cell runtime deployed with the e2-standard-2 cost-cell override.
- Browser/admin public edge:
  - `hub.veyviz.com -> 34.98.80.50`
  - `idp-admin.veyviz.com -> 34.98.80.50`
- Machine ingest edge:
  - `hubingest.veyviz.com -> 35.201.126.219`
- TURN regional IP:
  - `34.14.194.77`
- GKE node pool:
  - one zone, `asia-south1-a`
  - machine type `e2-standard-2`
  - autoscaling min 1, max 4
- Old VM:
  - not the active product front door
  - old application VM is terminated

Important current gaps and controls:

- Cloud Armor is disabled in Terraform. The selected `idp-admin.veyviz.com` hardening path is Google IAP. Until the IAP backend is applied, the URL map keeps public Keycloak admin paths on `hub.veyviz.com` blocked and routes `idp-admin.veyviz.com` to the deny/API backend.
- Real Forensics AI processor is intentionally not wired yet. Forensics UI exists in disabled-processor mode.
- Full product UAT matrix is not fully complete. Current proof covers core auth, tenant isolation, role/scope checks, golden seed, Forensics shell, LNPR shell, route protection, service-client mTLS LNPR ingest, and partial live runtime-config convergence.
- The single `e2-standard-2` cost-cell is running hot after UAT. It is acceptable for low/no-usage proof and careful UAT, but not for sustained real camera/report/upload load without scale-out or larger nodes.

## Operational Roles

### Product Admin

Uses the Hub UI to manage product data and tenant operations:

- sites, floors, zones, cameras, and drawings
- service clients and external machine enrollment
- watchlist people and matches
- alerts, review state, and operations ledger
- LPR/LNPR policies and event review
- reports and settings
- access control, roles, users, scoped permissions, and session security

Product admins should not change Terraform, Helm, Secret Manager, DNS, or Kubernetes directly.

### SRE / Platform Operator

Owns the runtime and cloud platform:

- Terraform plan/apply
- Helm release install/upgrade/rollback
- GKE cluster, node pool, Workload Identity, GCP service accounts
- Cloud SQL, Redis, buckets, Artifact Registry
- global HTTP(S) load balancers and mTLS ingest edge
- Secret Manager IAM and secret rotation
- observability, incident response, backups, restore drills, and cost controls

### Product Owner

Owns packaging decisions:

- which tenant profile to use: shared, premium-cell, or isolated premium
- which modules are visible by tenant
- which features are day-one contractual
- which UAT data can remain or be deleted
- which external integrations are in scope
- release acceptance criteria

### Developer

Owns code and build artifacts:

- code changes in `apps/*`, `services/*`, and `libs/*`
- image build definitions and Cloud Build configs
- tests and validators
- Helm chart behavior when product code needs new runtime values
- avoiding VM-only behavior that is not represented in Helm/Terraform

### Security Operator

Owns identity and security controls:

- Keycloak realms, roles, clients, and admin access
- mTLS service-client certificate lifecycle
- secret rotation
- audit/event retention review
- ASVS evidence and security regression gates
- Google IAP for `idp-admin.veyviz.com`; Redis-backed app/API rate limits for in-cluster abuse protection

## Ownership Boundary: Terraform vs Helm vs Product UI

Terraform owns cloud infrastructure:

- VPC, subnets, private service access, NAT
- GKE cluster and node pools
- Artifact Registry
- Cloud SQL instances, databases, and users
- Memorystore/Redis resources
- GCS buckets
- Secret Manager secret shells and IAM access
- Workload Identity GCP service accounts
- global browser/admin load balancer
- global strict-mTLS ingest load balancer
- TURN regional static IP

Helm owns Kubernetes runtime:

- namespace
- Deployments
- StatefulSets
- Services
- ConfigMaps
- ExternalSecrets
- SecretProviderClasses
- Jobs
- HPA resources
- runtime placeholders and feature flags consumed by pods

Product UI owns product data:

- tenants and sites as application data
- cameras, service clients, watchlist, reports, settings, roles, and scoped bindings
- alert review and operations ledger events

Do not hot-patch Kubernetes Deployments, Services, ConfigMaps, or Secrets as the final state. If a change matters, put it in Terraform, Helm values, or product-admin data so the next deploy reproduces it.

## Tenant Profiles

Veyviz supports three deployment concepts. The repo currently has first-class config for shared and premium-cell. Isolated premium is a deployment pattern built from the premium-cell config in a separate project or cluster.

### Shared

Shared means multiple tenants intentionally share a runtime plane.

Typical shape:

- shared namespace
- shared service pack
- shared Redis
- shared PostgreSQL mode
- shared Mongo database or shared database mode
- shared buckets with tenant prefixes
- logical isolation enforced by `tenantId`, realms, scopes, and access checks

Repo examples:

- `deploy/config/tenants/veyviz-prod.shared.yaml`
- `deploy/config/tenants/veyviz-prod.shared.tfvars.json`
- `deploy/helm/veyviz-hub/values-shared.yaml`

Use shared when cost is more important than hard runtime isolation.

### Premium Cell

Premium cell means a dedicated product cell for a customer or production unit.

Typical shape:

- tenant-dedicated namespace
- tenant-dedicated service pack
- tenant-dedicated Cloud SQL databases/users
- tenant-dedicated Mongo database naming
- tenant-dedicated Redis wiring
- tenant-dedicated GCS buckets
- cell-scoped secrets and Workload Identity bindings

Current active config:

- `deploy/config/tenants/veyviz-prod.yaml`
- `deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json`
- `deploy/helm/veyviz-hub/values-premium-cell.yaml`
- cost override: `deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json`
- cost Helm values: `deploy/helm/veyviz-hub/values-cost-cell.yaml`

The current live production cell can contain multiple Keycloak realms such as `veyviz-prod`, `veyviz-prod-b`, `veyviz-uat-a`, and `veyviz-uat-b`. That is useful for UAT and multiple logical tenants inside one cell. The commercial isolation boundary is still the cell.

### Isolated Premium

Isolated premium means premium-cell plus a stronger outer boundary.

Use this when a customer needs strong isolation:

- separate GCP project, or
- separate GKE cluster, or
- separate VPC and edge IPs, or
- all of the above

There is no separate `isolated-premium.yaml` file today. To create one, copy the premium-cell config and change:

- `gcp_project_id`
- Terraform state backend
- `tenant_id`
- `kubernetes_namespace`
- domains and DNS records
- reserved IP names or addresses
- bucket names
- secret prefixes
- cluster name
- node pool profile
- Artifact Registry target

Human example:

```text
Shared:
  tenant-a and tenant-b share the same runtime. Data isolation is logical.

Premium cell:
  Customer A gets namespace/data/secrets dedicated to Customer A.

Isolated premium:
  Customer A gets a separate GCP project or separate cluster as well.
```

## Enabling and Disabling Services or Features

There are three different meanings of "disable a service". Do not mix them up.

### 1. Hide or enable a product module for a tenant

This controls what users see and what tenant-level module contract is enabled.

Static deployment contract:

- `deploy/config/tenants/veyviz-prod.yaml`
- `deploy/config/tenants/veyviz-prod.shared.yaml`
- `deploy/helm/veyviz-hub/values.yaml`

Relevant block:

```yaml
tenant:
  capabilities:
    dashboard: true
    live: true
    devices: true
    inventory: true
    serviceClients: true
    alerts: true
    recordings: true
    analytics: true
    lnpr: true
    watchlist: true
    forensics: true
    reports: true
    iam: true
    sessionSecurity: true
    operationsLedger: true
    integrations: true
    settings: true
```

Runtime menu control:

- environment variable: `VV_TENANT_MENU_CONFIG_JSON`
- consumed by:
  - `apps/web/lib/menu-config.server.ts`
  - `services/api-gateway/src/config/tenant-menu-config.ts`

Example to hide Forensics only for tenant `tenant-a`:

```json
{
  "tenant-a": {
    "topLevel": {
      "forensics": false
    }
  }
}
```

Example to hide Watchlist Management inside Forensics but keep search:

```json
{
  "tenant-a": {
    "forensicsFeatures": {
      "watchlistManagement": false,
      "search": true
    }
  }
}
```

This is tenant-wise. It does not necessarily remove backend pods.

### 2. Disable a backend workload from rendering or running

This controls Kubernetes workload existence or replicas.

Current first-class Helm toggles:

- `runtimeBundle.enabled`
- `mongodb.enabled`
- `keycloakBootstrap.enabled`
- `dayOneTopologyBootstrap.enabled`
- `uatGoldenData.enabled`
- `mediaProofPublisher.enabled`
- `internalHttpPki.enabled`
- `externalSecrets.clusterSecretStore.enabled`
- `autoscaling.hpa.enabled`

Some runtime behavior is controlled by placeholders:

- `media-proof-publisher-enabled`
- `forensics-processor-enabled`
- `operations-ledger-enabled`
- `operations-ledger-reports-enabled`
- `operations-ledger-identity-enabled`
- `internal-service-tls-enabled`
- per-service TLS enabled values

Current example:

```yaml
mediaProofPublisher:
  enabled: false

runtimePlaceholders:
  media-proof-publisher-enabled: 'false'
  forensics-processor-enabled: 'false'
```

Important limitation: the generated runtime bundle does not currently expose a clean `enabled: false` switch for every long-running service. Some services can be scaled to zero by replica config in the rendered bundle, as `cloud-processor` currently is, but a formal per-service enable map for all workloads is not complete yet.

### 3. Disable a feature inside a service

This keeps the pod running but changes behavior.

Examples:

- Forensics remains visible, but processor dispatch is disabled:

```yaml
runtimePlaceholders:
  forensics-processor-enabled: 'false'
```

- Operations Ledger can be enabled/disabled by runtime placeholders:

```yaml
runtimePlaceholders:
  operations-ledger-enabled: 'true'
  operations-ledger-reports-enabled: 'true'
  operations-ledger-identity-enabled: 'false'
```

- Media proof publisher is disabled to reduce idle load:

```yaml
mediaProofPublisher:
  enabled: false
runtimePlaceholders:
  media-proof-publisher-enabled: 'false'
```

## Creating Multiple Tenants

There are two separate layers:

- infrastructure tenant or cell
- application tenant or realm

### Create another tenant in shared mode

Use this when the tenant shares the platform.

1. Copy the shared config:

```powershell
Copy-Item deploy/config/tenants/veyviz-prod.shared.yaml deploy/config/tenants/<tenant>.shared.yaml
Copy-Item deploy/config/tenants/veyviz-prod.shared.tfvars.json deploy/config/tenants/<tenant>.shared.tfvars.json
```

2. Change at minimum:

```yaml
metadata:
  name: <tenant>-shared
spec:
  tenant:
    id: <tenant>
    displayName: <Tenant Display Name>
    isolationTier: shared
  helm:
    releaseName: <tenant>-shared
    namespace: <tenant>-shared
```

3. Change the tfvars:

```json
{
  "tenant_id": "<tenant>",
  "tenant_isolation_tier": "shared",
  "kubernetes_namespace": "<tenant>-shared",
  "redis_mode": "shared",
  "postgres_mode": "shared",
  "mongo_mode": "shared-database",
  "bucket_mode": "shared-prefix"
}
```

4. Validate:

```powershell
node tools/deploy/validate-product-deployment-config.mjs deploy/config/tenants/<tenant>.shared.yaml
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/<tenant>.shared.tfvars.json
helm template <tenant>-shared deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-shared.yaml
```

### Create another tenant in premium-cell mode

Use this when the tenant gets dedicated runtime/data resources inside the same project or cluster.

1. Copy the premium-cell config:

```powershell
Copy-Item deploy/config/tenants/veyviz-prod.yaml deploy/config/tenants/<tenant>.yaml
Copy-Item deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json deploy/config/tenants/<tenant>.premium-cell.tfvars.json
```

2. Change at minimum:

```yaml
metadata:
  name: <tenant>
spec:
  tenant:
    id: <tenant>
    displayName: <Tenant Display Name>
    isolationTier: premium-cell
  resourceIsolation:
    namespaceMode: tenant-dedicated
    redisMode: tenant-dedicated
    postgresMode: tenant-dedicated
    mongoMode: tenant-dedicated-database
    objectStorageMode: tenant-dedicated-bucket
    servicePackMode: tenant-dedicated
  helm:
    releaseName: <tenant>
    namespace: <tenant>
```

3. Change the tfvars:

```json
{
  "tenant_id": "<tenant>",
  "tenant_isolation_tier": "premium-cell",
  "kubernetes_namespace": "<tenant>",
  "redis_mode": "tenant-dedicated",
  "postgres_mode": "tenant-dedicated",
  "mongo_mode": "tenant-dedicated-database",
  "bucket_mode": "tenant-dedicated-bucket",
  "bucket_names": [
    "<tenant>-alerts",
    "<tenant>-recordings",
    "<tenant>-reports",
    "<tenant>-watchlist",
    "<tenant>-forensics"
  ]
}
```

4. Use unique secret names and Workload Identity bindings. Do not reuse the `veyviz-prod-premium-cell-*` names for another production tenant.

5. Validate and apply:

```powershell
node tools/deploy/validate-product-deployment-config.mjs deploy/config/tenants/<tenant>.yaml
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/<tenant>.premium-cell.tfvars.json
terraform -chdir=deploy/terraform/envs/prod apply -var-file=../../../config/tenants/<tenant>.premium-cell.tfvars.json
helm upgrade --install <tenant> deploy/helm/veyviz-hub -n <tenant> --create-namespace -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-premium-cell.yaml
```

### Create isolated premium in another GCP project

Use premium-cell config, but run it in a separate project and preferably separate Terraform backend.

Steps:

1. Create or select the target GCP project.
2. Enable required APIs.
3. Bootstrap Terraform state bucket in that project.
4. Update tfvars:
   - `gcp_project_id`
   - `cluster_name`
   - `network_name`
   - `tenant_id`
   - `kubernetes_namespace`
   - `address_browser_admin`
   - `address_ingest`
   - bucket names
   - secret names
   - Workload Identity service account bindings
5. Build or mirror images into the target project Artifact Registry.
6. Apply Terraform.
7. Connect kubectl to the new cluster.
8. Install Helm with immutable image digests.
9. Update DNS at the authoritative provider.
10. Run smoke and UAT proof.

## Terraform Guide

Terraform root:

```text
deploy/terraform/envs/prod
```

Modules:

```text
modules/gke-foundation
modules/global-edge
modules/tenant-cell
```

### gke-foundation

Creates foundation resources:

- VPC
- subnet and secondary ranges
- Cloud NAT
- private service access
- Artifact Registry
- private GKE Standard cluster
- node pools

Cost-cell override:

```text
deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json
```

Current cost-cell node pool:

```json
{
  "machine_type": "e2-standard-2",
  "node_locations": ["asia-south1-a"],
  "min_node_count": 1,
  "max_node_count": 4
}
```

### global-edge

Creates the public edge:

- global browser/admin HTTPS ALB
- global ingest HTTPS ALB
- managed certificates
- certificate map entries
- URL maps
- backend services
- standalone GKE NEGs
- strict mTLS for ingest using TrustConfig and ServerTLSPolicy
- Cloud Armor policy attachment when enabled

Current DNS is outside Cloud DNS, so `edge_dns_managed_zone` is null.

The GKE replacement for the old VM Caddy/reverse-proxy path is split by responsibility:

- Global HTTPS Load Balancer/URL map: public TLS termination, host routing, path routing, certificate maps, and the no-quota admin deny fallback.
- `web`: the browser-facing BFF. Browser code should call `/web-api/*`, not internal service DNS names. The BFF owns browser session handling and hides internal service topology.
- `api-gateway-core` / `api-gateway-alerts`: internal product API reverse-proxy/gateway behavior, auth guard, tenant/scope enforcement, service-client flows, and machine route handling.
- Google IAP: admin identity gate for `idp-admin.veyviz.com`. Cloud Armor, if later enabled, is only an additional WAF/rate-limit layer. Neither IAP nor Cloud Armor is the BFF or the application reverse proxy.

### tenant-cell

Creates tenant/cell resources:

- Cloud SQL for Keycloak when PostgreSQL mode is tenant-dedicated
- Cloud SQL for Forensics when PostgreSQL mode is tenant-dedicated
- Redis/Memorystore when Redis mode is tenant-dedicated
- GCS buckets when bucket mode is tenant-dedicated-bucket
- Secret Manager secret shells
- generated DB passwords
- Workload Identity GCP service accounts
- Secret Manager IAM bindings
- Cloud SQL client IAM
- TURN static IP

### Common Terraform Commands

Initialize:

```powershell
terraform -chdir=deploy/terraform/envs/prod init
```

Plan premium-cell:

```powershell
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json
```

Plan current e2-standard-2 cost-cell:

```powershell
terraform -chdir=deploy/terraform/envs/prod plan `
  -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json `
  -var-file=../../../config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json
```

Apply current e2-standard-2 cost-cell:

```powershell
terraform -chdir=deploy/terraform/envs/prod apply `
  -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json `
  -var-file=../../../config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json
```

Never apply Terraform without reviewing the plan, especially if it changes IPs, databases, buckets, cluster, node pools, or Secret Manager resources.

## Helm Guide

Helm chart:

```text
deploy/helm/veyviz-hub
```

Important values files:

```text
values.yaml              base production values
values-premium-cell.yaml premium-cell overrides
values-shared.yaml       shared-mode overrides
values-cost-cell.yaml    e2-standard-2 cost-cell runtime and HPA overrides
values-data-vm.yaml      external VM Redis/PostgreSQL endpoint override
values-uat-golden.yaml   synthetic UAT data seed job
```

Current live install shape:

```powershell
helm upgrade --install veyviz-prod deploy/helm/veyviz-hub `
  -n veyviz-prod --create-namespace `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-cost-cell.yaml `
  -f deploy/helm/veyviz-hub/values-uat-golden.yaml `
  -f <generated-image-digest-values.yaml>
```

The generated image digest file must point to Artifact Registry images using `@sha256` digests. Production should not use mutable tags as the final deploy contract.

## Managed vs VM Data Backend

Managed data profile:

```text
Terraform:
  postgres_mode = tenant-dedicated
  redis_mode = tenant-dedicated

Helm:
  dataPlane.postgres.backend = cloudsql
  dataPlane.redis.backend = memorystore
```

Effect:

- Terraform creates Cloud SQL PostgreSQL.
- Terraform creates Memorystore Redis.
- Keycloak renders the `cloud-sql-proxy` sidecar.
- Keycloak reaches PostgreSQL through `127.0.0.1:5432` inside the pod.

External VM data profile:

```text
Terraform:
  postgres_mode = external
  redis_mode = external
  cloud_sql_client_service_accounts = []

Helm:
  -f deploy/helm/veyviz-hub/values-data-vm.yaml
```

Effect:

- Terraform does not create Cloud SQL.
- Terraform does not create Memorystore.
- Keycloak does not render the `cloud-sql-proxy` sidecar.
- Keycloak and Forensics point at the configured private VM PostgreSQL endpoint.
- Redis host/port runtime values point at the configured private VM Redis endpoint.

Secret values still come from Secret Manager. For VM Redis/PostgreSQL, update
the same secret names to contain VM endpoint credentials/URLs. Do not put VM
passwords in Helm values.

Verification:

```powershell
node tools/deploy/data-backend-profile.test.mjs
terraform -chdir=deploy/terraform/envs/prod validate
node tools/deploy/validate-helm-runtime-chart.mjs `
  --chart deploy/helm/veyviz-hub `
  --values deploy/helm/veyviz-hub/values-premium-cell.yaml `
  --values deploy/helm/veyviz-hub/values-cost-cell.yaml `
  --values deploy/helm/veyviz-hub/values-data-vm.yaml
```

Operational warning: VM PostgreSQL shifts backup, patching, HA, disk, and
recovery responsibility from Google Cloud SQL to the operator.

Render only:

```powershell
helm template veyviz-prod deploy/helm/veyviz-hub `
  -n veyviz-prod `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-cost-cell.yaml
```

Inspect live values:

```powershell
helm get values veyviz-prod -n veyviz-prod -a
```

Inspect live manifest:

```powershell
helm get manifest veyviz-prod -n veyviz-prod
```

Rollback:

```powershell
helm history veyviz-prod -n veyviz-prod
helm rollback veyviz-prod <REVISION> -n veyviz-prod
kubectl rollout status deployment/web -n veyviz-prod
```

## Deploying to Another GCP Project

### Inputs needed

- target GCP project ID
- region, usually `asia-south1` unless explicitly changed
- DNS names
- global browser/admin IP or permission to reserve one
- global ingest IP or permission to reserve one
- TURN regional IP or permission to reserve one
- Artifact Registry repository
- Terraform state bucket
- Secret Manager values
- image digest values
- admin/viewer bootstrap users
- SMTP/TURN/forensics provider values if those features are enabled

### High-level flow

1. Authenticate:

```powershell
gcloud auth login
gcloud config set project <target-project>
```

2. Enable APIs:

```powershell
gcloud services enable `
  compute.googleapis.com `
  container.googleapis.com `
  artifactregistry.googleapis.com `
  secretmanager.googleapis.com `
  sqladmin.googleapis.com `
  redis.googleapis.com `
  certificatemanager.googleapis.com `
  networksecurity.googleapis.com `
  cloudbuild.googleapis.com
```

3. Bootstrap Terraform state for that project.

4. Copy premium-cell tfvars and change project-specific fields.

5. Build or copy images to the target Artifact Registry.

6. Apply Terraform.

7. Connect kubectl:

```powershell
gcloud container clusters get-credentials <cluster-name> --region <region> --project <target-project>
```

8. Install External Secrets and Secrets Store CSI if the cluster does not already have them.

9. Install Helm release with target project values and digest image values.

10. Point DNS to the new global IPs.

11. Run verification:

```powershell
node tools/quality/runtime-slo-security-check.mjs
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
```

## Current Runtime Pods and What They Do

Current long-running workloads in `veyviz-prod`:

| Workload                    |        Kind | Current replicas | Purpose                                                                                                                               |
| --------------------------- | ----------: | ---------------: | ------------------------------------------------------------------------------------------------------------------------------------- |
| `web`                       |  Deployment |                1 | Next.js UI, login entry, BFF `/web-api/*`, tenant menu resolution, reports UI, session handling.                                      |
| `api-gateway-core`          |  Deployment |                1 | Main API gateway for protected product APIs, auth guard, tenant enforcement, service-client flows, live tickets, topology forwarding. |
| `api-gateway-alerts`        |  Deployment |                1 | Alert-focused gateway routes and ingest paths.                                                                                        |
| `topology-service`          |  Deployment |                1 | Sites, floors, zones, cameras, devices, service clients, runtime-config change signaling.                                             |
| `alerts-service`            |  Deployment |                1 | Alerts, alert stats, alert evidence metadata, alert review flows.                                                                     |
| `analytics-service`         |  Deployment |                1 | Dashboard and analytics summaries, LNPR analytics, operational metrics.                                                               |
| `recordings-service`        |  Deployment |                1 | Recording metadata, signed URL decisions, recording lookup.                                                                           |
| `watchlist-service`         |  Deployment |                1 | Durable watchlist people/matches metadata and image/object refs.                                                                      |
| `forensics-service`         |  Deployment |                1 | Forensics searches/history/callback state. Processor dispatch currently disabled.                                                     |
| `reports-service`           |  Deployment |                1 | Report rendering, report exports, report templates, upload scanning integration.                                                      |
| `integration-dispatcher`    |  Deployment |                1 | Integration webhooks, retry/DLQ behavior, outbound event dispatch.                                                                    |
| `runtime-config-controller` |  Deployment |                1 | Kubernetes runtime-config reconciliation for MediaMTX, VerneMQ, cloud-processor, live-transcoder.                                     |
| `keycloak`                  |  Deployment |                1 | Identity provider, realms, OIDC clients, login theme, admin console.                                                                  |
| `mongodb`                   | StatefulSet |                1 | In-cluster MongoDB for current cost-cell product metadata databases.                                                                  |
| `vernemq`                   | StatefulSet |                1 | MQTT broker for live/video/event messaging.                                                                                           |
| `mediamtx`                  |  Deployment |                1 | RTSP/WebRTC media server.                                                                                                             |
| `live-transcoder`           |  Deployment |                1 | Live stream transcoding/fallback path.                                                                                                |
| `signaling`                 |  Deployment |                1 | WebRTC signaling.                                                                                                                     |
| `mqtt-bridge`               |  Deployment |                1 | MQTT bridge between live/event systems and APIs.                                                                                      |
| `turn`                      |  Deployment |                1 | TURN/STUN relay for WebRTC connectivity.                                                                                              |
| `clamav`                    |  Deployment |                1 | Malware scanning for upload/report/evidence paths.                                                                                    |
| `cloud-processor`           |  Deployment |                0 | AI/live processor placeholder. Currently scaled to zero by configuration.                                                             |

## Sidecars

A sidecar is an extra container inside the same pod as the main application container.

Current known sidecar:

| Pod        | Main container | Sidecar           | Purpose                                                                                                           |
| ---------- | -------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------- |
| `keycloak` | `keycloak`     | `cloud-sql-proxy` | Opens a local PostgreSQL connection to Cloud SQL so Keycloak can use `127.0.0.1:5432` without public DB exposure. |

The Secret Store CSI driver and External Secrets are not sidecars in these pods. They are cluster integrations/controllers that mount or sync secret values into pods or Kubernetes Secrets.

## One-Time Jobs and Bootstrap Pods

One-time pods are Kubernetes Jobs. They run to completion and should not stay as long-running Deployments.

Current or expected jobs:

| Job                               | Purpose                                                                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `mongodb-init`                    | Initializes MongoDB replica set/user/bootstrap state for the cost-cell in-cluster MongoDB.                                            |
| `keycloak-prod-bootstrap`         | Creates/updates Keycloak realm, login theme setting, clients, roles, and bootstrap users. It is rendered as Helm bootstrap job logic. |
| `keycloak-prod-bootstrap-<realm>` | Same bootstrap for additional realms such as `veyviz-prod-b`.                                                                         |
| `day-one-topology-bootstrap`      | Seeds day-one site/floor/zone/camera topology if enabled.                                                                             |
| `uat-golden-data-seed`            | Seeds synthetic UAT tenants, users, sites, cameras, alerts, recordings, LNPR events, watchlist, and operations data.                  |
| `forensics-migrate`               | Schema migration job path for Forensics. It must remain a controlled Job or pre-sync step, not a long-running Deployment.             |

Current completed jobs visible in the namespace:

```powershell
kubectl get job -n veyviz-prod
```

## User to Tenant Association

The current browser login tenant is resolved before the user is redirected to Keycloak.

Resolution code:

- `apps/web/lib/auth/tenant.ts`
- `apps/web/pages/api/auth/[...nextauth].ts`
- `apps/web/lib/auth/keycloak.ts`

Resolution order:

1. `x-veyviz-tenant` header
2. `?tenant=<tenant>` query parameter
3. `vv_tenant` cookie
4. configured static tenant:
   - `NEXT_PUBLIC_DEFAULT_TENANT`
   - `KEYCLOAK_DEFAULT_TENANT`
   - `KEYCLOAK_REALM`
5. fallback `master`

There is an allowlist:

```text
KEYCLOAK_ALLOWED_TENANTS
NEXT_PUBLIC_ALLOWED_TENANTS
```

If the request tenant is in the allowlist, it can override the default tenant. If it is not allowlisted, the static default wins.

The selected tenant becomes the Keycloak realm:

```text
https://<keycloak-base>/realms/<tenant>
```

After login, the session stores:

- tenant
- roles
- session handle
- access token metadata
- locale

The API gateway validates bearer tokens and derives tenant from:

1. `tenant_id` claim if present
2. issuer realm in `iss`, for example `/realms/veyviz-prod`

It rejects mismatches where `tenant_id` does not match the issuer realm.

### What if one user belongs to multiple tenants?

Today, the clean model is one realm login per tenant. A user can exist in multiple realms with the same email, but each login session is tied to one selected tenant/realm.

Example:

```text
admin@veyviz.com in realm veyviz-prod
admin@veyviz.com in realm veyviz-prod-b
```

The user chooses tenant A or tenant B by tenant selector/header/query/cookie before login. The resulting token/session is for that tenant only.

A single session that has all tenants at once is not the current primary model. To support that safely, the product would need:

- a tenant-switcher UI
- explicit user-tenant membership records
- token/session tenant switching
- backend authorization checks for every selected tenant
- audit trail showing which tenant context was active

Do not fake multi-tenant superuser access by ignoring tenant filters.

## KEDA, HPA, VPA, and Scaling

### KEDA

KEDA is not currently enabled.

Evidence:

```powershell
kubectl get crd | Select-String -Pattern "keda|scaledobject|scaledjob"
```

No KEDA CRDs were found, and `kubectl get scaledobject` is not supported by the cluster.

Use KEDA later if you want event-driven scale based on queues, Redis streams, Pub/Sub, Kafka, or custom metrics. Good candidates:

- integration-dispatcher by queue/DLQ depth
- report workers by report queue depth
- forensics dispatch workers by search/outbox depth
- media processors by active stream demand

### HPA

HPA is enabled in the current cost-cell Helm values:

```yaml
autoscaling:
  hpa:
    enabled: true
```

Template:

```text
deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml
```

Values:

```text
deploy/helm/veyviz-hub/values-cost-cell.yaml
```

Current HPA workloads:

- `web`
- `api-gateway-core`
- `api-gateway-alerts`
- `alerts-service`
- `analytics-service`
- `topology-service`
- `recordings-service`
- `watchlist-service`
- `forensics-service`
- `signaling`
- `mqtt-bridge`

Current HPA check:

```powershell
kubectl get hpa -n veyviz-prod -o wide
```

The current HPA uses absolute CPU/memory targets such as `150m`, `200m`, `350m`, and `256Mi`. That was intentional because tiny pod requests can make percentage-based utilization scale out too aggressively while idle.

### Workloads not HPA-enabled by default

These are intentionally not HPA-enabled today:

- `keycloak`
- `mongodb`
- `vernemq`
- `mediamtx`
- `turn`
- `live-transcoder`
- `cloud-processor`
- `clamav`
- `reports-service`
- `integration-dispatcher`
- `runtime-config-controller`

Reasons:

- stateful or singleton behavior
- connection-heavy workload
- requires distributed lock or lease before multiple replicas are safe
- high idle memory cost
- must not duplicate scheduling or dispatch work
- media workloads need demand-aware scaling, not blind CPU scaling

### VPA

VPA is not currently documented as enabled for this namespace. Before enabling VPA, decide whether it is recommendation-only or allowed to evict pods. Recommendation-only is safer for production.

## Cost-Cell Operating Model

Current goal:

- keep one GKE node running for low/no-usage production/UAT
- allow node pool max 4 so HPA can scale pods and Cluster Autoscaler can add nodes when needed
- avoid unnecessary always-on media proof publishing
- keep media/batch extra node pools absent

Current cost-cell files:

- `deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json`
- `deploy/helm/veyviz-hub/values-cost-cell.yaml`
- `docs/gke-e2-standard-2-cost-cell.md`

Current known high memory consumers:

- `clamav`
- `keycloak`
- `mongodb`

Watch these before real load:

```powershell
kubectl top nodes
kubectl top pods -n veyviz-prod --containers
kubectl get hpa -n veyviz-prod -o wide
```

## Secrets

Secret Manager is the source of truth for real cloud/application secrets. Kubernetes Secrets are projections or Helm release records.

Secret inventory:

```text
artifacts/secret-inventory-20260519.md
```

Rules:

- never store secret values in Git
- never paste secret values into chat or tickets
- prefer Secret Manager versions for rotation
- prefer Workload Identity and exact secret IAM over broad project secret accessor
- delete legacy VM secrets only after reference scan and successful deploy proof

Current active GKE secret sources use `veyviz-prod-premium-cell-*` names. Older `veyviz-prod-keycloak-demo-*` and VM-era names are legacy/shared names, not current GKE source.

## Keycloak and idp-admin

Keycloak serves:

- browser login
- OIDC token issuance
- admin console
- realms
- roles and clients

Product login users:

- `admin@veyviz.com`
- `viewer@veyviz.com`

The password values come from `keycloak-runtime-secrets` in Kubernetes, which syncs from Secret Manager. Do not print them in docs.

Keycloak admin console credentials are separate:

- `KEYCLOAK_ADMIN`
- `KEYCLOAK_ADMIN_PASSWORD`

`idp-admin.veyviz.com` is the public admin host. The selected production
restriction is Google IAP in front of Keycloak admin. Cloud Armor quota is no
longer a launch dependency for this admin path.

Current deny fallback:

- `https://hub.veyviz.com/keycloak/admin*` returns `404`.
- `https://hub.veyviz.com/keycloak/realms/master*` returns `404`.
- `https://idp-admin.veyviz.com/*` returns `404` while
  `edge_idp_admin_access_mode=deny`.
- Tenant OIDC endpoints such as `https://hub.veyviz.com/keycloak/realms/veyviz-prod/.well-known/openid-configuration` remain public and should return `200`.

IAP mode:

```json
{
  "edge_idp_admin_access_mode": "iap",
  "edge_idp_admin_iap_members": ["group:veyviz-prod-operators@example.com"]
}
```

Plan/apply Terraform with the normal tenant files plus an IAP override:

```powershell
terraform -chdir=deploy/terraform/envs/prod plan `
  -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json `
  -var-file=../../../config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json `
  -var-file=../../../config/tenants/veyviz-prod.idp-admin-iap.tfvars.json
```

The checked-in
`deploy/config/tenants/veyviz-prod.idp-admin-iap.example.tfvars.json` is a
template. Copy it to `veyviz-prod.idp-admin-iap.tfvars.json` and replace the
example group with the real Google user or group before applying.

Apply the Helm IAP override after Terraform routes `idp-admin` to the
IAP-protected backend:

```powershell
helm upgrade --install veyviz-prod deploy/helm/veyviz-hub `
  -n veyviz-prod `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-cost-cell.yaml `
  -f deploy/helm/veyviz-hub/values-idp-admin-iap.yaml `
  -f <active-image-digest-values.yaml>
```

This sets `KC_HOSTNAME=hub.veyviz.com` and
`KC_HOSTNAME_ADMIN=idp-admin.veyviz.com`. Human product login continues to use
`hub.veyviz.com`; Keycloak admin uses `idp-admin.veyviz.com`.

Terraform creates a separate IAP-protected Keycloak backend service for
`idp-admin`. Do not enable IAP on the normal `browser-keycloak` backend,
because that backend serves public tenant OIDC for `hub.veyviz.com`.

Private admin access remains available as a fallback while public `idp-admin`
is denied or IAP is being configured:

- primary: Tailscale, owned by Helm through `Service/keycloak-admin-tailscale`
- fallback: local `kubectl port-forward` to `svc/keycloak`

The e2-standard-2 cost-cell profile enables the Tailscale private Service:

```yaml
keycloakAdminPrivateAccess:
  enabled: true
  hostname: keycloak-admin-prod
```

That Service is `ClusterIP`, annotated for Tailscale operator exposure, and
does not create a Kubernetes Ingress, NodePort, or public LoadBalancer. It only
becomes reachable in the tailnet if the Tailscale Kubernetes operator is
installed and allowed to expose Services.

Fallback port-forward command:

```powershell
gcloud config set project surveillance-demo-490508
gcloud container clusters get-credentials veyviz-gke-prod-asia-south1 `
  --region asia-south1 `
  --project surveillance-demo-490508

kubectl -n veyviz-prod port-forward svc/keycloak 18080:8080
```

Open:

```text
http://127.0.0.1:18080/keycloak/admin/master/console/
```

Use `KEYCLOAK_ADMIN` and `KEYCLOAK_ADMIN_PASSWORD` from
`keycloak-runtime-secrets`; copy the password through the shell or secret
manager and do not print it into tickets, docs, or chat.

Helm enables Redis-backed application rate limits as the in-product abuse
brake:

```yaml
runtime:
  apiRateLimitEnabled: 'true'
  apiRateLimitLimit: '120'
  apiRateLimitTtlMs: '60000'
  rateLimitTrustedProxyHops: '1'
  webAuthRateLimitEnabled: 'true'
  webAuthRateLimitLimit: '20'
  webAuthRateLimitWindowMs: '60000'
  webBffRateLimitEnabled: 'true'
  webBffRateLimitLimit: '240'
  webBffRateLimitWindowMs: '60000'
```

These values protect Keycloak login callbacks, the web BFF `/web-api/*`
surface, and API Gateway routes after traffic reaches the cluster. Redis is the
right store for short-lived rate-limit counters because the keys expire and can
be rebuilt. Do not use Keycloak PostgreSQL/Cloud SQL for abuse counters; that
database is the durable identity authority and must not be put under extra
write load from abusive traffic. IAP protects the `idp-admin` entry point before
Keycloak admin is reached; Redis limits remain defense in depth for the product
and API surfaces.

`rateLimitTrustedProxyHops: '1'` means the app trusts the Google load balancer
as the last proxy hop and uses the client IP immediately before that hop in
`X-Forwarded-For`. Do not set this to `0`; doing so would allow a caller to
spoof fresh rate-limit buckets by sending their own forwarded header. If another
trusted edge such as Cloudflare is placed in front of Google, increase the hop
count deliberately after validating the observed header chain.

## Runtime Config

GKE runtime config path:

- `runtime-config-controller`
- `runtime-config-request`
- `runtime-config-status`
- generated ConfigMaps for MQTT ACL, processor camera list, and transcoder camera list

Do not reintroduce `runtime-config-refresher` as a GKE runtime. That was a VM/Compose helper.

Runtime config is triggered when topology/device/service-client changes require generated runtime files to change. The controller reconciles Kubernetes ConfigMaps and updates consumers.

Useful checks:

```powershell
kubectl get configmap runtime-config-status -n veyviz-prod -o yaml
kubectl logs deploy/runtime-config-controller -n veyviz-prod
```

## External Machine Ingest

Machine ingest domain:

```text
hubingest.veyviz.com
```

Terraform owns the ingest global ALB. It uses strict frontend mTLS. The load balancer rejects invalid client certificates and injects trusted certificate headers only after verification.

Expected machine paths include:

- `/ingest-bootstrap/*`
- `/connector-bootstrap/*`
- `/ingest-api/*`
- `/connector-api/*`

Do not trust caller-supplied client certificate headers from direct pod/internal traffic. Only trust the sanitized headers from the managed ingest load balancer path.

## Common Admin Tasks

### Add a user to a tenant

Current model is Keycloak realm per tenant. Add or update the user in the target realm, then assign product roles/permissions through access control bootstrap or UI.

For UI-driven operations:

1. Login as admin.
2. Open Access Control.
3. Create or select user.
4. Assign global, site-scoped, or camera-scoped roles.
5. Verify direct URL access and navigation visibility.
6. Confirm the IAM/audit row exists.

### Add a site, floor, zone, and camera

1. Open Site Topology or Settings/inventory path.
2. Create site.
3. Create floors/agents.
4. Create zones.
5. Register cameras.
6. Confirm the camera appears in Dashboard, Live, Alerts filters, Recordings filters, LPR camera filters, Drawings, and Forensics source picker where permitted.
7. Confirm runtime-config status updates.

### Enroll an external service client

1. Login as admin.
2. Open service clients.
3. Create/enroll client.
4. Generate bootstrap package.
5. Install package on the external service.
6. Test mTLS bootstrap/rotation against `hubingest.veyviz.com`.
7. Verify service-client cert status and audit records.

### Delete synthetic UAT data later

UAT data is distinguishable by:

- tenants: `veyviz-uat-a`, `veyviz-uat-b`
- display prefix: `[UAT-COST-CELL]`
- object prefixes: `uat_a_`, `uat_b_`
- metadata:
  - `source=synthetic-uat`
  - `managedBy=veyviz-uat-golden-data`

Manual runbook:

```text
docs/uat-golden-data-manual-runbook.md
```

Do not run broad deletes without filtering by those identifiers.

## Developer Workflow

Build and validate code locally:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @veyviz/shared run build
```

Run relevant tests for changed services. For deployment-related changes, run:

```powershell
pnpm run deploy:helm:render
pnpm run deploy:helm:validate
git diff --check
```

Images should be built by Cloud Build, pushed to Artifact Registry, scanned, and deployed by digest.

Key image digest helper:

```text
tools/deploy/generate-helm-image-values.mjs
```

## SRE Verification Checklist

Cluster health:

```powershell
kubectl get pods -n veyviz-prod
kubectl get deploy,statefulset,job -n veyviz-prod
kubectl top nodes
kubectl top pods -n veyviz-prod --containers
```

Helm:

```powershell
helm status veyviz-prod -n veyviz-prod
helm history veyviz-prod -n veyviz-prod
helm get values veyviz-prod -n veyviz-prod -a
```

Edge:

```powershell
gcloud compute url-maps list --project=surveillance-demo-490508
gcloud compute backend-services list --project=surveillance-demo-490508 --global
```

Runtime smoke:

```powershell
node tools/quality/runtime-slo-security-check.mjs
```

Auth smoke:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
```

Product matrix smoke:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
```

Tenant isolation:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-tenant-isolation-uat.spec.ts --project=chromium
```

## Troubleshooting

### Login page shows default grey Keycloak screen

Likely causes:

- Keycloak image does not contain `/opt/keycloak/themes/veyviz`.
- realm `loginTheme` is blank.

Permanent repo path:

- `docker/keycloak/Dockerfile`
- `cloudbuild.keycloak-theme.yaml`
- `deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml`
- `tools/deploy/keycloak-theme-packaging.test.mjs`

Check:

```powershell
kubectl exec -n veyviz-prod deploy/keycloak -c keycloak -- /bin/bash -lc "test -d /opt/keycloak/themes/veyviz && find /opt/keycloak/themes/veyviz/login -maxdepth 2 -type f"
```

### App works but HPA does not add nodes

Check:

```powershell
kubectl get hpa -n veyviz-prod -o wide
kubectl top nodes
kubectl describe hpa web-hpa -n veyviz-prod
gcloud container node-pools describe app --cluster <cluster> --region asia-south1 --project surveillance-demo-490508
```

Remember: HPA scales pods. Cluster Autoscaler scales nodes only when pods cannot be scheduled due to resource pressure.

### Pod is crashlooping

Check:

```powershell
kubectl describe pod <pod> -n veyviz-prod
kubectl logs <pod> -n veyviz-prod --all-containers --tail=200
```

Then fix Helm values, image, Secret Manager values, or Terraform resources. Do not leave manual pod edits as the final fix.

### Tenant data appears wrong

Check:

- browser selected tenant
- `vv_tenant` cookie
- `KEYCLOAK_ALLOWED_TENANTS`
- access token issuer realm
- `tenant_id` claim
- API gateway tenant rejection logs
- product DB records filtered by tenantId

### Runtime config did not update after camera/device change

Check:

```powershell
kubectl logs deploy/runtime-config-controller -n veyviz-prod --tail=200
kubectl get configmap runtime-config-status -n veyviz-prod -o yaml
kubectl get configmap runtime-config-request -n veyviz-prod -o yaml
```

## Backup and Restore Expectations

Production acceptance should include drills for:

- Cloud SQL PITR restore for Keycloak
- Cloud SQL PITR restore for Forensics
- Mongo restore
- GCS bucket versioning and restore
- Secret Manager version rollback
- Helm rollback
- object restore through backup tooling
- Redis recreation with no durable product data loss

Redis is not durable product truth. Product truth should live in Cloud SQL, MongoDB, or GCS depending on subsystem.

## What Not To Do

- Do not use the old VM IP as the final GKE front door.
- Do not deploy mutable image tags to production.
- Do not patch Kubernetes workloads manually as the final state.
- Do not store real secrets in Git.
- Do not expose raw RTSP, MQTT, Redis, MongoDB, or PostgreSQL publicly.
- Do not run Forensics migrations as a long-running Deployment.
- Do not reintroduce VM `runtime-config-refresher` into GKE.
- Do not claim full product UAT until the full matrix is executed and evidence is saved.

## Primary Files

Tenant config:

- `deploy/config/tenants/README.md`
- `deploy/config/tenants/veyviz-prod.yaml`
- `deploy/config/tenants/veyviz-prod.shared.yaml`
- `deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json`
- `deploy/config/tenants/veyviz-prod.shared.tfvars.json`
- `deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json`

Helm:

- `deploy/helm/veyviz-hub/Chart.yaml`
- `deploy/helm/veyviz-hub/values.yaml`
- `deploy/helm/veyviz-hub/values-premium-cell.yaml`
- `deploy/helm/veyviz-hub/values-shared.yaml`
- `deploy/helm/veyviz-hub/values-cost-cell.yaml`
- `deploy/helm/veyviz-hub/values-uat-golden.yaml`
- `deploy/helm/veyviz-hub/templates/autoscaling-hpa.yaml`

Terraform:

- `deploy/terraform/README.md`
- `deploy/terraform/envs/prod/main.tf`
- `deploy/terraform/envs/prod/variables.tf`
- `deploy/terraform/modules/gke-foundation`
- `deploy/terraform/modules/global-edge`
- `deploy/terraform/modules/tenant-cell`

Runtime and UAT:

- `docs/full-product-uat-regression-matrix.md`
- `docs/production-uat-regression-matrix.md`
- `docs/uat-golden-data-manual-runbook.md`
- `deploy/config/uat/golden-data-isolation.yaml`
- `artifacts/secret-inventory-20260519.md`
