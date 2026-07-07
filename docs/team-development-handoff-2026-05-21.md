# Veyviz Hub Development Handoff - 2026-05-21

This handoff lets a new engineering/SRE/product team resume the Veyviz Hub GKE
work without reading the full chat transcript.

Do not paste secret values into issues, docs, pull requests, or chat. Secret
names and paths are safe to discuss; secret values are not.

## Current Repo State

| Item                 | Value                                                            |
| -------------------- | ---------------------------------------------------------------- |
| Repo working tree    | `C:\Users\rahul\.codex\worktrees\phase4-actual-merge\veyviz-hub` |
| Branch               | `codex/phase4-product-sync-merge`                                |
| Latest pushed commit | `ee535cc0 feat: harden admin access and deployment runbooks`     |
| Merge source         | `origin/veyviz_hub_with_dashboard`                               |
| Product head merged  | `26785dda9ad34213ec427929f45afb7a60d652b0`                       |
| Merge base           | `75fb887f5454a3243a74e292a6dabf90af892ae7`                       |

Latest commit was pushed to:

```text
origin/codex/phase4-product-sync-merge
```

## Current Live Environment

| Item                        | Value                                                      |
| --------------------------- | ---------------------------------------------------------- |
| GCP project                 | `surveillance-demo-490508`                                 |
| Region                      | `asia-south1`                                              |
| Zone used by cost-cell node | `asia-south1-a`                                            |
| Namespace                   | `veyviz-prod`                                              |
| Active runtime shape        | premium-cell runtime with e2-standard-2 cost-cell override |
| Cluster                     | `veyviz-gke-prod-asia-south1`                              |
| Helm release                | `veyviz-prod`                                              |
| Browser host                | `hub.veyviz.com`                                           |
| Public admin host           | `idp-admin.veyviz.com`                                     |
| Machine ingest host         | `ingest.veyviz.com`                                        |
| Browser/admin global IP     | `34.98.80.50`                                              |
| Ingest global IP            | `35.201.126.219`                                           |
| TURN IP                     | `34.14.194.77`                                             |
| Old VM public IP            | not final front door; old app VM terminated                |

DNS currently points:

```text
hub.veyviz.com        A 34.98.80.50
idp-admin.veyviz.com  A 34.98.80.50
ingest.veyviz.com     A 35.201.126.219
```

Public `idp-admin.veyviz.com` is intentionally blocked until the Google IAP
admin backend is applied and verified.

## Product/Architecture Decisions Already Made

### Final front door

- Do not preserve the old VM IP.
- Use Terraform-owned global HTTPS load balancers.
- `hub.veyviz.com` and `idp-admin.veyviz.com` share the browser/admin edge IP.
- `ingest.veyviz.com` uses a separate machine ingest edge IP with strict
  frontend mTLS.

### Runtime ownership

- Terraform owns cloud infrastructure.
- Helm owns Kubernetes runtime.
- Product UI owns product data.
- Do not hot-patch Deployments, Services, ConfigMaps, or Secrets as final state.
  Any permanent change must live in Terraform, Helm, or product-admin data.

### GKE runtime config

- `runtime-config-controller` remains the Kubernetes runtime-config path.
- Do not reintroduce VM `runtime-config-refresher` as GKE runtime.
- Runtime config changes should reconcile generated ConfigMaps for MQTT ACLs,
  processor camera list, transcoder camera list, and related live runtime
  config.

### Ingest

- `ingest.veyviz.com` is required day one.
- Dedicated `external-ingest-api` scaffold is not production source.
- API Gateway owns machine ingest route behavior for:
  - `/ingest-bootstrap/*`
  - `/connector-bootstrap/*`
  - `/ingest-api/*`
  - `/connector-api/*`
- Load balancer mTLS must reject missing/invalid client certs and overwrite
  spoofed client-cert headers.

### Forensics

- Forensics UI remains visible.
- Real AI processor is intentionally not wired yet.
- Do not use `forensics-mock-processor` as production proof.
- Forensics processor disabled mode returns expected "processor integration is
  not configured yet" behavior.
- `forensics-migrate` must stay Job/pre-sync style, not long-running
  Deployment.

### Tenant model

