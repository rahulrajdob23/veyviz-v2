# GKE Fresh Deployment Click-By-Click Runbook

This guide deploys Veyviz Hub from scratch into a GCP project using Terraform
for cloud infrastructure and Helm for Kubernetes runtime. No final-state
workload patching with `kubectl edit`.

## 1. Choose Deployment Shape

Pick one shape before touching GCP.

| Shape               | Use when                                                                                                       | Terraform files                                                    | Helm values                                                                 | Why                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Shared              | Many tenants share one runtime; lowest cost; logical tenant isolation.                                         | `veyviz-prod.shared.tfvars.json`                                   | `values.yaml`, `values-shared.yaml`                                         | One platform plane. Cheaper. Requires strong tenant filters/tests.                                                                 |
| Premium shared cell | Multiple realms/tenants in one dedicated customer cell; tenant-specific reports/modules; cost-cell DB allowed. | `veyviz-prod.premium-cell.tfvars.json` plus optional cost override | `values.yaml`, `values-premium-cell.yaml`, optional `values-cost-cell.yaml` | Dedicated cell, but multiple tenant realms inside it. Good default for Lulu/Oberon/Full Screen Cinemas in one customer deployment. |
| Isolated premium    | One customer/project/cluster boundary.                                                                         | Copy premium-cell tfvars to new project/state                      | Same as premium-cell                                                        | Strongest isolation. More cost. Best for regulated or country/customer isolation.                                                  |
| VM data backend     | Use private VM Redis/PostgreSQL instead of Memorystore/Cloud SQL.                                              | Add `veyviz-prod.external-vm-data.tfvars.json` override            | Add `values-data-vm.yaml`                                                   | Lower managed-service cost, but operator owns DB/Redis backup, patching, HA, disk, monitoring.                                     |
| UAT overlay         | Need synthetic test tenants/data.                                                                              | No Terraform change                                                | Add `values-uat-golden.yaml`                                                | Seeds test tenants/users/sites/cameras/alerts/LPR/recordings.                                                                      |

Example current preferred low-cost production-like shape:

```text
Premium shared cell + cost-cell infra
Terraform: premium-cell tfvars + e2-standard-2-cost-cell tfvars
Helm: values.yaml + values-premium-cell.yaml + values-cost-cell.yaml
```

VM data backend example:

```text
Terraform: premium-cell tfvars + e2-standard-2-cost-cell tfvars + external-vm-data tfvars
Helm: values.yaml + values-premium-cell.yaml + values-cost-cell.yaml + values-data-vm.yaml
PostgreSQL VM: 10.250.0.10:5432
Redis VM: 10.250.0.11:6379
```

## 2. Collect Inputs

Create this sheet before deployment.

| Input              | Example                                           | Why                                                   |
| ------------------ | ------------------------------------------------- | ----------------------------------------------------- |
| GCP project ID     | `customer-prod-123`                               | All resources live here.                              |
| Region             | `asia-south1`                                     | Cloud SQL, GKE, Redis, buckets.                       |
| Zone               | `asia-south1-a`                                   | Cost-cell single node zone.                           |
| Namespace          | `veyviz-prod`                                     | Kubernetes runtime boundary.                          |
| Cluster name       | `veyviz-gke-prod-asia-south1`                     | GKE target.                                           |
| Hub host           | `hub.customer.com`                                | Browser product.                                      |
| IDP admin host     | `idp-admin.customer.com`                          | Public host stays blocked unless Cloud Armor enabled. |
| Ingest host        | `ingest.customer.com`                             | Machine mTLS ingest.                                  |
| Tenant realms      | `lulu-mall`, `oberon-mall`, `full-screen-cinemas` | Keycloak realms and tenant IDs.                       |
| Tailscale hostname | `keycloak-admin-prod`                             | Private Keycloak admin path.                          |
| Cloud Armor CIDRs  | `203.0.113.10/32`                                 | Admin allowlist when quota exists.                    |

## 3. GCP Console Setup

### Create or select project

1. Open GCP Console.
2. Top bar project selector.
3. Click `New Project`.
4. Name: `Veyviz Customer Production`.
5. Project ID: choose stable ID, for example `customer-veyviz-prod`.
6. Click `Create`.
7. Reopen project selector.
8. Select new project.

Why: Terraform uses project ID. Changing project later means new resources.

### Link billing

1. Console left menu.
2. `Billing`.
3. `Link a billing account`.
4. Select billing account.
5. Click `Set account`.

Why: GKE, Cloud SQL, Redis, load balancers, and NAT cannot run without billing.

### Enable APIs

Console clicks:

1. `APIs & Services`.
2. `Library`.
3. Search and enable each:
   - Kubernetes Engine API
   - Compute Engine API
   - Cloud SQL Admin API
   - Secret Manager API
   - Artifact Registry API
   - Cloud Build API
   - Certificate Manager API
   - Network Security API
   - Service Networking API
   - IAM Service Account Credentials API
   - Cloud Resource Manager API

CLI equivalent:

```powershell
$PROJECT_ID="customer-veyviz-prod"
gcloud config set project $PROJECT_ID
gcloud services enable `
  container.googleapis.com `
  compute.googleapis.com `
  sqladmin.googleapis.com `
  secretmanager.googleapis.com `
  artifactregistry.googleapis.com `
  cloudbuild.googleapis.com `
  certificatemanager.googleapis.com `
  networksecurity.googleapis.com `
  servicenetworking.googleapis.com `
  iamcredentials.googleapis.com `
  cloudresourcemanager.googleapis.com
```

Why: Terraform resources fail if their API is disabled.

### Check quotas

Console clicks:

1. `IAM & Admin`.
2. `Quotas & System Limits`.
3. Filter region: chosen region, for example `asia-south1`.
4. Search:
   - `E2_CPUS`
   - `IN_USE_ADDRESSES`
   - `CPUS`
   - `SECURITY_POLICIES`
   - `SECURITY_POLICY_RULES`
   - `SECURITY_POLICY_CEVAL_RULES`

Minimum for e2 cost-cell:

```text
E2_CPUS >= 2 in chosen region
Cloud Armor quotas can be 0 only if edge_cloud_armor_enabled=false
```

Why: without E2 quota, GKE cannot create the node. Without Cloud Armor quota,
public idp-admin must stay blocked.

## 4. Local Workstation Setup

Install:

```text
gcloud CLI
terraform
helm
kubectl
node/pnpm
git
```

Login:

```powershell
gcloud auth login
gcloud auth application-default login
gcloud config set project customer-veyviz-prod
```

Clone repo:

```powershell
git clone <repo-url> veyviz-hub
cd veyviz-hub
pnpm install --frozen-lockfile
```

Why: `gcloud auth login` is human CLI auth. Application-default auth is used by
Terraform Google provider.

## 5. Configure Tenants

### Premium shared example

Edit:

```text
deploy/helm/veyviz-hub/values-premium-cell.yaml
```

Example tenant catalog:

```yaml
tenantCatalog:
  tenants:
    - realm: lulu-mall
      displayName: Lulu Mall
      report:
        siteName: Lulu Mall
        siteLocation: Kochi, India
        preparedFor: Lulu Mall Security Operations
        siteScope: entire-mall
      modules:
        dashboard: true
        alerts: true
        watchlist: true
        analytics: true
        live: true
        lnpr: true
        recordings: true
        operationsLedger: false
        forensics: true
        siteTopology: true
        iam: true
        settings: true
      services:
        operationsLedger:
          enabled: false
          enabledSiteIds: []
          rulePacks: []
          identityEnabled: false
          reportsEnabled: false
    - realm: oberon-mall
      displayName: Oberon Mall
      report:
        siteName: Oberon Mall
        siteLocation: Kochi, India
        preparedFor: Oberon Mall Operations
        siteScope: entire-mall
      modules:
        operationsLedger: false
      services:
        operationsLedger:
          enabled: false
    - realm: full-screen-cinemas
      displayName: Full Screen Cinemas
      report:
        siteName: Full Screen Cinemas
        siteLocation: Mumbai, India
        preparedFor: Full Screen Cinemas Operations
        siteScope: all-screens
      modules:
        operationsLedger: false
      services:
        operationsLedger:
          enabled: false