Repo supports:

- shared
- premium-cell
- premium shared cell through tenantCatalog inside a dedicated cell
- isolated premium as a pattern: copy premium-cell into separate project/cluster

Current premium shared work added Helm `tenantCatalog` as source of truth for:

- Keycloak realms
- display names
- tenant-specific report identity
- visible modules
- Operations Ledger backend gates

Example tenant catalog tenants:

```text
lulu-mall
oberon-mall
full-screen-cinemas
```

Operations Ledger can be hidden and backend-disabled per tenant through the
catalog. If no tenant requires it, service-pack capability can be omitted from
the runtime surface where chart support exists.

### Data-service decision

Current first-class supported path:

- Redis: Google Memorystore
- PostgreSQL: Cloud SQL for PostgreSQL 16

Cost-cell downgrade already implemented:

- Memorystore Redis: Basic, 1 GB, Redis 7
- Cloud SQL: `db-g1-small`, ZONAL, 10 GB SSD, private IP
- Keycloak and Forensics databases consolidated into one Cloud SQL instance for
  cost-cell

Last user question asked whether we can choose between managed Redis/PostgreSQL
and VM-deployed Redis/PostgreSQL.

Current answer:

- Managed Redis/PostgreSQL: supported properly.
- VM Redis/PostgreSQL: supported as an external/private data backend profile
  through Terraform/Helm config. The operator owns VM patching, backups, disk,
  monitoring, HA/failover, and credential rotation.

Managed profile:

```yaml
dataPlane:
  redis:
    backend: memorystore
  postgres:
    backend: cloudsql
```

External VM profile:

```yaml
dataPlane:
  redis:
    backend: external
  postgres:
    backend: external
```

Files:

```text
deploy/helm/veyviz-hub/values-data-vm.yaml
deploy/config/tenants/veyviz-prod.external-vm-data.tfvars.json
tools/deploy/data-backend-profile.test.mjs
```

When `postgres.backend=external`, Helm disables Keycloak `cloud-sql-proxy`,
sets Keycloak/Forensics PostgreSQL host/port from runtime placeholders, and
keeps passwords/URLs in Secret Manager rather than Helm values.

Recommendation remains Cloud SQL + Memorystore for normal production because
DB loss breaks identity and forensic history. VM Redis/PostgreSQL is useful
for cost-cell/lab/customer-owned data services when the operator accepts the
operational responsibility.

## Work Completed

### GKE deployment foundation

- Merged latest product branch into GKE migration branch.
- Preserved Kubernetes migration architecture.
- Added/validated Terraform/Helm production path.
- Moved production to `asia-south1`.
- Retired old VM as front door.
- DNS cutover completed.
- Product live behind Terraform-owned global load balancers.

### Cost-cell optimization

- Added reproducible e2-standard-2 cost-cell profile.
- Single zone: `asia-south1-a`.
- App node pool min 1, max 4.
- Media/batch node pools absent.
- HPA enabled for stateless workloads.
- No always-on `media-proof-publisher` in idle cost-cell.
- Cloud SQL and Redis cost reduced as above.
- Verified no extra running Compute Engine machines after rollout.

### Keycloak theme

- Restored branded Veyviz login page in GKE.
- Added themed Keycloak image path:
  - `docker/keycloak/Dockerfile`
  - `cloudbuild.keycloak-theme.yaml`
  - `tools/deploy/keycloak-theme-packaging.test.mjs`
- Bootstrap now sets `loginTheme=veyviz`.

### Keycloak admin access

- Public `idp-admin` remains blocked until the IAP admin backend is applied and verified.
- Added no-Cloud-Armor fallback routing in Terraform.
- Added Tailscale private admin Service template:
  - `deploy/helm/veyviz-hub/templates/keycloak-admin-private-access.yaml`
- Helm release `veyviz-prod` revision `111` renders
  `Service/keycloak-admin-tailscale` in namespace `veyviz-prod`:

```yaml
keycloakAdminPrivateAccess:
  enabled: true
  hostname: keycloak-admin-prod
```

- That Service is a private `ClusterIP` Service with these important
  annotations:

```yaml
tailscale.com/expose: 'true'
tailscale.com/hostname: 'keycloak-admin-prod'
```

- Human meaning: Kubernetes now has a named internal door to Keycloak admin.
  It is not a public LoadBalancer and it does not expose Keycloak to the
  internet.
- Current limitation: the cluster does not yet have the Tailscale Kubernetes
  Operator installed, and no Tailscale OAuth secret was found in Secret
  Manager. Without the operator, the annotations are just labels on a Service;
  no Tailscale proxy pod is created and no MagicDNS record is created.
- Therefore `keycloak-admin-prod.tail4507f4.ts.net` does not resolve yet.

- Port-forward remains fallback:

```powershell
kubectl -n veyviz-prod port-forward svc/keycloak 18080:8080
```

Admin console local URL:

```text
http://127.0.0.1:18080/keycloak/admin/master/console/
```

Tailscale URL shape:

```text
https://keycloak-admin-prod.<tailnet>.ts.net/keycloak/admin/master/console/
```

Current temporary working admin path:

```text
https://mypc.tail4507f4.ts.net/keycloak/admin/master/console/
```

- Human meaning: this path works because the operator workstation is already
  logged into Tailscale and is running both `kubectl port-forward` and
  `tailscale serve`. It is useful for admin access now, but it depends on this
  workstation staying online.
- If this temporary URL returns HTTP `502`, Tailscale is reachable but its
  local backend is not. In practice this means the local port-forward to
  Keycloak is not running or went stale after a Keycloak pod restart. Restart
  it from the operator workstation:

```powershell
kubectl -n veyviz-prod port-forward svc/keycloak 18080:8080 --address 127.0.0.1
```

Then verify:

```powershell
Invoke-WebRequest http://127.0.0.1:18080/keycloak/admin/master/console/ -UseBasicParsing
Invoke-WebRequest https://mypc.tail4507f4.ts.net/keycloak/admin/master/console/ -UseBasicParsing
```

- Current GKE identity is `product.services@veyviz.com`; it has cluster admin
  access after refreshing GKE credentials.
- The Tailscale auth key provided in chat must be treated as exposed. Rotate it
  in the Tailscale admin console. Do not paste auth keys into Git, docs, shell
  history, ticket systems, or long-lived chat transcripts.

Durable GKE-native Tailscale options:

1. Tailscale Kubernetes Operator plus OAuth client credentials:
   - Best long-term option.
   - Install the operator with a Tailscale OAuth client id/secret.
   - The operator watches Services with `tailscale.com/expose=true`.
   - It creates/manages the Tailscale proxy resources and MagicDNS entry.
   - After that, `keycloak-admin-prod.tail4507f4.ts.net` should resolve.
   - Secret required: OAuth client secret, stored in Secret Manager or a
     Kubernetes Secret, never in Git.
2. Helm-owned Tailscale proxy Deployment plus auth key:
   - Useful if OAuth/operator setup is not available yet.
   - Helm would deploy a `tailscale/tailscale` proxy pod dedicated to Keycloak
     admin.
   - The pod reads `TS_AUTHKEY` from Secret Manager/Kubernetes Secret.
   - `TS_HOSTNAME` is set to `keycloak-admin-prod`.
   - The pod proxies traffic to `keycloak:8080`.
   - Operational risk: auth key rotation and pod state persistence must be
     managed carefully, otherwise restarts can create new tailnet devices.

References:

- Tailscale Kubernetes Operator cluster ingress:
  `https://tailscale.com/docs/features/kubernetes-operator/how-to/cluster-ingress`
- Tailscale container parameters:
  `https://tailscale.com/docs/features/containers/docker/docker-params`

### Cloud Armor fallback and rate limiting

- Cloud Armor remains disabled.
- Terraform now supports `edge_idp_admin_access_mode=deny|iap|cloud-armor`.
- The selected admin path is `iap`; `deny` remains the fallback until IAP is applied.
- Added Redis-backed rate limits:
  - web auth/login
  - web BFF `/web-api/*`
  - API Gateway routes
- Rate limit source IP logic uses trusted proxy hop count; does not key on
  spoofable user headers.

### Tenant catalog / premium shared