```

Why: reports, realm display name, tenant menu, and backend gates must come from
one tenant catalog. Global `REPORT_SITE_NAME=Full Screen Cinemas` is wrong for
premium shared.

### Cost-cell override

Use:

```text
deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json
deploy/helm/veyviz-hub/values-cost-cell.yaml
```

Why: keeps GKE, but starts with one `e2-standard-2` node and small DB/Redis.
HPA can scale pods. Cluster Autoscaler can add nodes up to max.

### Cloud Armor choice

If quota unavailable:

```json
"edge_cloud_armor_enabled": false
```

Result:

```text
idp-admin public host -> blocked
Tailscale admin -> primary
kubectl port-forward -> fallback
Redis app/API rate limits -> enabled
```

If quota available:

```json
"edge_cloud_armor_enabled": true,
"edge_idp_admin_allowed_cidrs": ["203.0.113.10/32"]
```

Why: public admin needs edge allowlist/WAF. Without allowlist, Terraform should
fail planning.

## 6. Configure Terraform Values

Copy current examples:

```powershell
Copy-Item deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json deploy/config/tenants/customer-prod.premium-cell.tfvars.json
Copy-Item deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json deploy/config/tenants/customer-prod.cost-cell.tfvars.json
```

Edit at minimum:

```json
{
  "project_id": "customer-veyviz-prod",
  "region": "asia-south1",
  "cluster_name": "veyviz-gke-prod-asia-south1",
  "tenant_id": "customer-prod",
  "kubernetes_namespace": "veyviz-prod",
  "hub_domain": "hub.customer.com",
  "idp_admin_domain": "idp-admin.customer.com",
  "ingest_domain": "ingest.customer.com",
  "node_locations": ["asia-south1-a"]
}
```

Why: Terraform names cloud resources and edge domains from these values.

## 7. Create Secret Manager Values

Use Secret Manager for real values. Do not put secret values in Git.

Console clicks:

1. `Security`.
2. `Secret Manager`.
3. `Create Secret`.
4. Name: exact Terraform/Helm expected secret name.
5. Value: paste secret.
6. Region/replication: automatic or chosen policy.
7. Click `Create`.

CLI example:

```powershell
$SECRET="real-password-value"
$SECRET | gcloud secrets create veyviz-prod-keycloak-admin-password --data-file=-
```

Categories needed:

```text
Keycloak admin password
admin/viewer bootstrap passwords
NextAuth/session secrets
internal service token
TURN static auth secret
Mongo/Cloud SQL passwords if not generated by Terraform
webhook signing secrets
forensics callback/client secrets when real processor exists
```

Why: Workload Identity and Secret Manager keep secrets out of repo and images.

## 8. Build Images

Production images must be built by Cloud Build and deployed by digest.

Typical pattern:

```powershell
gcloud builds submit --config cloudbuild.yaml --project customer-veyviz-prod
```

Generate digest values:

```powershell
node tools/deploy/generate-helm-image-values.mjs `
  --project customer-veyviz-prod `
  --location asia-south1 `
  --repository veyviz-images `
  --out artifacts/image-release/customer-prod/helm-image-values.yaml
```

Why: Helm should deploy `@sha256`, not mutable `:latest`.

## 9. Apply Terraform

Initialize:

```powershell
terraform -chdir=deploy/terraform/envs/prod init
```

Plan:

```powershell
terraform -chdir=deploy/terraform/envs/prod plan `
  -var-file=../../../config/tenants/customer-prod.premium-cell.tfvars.json `
  -var-file=../../../config/tenants/customer-prod.cost-cell.tfvars.json