- Added tenant-specific report config.
- Added per-realm display name support.
- Runtime ConfigMaps derive:
  - `KEYCLOAK_ALLOWED_TENANTS`
  - `VV_TENANT_MENU_CONFIG_JSON`
  - `REPORT_TENANT_CATALOG_JSON`
  - `OPERATIONS_LEDGER_TENANT_CONFIG_JSON`
- Operations Ledger can be disabled consistently across menu/backend gates.
- Validation added so menu, service-pack capabilities, and backend gates do not
  silently disagree.

### Session and tenant leakage hardening

- Added server-side session lifecycle values:
  - idle timeout
  - absolute session max
  - session TTL
  - last-seen write interval
- Added logout/session revocation fixes.
- Added global site selector reset on logout/access disable/user/tenant change.
- Reason: avoid stale site/tenant filter leaking old tenant state into new
  session.

Human example:

```text
User logs into Tenant A and selects Site A.
User signs out.
Different user logs into Tenant B in same browser.
Without reset, top selector could still hold Site A.
With reset, selector reloads allowed Tenant B sites only.
```

### Dashboard camera online logic

- Found `4/11` online count came from stale `streamRuntime.*Running=true`.
- Changed online count to fresh live-state health by default.
- Production disables stale stream-runtime fallback:
  - `DASHBOARD_COUNT_STREAM_RUNTIME_AS_ONLINE=false`
  - `CAMERA_COUNT_STREAM_RUNTIME_AS_ONLINE=false`
  - `CAMERA_ONLINE_THRESHOLD_MS=60000`
  - `CAMERA_HEALTH_TTL_MS=60000`

### UAT / testing work

- Golden UAT seed active:
  - `veyviz-uat-a`
  - `veyviz-uat-b`
- Seed shape:
  - 7 users
  - 2 sites
  - floors/zones/cameras
  - alerts
  - recordings
  - LNPR events
  - watchlist people
  - operations areas/rules
- Added/strengthened role/scope tests R3-R7.
- Added cross-surface camera identity API checks.
- Added responsive/theme/i18n smoke route sweep.
- Added LNPR table sorting and export proof.
- Added Alerts export helper tests.
- Current honest full product UAT execution score in docs: `58/100`.

### Fresh deployment manual

Added:

```text
docs/gke-fresh-deployment-click-by-click-runbook.md
```

It covers:

- GCP Console setup
- API enablement
- quota checks
- shared vs premium shared vs isolated premium
- cost-cell choices
- Lulu/Oberon/Full Screen Cinemas examples
- Secret Manager setup
- image digest flow
- Terraform apply
- Helm install
- DNS
- Keycloak admin via Tailscale/port-forward
- UAT
- rollback
- replication into another GCP project

## Important Files For Next Team

Read first:

```text
context/PROJECT.md
context/CURRENT_TASK.md
context/RUNBOOK.md
context/DECISIONS.md
docs/team-development-handoff-2026-05-21.md
docs/product-operations-manual.md
docs/gke-fresh-deployment-click-by-click-runbook.md
docs/gke-e2-standard-2-cost-cell.md
docs/keycloak-admin-host-runbook.md
docs/full-product-uat-regression-matrix.md
```

Terraform:

```text
deploy/terraform/envs/prod
deploy/terraform/modules/gke-foundation
deploy/terraform/modules/global-edge
deploy/terraform/modules/tenant-cell
deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json
deploy/config/tenants/veyviz-prod.e2-standard-2-cost-cell.tfvars.json
deploy/config/tenants/veyviz-prod.shared.tfvars.json
```

Helm:

```text
deploy/helm/veyviz-hub/values.yaml
deploy/helm/veyviz-hub/values-premium-cell.yaml
deploy/helm/veyviz-hub/values-shared.yaml
deploy/helm/veyviz-hub/values-cost-cell.yaml
deploy/helm/veyviz-hub/values-data-vm.yaml
deploy/helm/veyviz-hub/values-uat-golden.yaml
deploy/helm/veyviz-hub/templates/keycloak-admin-private-access.yaml
deploy/helm/veyviz-hub/templates/runtime-bundle.yaml
deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml
```

Tests/proof:

```text
tools/deploy/keycloak-private-admin-helm.test.mjs
tools/deploy/data-backend-profile.test.mjs
tools/deploy/terraform-global-edge.test.mjs
tools/deploy/validate-helm-runtime-chart.mjs
apps/web/tests/e2e/prod-tenant-isolation-uat.spec.ts
apps/web/tests/e2e/prod-uat-role-scope.spec.ts
apps/web/tests/e2e/prod-matrix.spec.ts
apps/web/tests/e2e/auth-entry.spec.ts
```

## Verification Already Run

Recent repo-side verification passed:

```powershell
node tools/deploy/keycloak-private-admin-helm.test.mjs
node tools/deploy/data-backend-profile.test.mjs
terraform -chdir=deploy/terraform/envs/prod validate
node tools/deploy/validate-helm-runtime-chart.mjs --chart deploy/helm/veyviz-hub --values deploy/helm/veyviz-hub/values-premium-cell.yaml --values deploy/helm/veyviz-hub/values-cost-cell.yaml
node tools/deploy/validate-helm-runtime-chart.mjs --chart deploy/helm/veyviz-hub --values deploy/helm/veyviz-hub/values-premium-cell.yaml --values deploy/helm/veyviz-hub/values-cost-cell.yaml --values deploy/helm/veyviz-hub/values-data-vm.yaml
git diff --check
```

Pre-commit on latest pushed commit also ran formatting, i18n hardcoded-string
check, and eslint.

Live one-node UAT proof previously passed with logs under:

```text
artifacts/product-proof/gke-cost-cell-redis-sql-uat-20260519/
```

## What Still Needs To Be Achieved

### 1. idp-admin IAP

Operator decision on 2026-05-24: stop waiting on Cloud Armor quota and use
Google IAP for `idp-admin.veyviz.com`.

Terraform now supports:

```text
edge_idp_admin_access_mode = deny | iap | cloud-armor
```

Use `iap` for the selected path. It creates a separate IAP-protected Keycloak
backend service for `idp-admin`, so normal `hub.veyviz.com` tenant OIDC stays
public on the non-IAP Keycloak backend.

Need before live apply:

1. Set `edge_idp_admin_access_mode=iap`.
2. Set at least one `edge_idp_admin_iap_members` value, preferably a Google
   Group such as `group:veyviz-prod-operators@example.com`.
3. Apply Terraform.
4. Deploy Helm with `deploy/helm/veyviz-hub/values-idp-admin-iap.yaml`.
5. Verify:
   - `idp-admin.veyviz.com` requires IAP before Keycloak admin login.
   - `hub.veyviz.com/keycloak/admin*` stays blocked.
   - `hub.veyviz.com/keycloak/realms/master*` stays blocked.
   - tenant OIDC endpoints on `hub.veyviz.com/keycloak/realms/<tenant>` remain
     public and return `200`.
   - Redis-backed hub/BFF/API rate limits remain enabled.

### 2. Tailscale operator / access proof

Helm config exists and revision `111` created
`Service/keycloak-admin-tailscale`, but durable cluster-native tailnet DNS is
still not complete. Treat this as optional fallback after the IAP decision.

Need:

1. Rotate the Tailscale auth key that was pasted into chat.
2. Choose the durable access model:
   - preferred: Tailscale Kubernetes Operator with OAuth client credentials;
   - fallback: Helm-owned Tailscale proxy Deployment with auth key from Secret
     Manager/Kubernetes Secret.
3. If using the operator, install it and store OAuth credentials outside Git.
4. If using the proxy Deployment, add Helm values/templates so `TS_AUTHKEY` is
   read from Secret Manager/Kubernetes Secret and `TS_HOSTNAME` is
   `keycloak-admin-prod`.
5. Confirm tailnet hostname appears:

```text
keycloak-admin-prod.<tailnet>.ts.net
```

6. Confirm admin path:

```text
https://keycloak-admin-prod.<tailnet>.ts.net/keycloak/admin/master/console/
```

Temporary access is already working through:

```text
https://mypc.tail4507f4.ts.net/keycloak/admin/master/console/
```

This temporary path depends on the operator workstation, local port-forward,
and local `tailscale serve`; it is not the final production access model.

### 3. Full UAT matrix

Not complete.