```

Review plan. Confirm it creates expected:

```text
VPC/subnet/NAT
GKE cluster/node pool
Artifact Registry
Cloud SQL
Redis
GCS buckets
Secret Manager shells/IAM
global hub/idp-admin load balancer
global ingest mTLS load balancer
TURN IP
```

Apply:

```powershell
terraform -chdir=deploy/terraform/envs/prod apply `
  -var-file=../../../config/tenants/customer-prod.premium-cell.tfvars.json `
  -var-file=../../../config/tenants/customer-prod.cost-cell.tfvars.json
```

Why: cloud infrastructure must exist before Helm can bind Workload Identity,
NEGs, DBs, Redis, and secrets.

## 10. Connect Kubectl

```powershell
gcloud container clusters get-credentials veyviz-gke-prod-asia-south1 `
  --region asia-south1 `
  --project customer-veyviz-prod
```

Verify:

```powershell
kubectl get nodes
kubectl get ns
```

Why: Helm deploys into this cluster context.

## 11. Render and Validate Helm

Render:

```powershell
helm template veyviz-prod deploy/helm/veyviz-hub `
  -n veyviz-prod `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-cost-cell.yaml `
  -f artifacts/image-release/customer-prod/helm-image-values.yaml
```

Validate:

```powershell
node tools/deploy/validate-helm-runtime-chart.mjs `
  --chart deploy/helm/veyviz-hub `
  --values deploy/helm/veyviz-hub/values-premium-cell.yaml `
  --values deploy/helm/veyviz-hub/values-cost-cell.yaml `
  --values artifacts/image-release/customer-prod/helm-image-values.yaml `
  --require-digests `
  --reject-placeholders
```

Why: catches scaffold images, missing runtime contracts, and placeholders before
pods start.

## 12. Install Helm

Without UAT seed:

```powershell
helm upgrade --install veyviz-prod deploy/helm/veyviz-hub `
  -n veyviz-prod --create-namespace `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-cost-cell.yaml `
  -f artifacts/image-release/customer-prod/helm-image-values.yaml
```

With UAT seed:

```powershell
helm upgrade --install veyviz-prod deploy/helm/veyviz-hub `
  -n veyviz-prod --create-namespace `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-cost-cell.yaml `
  -f deploy/helm/veyviz-hub/values-uat-golden.yaml `
  -f artifacts/image-release/customer-prod/helm-image-values.yaml
```

Why: Helm creates Deployments, Services, Jobs, ConfigMaps, HPAs, ExternalSecrets,
and runtime config.

## 13. Verify Kubernetes Runtime

```powershell
kubectl get pods -n veyviz-prod
kubectl get deploy,sts,job -n veyviz-prod
kubectl get hpa -n veyviz-prod
kubectl top nodes
kubectl top pods -n veyviz-prod --containers
```

Expected:

```text
Deployments available
StatefulSets ready
bootstrap jobs completed
no CrashLoopBackOff
HPA present for stateless services
```

## 14. Configure DNS

After Terraform outputs IPs:

DNS provider clicks:

1. Open DNS provider.
2. Open domain zone, for example `customer.com`.
3. Add/replace A record:
   - `hub.customer.com -> <browser_admin_global_ip>`
   - `idp-admin.customer.com -> <browser_admin_global_ip>`
   - `ingest.customer.com -> <ingest_global_ip>`
4. Save.
5. Wait for DNS propagation.

Verify:

```powershell
nslookup hub.customer.com
nslookup idp-admin.customer.com
nslookup ingest.customer.com
```

Why: certificates and users need stable hostnames.

## 15. Keycloak Admin Access

Public `idp-admin` remains blocked if Cloud Armor is false.

Primary Tailscale path:

```text
http://keycloak-admin-prod.<tailnet>.ts.net/keycloak/admin/master/console/
```

Fallback port-forward:

```powershell
kubectl -n veyviz-prod port-forward svc/keycloak 18080:8080
```

Open:

```text
http://127.0.0.1:18080/keycloak/admin/master/console/
```

Copy password without printing:

```powershell
$p = kubectl -n veyviz-prod get secret keycloak-runtime-secrets `
  -o jsonpath="{.data.KEYCLOAK_ADMIN_PASSWORD}"
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p)) | Set-Clipboard
```