Remaining classes:

- Dashboard full site selector UX
- dashboard alert fly-in by site/category
- every sort/filter/pagination/export
- actual report email/template send
- LPR policy mutation
- signed URL expiry
- mobile/tablet/dark/i18n/RTL sweeps
- empty/error/timeout states
- audit retention/tamper evidence
- all dependent product chains
- cross-surface camera identity through UI, not only API

Source matrix:

```text
docs/full-product-uat-regression-matrix.md
```

### 4. Real Forensics AI processor

Current disabled mode is accepted for now. To wire real processor:

1. Set `forensics-processor-enabled=true`.
2. Configure processor URL.
3. Configure callback URL.
4. Configure callback client id.
5. Configure approved processor/source allowlists.
6. Configure secrets in Secret Manager.
7. Run Forensics end-to-end callback/search proof.

### 5. Backup/restore and rollback drills

Not executed yet.

Need drills for:

- Cloud SQL PITR restore
- Mongo restore
- GCS version/object restore
- Secret Manager version rollback
- Helm rollback
- Redis recreation with no durable data loss
- DNS/maintenance fallback

### 6. Data-service backend selection profile

Terraform/Helm now support managed and external/private VM data backends.

Current clean support:

- managed Redis via Memorystore
- managed PostgreSQL via Cloud SQL
- external Redis by private VM endpoint
- external PostgreSQL by private VM endpoint

Future improvement:

- optional VM module/profile if Veyviz should provision Redis/PostgreSQL VMs
  itself instead of only consuming existing private endpoints
- provider-specific backup/monitoring runbook for VM Redis/PostgreSQL

### 7. Per-service internal tokens

Terraform created finer-grained service tokens, but current Helm mostly uses a
shared internal service token.

Needed:

1. Decide token model.
2. Either wire per-service tokens into Helm/runtime.
3. Or remove unused token shells after proving no workload needs them.

### 8. Cost-cell capacity risk

One `e2-standard-2` cost-cell runs hot after UAT:

```text
memory around 85-91%
CPU can reach 60%+ during UAT
```

Valid for low/no-usage proof. Not comfortable for sustained real cameras,
reports, uploads, ClamAV, or live media.

Next actions:

- monitor node/pod memory
- allow autoscaler up to configured max nodes
- consider larger node or managed/offloaded heavy services before real load
- keep `media-proof-publisher` off except bounded UAT proof

## Immediate Next Steps For New Team

1. Pull latest branch:

```powershell
git fetch origin
git checkout codex/phase4-product-sync-merge
git pull
```

2. Read:

```text
docs/team-development-handoff-2026-05-21.md
context/CURRENT_TASK.md
docs/gke-fresh-deployment-click-by-click-runbook.md
docs/product-operations-manual.md
```

3. Get proper GKE/RBAC access. Current workstation identity lacked access for
   Helm and port-forward.

Minimum for port-forward:

```text
GCP IAM: container.clusters.get
Kubernetes RBAC in veyviz-prod:
- get services
- get pods
- create pods/portforward
- get secrets, only if allowed to read Keycloak admin password
```

Helm deploy also needs namespace Secret access because Helm stores release state
in Secrets.

4. Verify current live:

```powershell
kubectl get pods -n veyviz-prod
helm status veyviz-prod -n veyviz-prod
node tools/quality/runtime-slo-security-check.mjs
```

5. Continue UAT matrix:

```powershell
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-tenant-isolation-uat.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-uat-role-scope.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
```

6. Work on managed-vs-VM data backend profile only after writing a clean design
   and validators. Do not hardcode a VM endpoint into the chart as a one-off fix.

## Guardrails

- Do not use old VM IP as final front door.
- Do not deploy mutable image tags to production.
- Do not patch Kubernetes workloads manually as final state.
- Do not store real secrets in Git.
- Do not expose raw RTSP, MQTT, Redis, MongoDB, or PostgreSQL publicly.
- Do not run Forensics migrations as a long-running Deployment.
- Do not reintroduce VM `runtime-config-refresher` into GKE.
- Do not claim full product UAT until matrix evidence exists.
- Redis remains transient/cache/stream infrastructure, not durable product
  authority.