Why: admin console must not be publicly exposed before Cloud Armor/IAP/allowlist.

## 16. Product Smoke Tests

Set environment:

```powershell
$env:E2E_WEB_NO_SERVER="1"
$env:E2E_WEB_BASE_URL="https://hub.customer.com"
$env:E2E_IGNORE_HTTPS_ERRORS="1"
$env:E2E_DEFAULT_TENANT="lulu-mall"
$env:RUNTIME_BASE_URL="https://hub.customer.com"
$env:RUNTIME_GATEWAY_HEALTH_URL="https://hub.customer.com/api/healthz"
$env:RUNTIME_LOGIN_URL="https://hub.customer.com/login"
```

Run:

```powershell
node tools/quality/runtime-slo-security-check.mjs
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-tenant-isolation-uat.spec.ts --project=chromium
```

Why: proves login, protected routes, tenant isolation, and public edge health.

## 17. Manual Product UAT

Minimum manual pass:

```text
Admin global: open all tabs, create/view data.
Viewer global: read-only, no write buttons.
Site-scoped viewer: only assigned site.
Camera-scoped viewer: only assigned cameras.
Forensics read-only: history visible, execute blocked.
No-access user: tabs hidden/denied.
Revoked user: redirected to login.
```

Cross-surface identity pass:

```text
Same camera must match across Dashboard, Alerts, Live, LPR, Topology View,
Drawings, Recordings, and Forensics source picker.
```

Why: premium shared is only real if Tenant A never sees Tenant B and scoped
users never see unscoped cameras.

## 18. Rollback

Helm rollback:

```powershell
helm history veyviz-prod -n veyviz-prod
helm rollback veyviz-prod <revision> -n veyviz-prod
```

Terraform rollback:

```powershell
git checkout <previous-known-good-config>
terraform -chdir=deploy/terraform/envs/prod plan ...
terraform -chdir=deploy/terraform/envs/prod apply ...
```

Why: app rollback is Helm. Cloud resource rollback is Terraform.

## 19. Replicate Into Another GCP Project

Repeat same process with changed:

```text
project_id
Terraform backend bucket
domain names
reserved IP names or addresses
cluster name
namespace
tenant realms
secret names/prefixes
Artifact Registry project/repository
image digest values file
DNS records
```

Do not reuse:

```text
production Secret Manager secret names
production buckets
production Terraform state bucket
production IPs unless intentionally migrated
```

Why: isolated premium requires separate blast radius.

## 20. Common Config Combinations

### Lowest cost GKE UAT

```text
Terraform: premium-cell + e2-standard-2-cost-cell
Helm: values.yaml + values-premium-cell.yaml + values-cost-cell.yaml + values-uat-golden.yaml
Cloud Armor: false if quota unavailable
Admin: Tailscale + port-forward
```

### Premium shared, multiple malls/cinemas

```text
Terraform: premium-cell + optional cost-cell DB/Redis
Helm: tenantCatalog with lulu-mall, oberon-mall, full-screen-cinemas
Operations Ledger: disabled in tenantCatalog if nobody purchased/needs it
Reports: tenant-specific report block per realm
```

### Full premium HA

```text
Terraform: premium-cell only, no cost-cell override
Node pools: app/media/batch as configured
Cloud SQL: HA
Redis: Standard/HA if required
Cloud Armor: true with CIDR allowlist
Helm: values.yaml + values-premium-cell.yaml
```

### Isolated country/customer deployment

```text
New GCP project
New Terraform backend
Premium-cell config copied and renamed
Separate DNS records
Separate Artifact Registry digest values
Separate Secret Manager secrets
```
