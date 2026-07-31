# Terraform And Helm Product Deployment

This is the sole production deployment path for Veyviz Hub. Production runs in
the `veyviz-product` GKE cluster and is changed only through Cloud Build,
Terraform, and Helm. Docker Compose and the historical GCP VM deployment are
local or legacy validation surfaces; do not use them to deploy or mutate
production.

Production coordinates:

- Google Cloud project: `veyviz-product`
- GKE cluster: `veyviz-product-gke-asia-south1`
- Region: `asia-south1`
- Kubernetes namespace and Helm release: `veyviz-product`
- Application: `https://hub.veyviz.com`
- Ingest: `https://hubingest.veyviz.com`

## Human Model

The approved production Terraform variables and Helm values decide the tenant
shape:

```text
deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json
deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
```

`shared` means the tenant uses shared runtime services. `premium-cell` means the
tenant gets an independent cell inside the same production foundation.
`dedicated-cluster` is reserved for a separate cluster/project deployment.

## Config Files

Active production config:

```text
deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json
```

Active production Helm values:

```text
deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
```

Validate deploy tooling:

```powershell
pnpm run deploy:config:test
pnpm run deploy:helm:render
pnpm run deploy:helm:validate
pnpm run deploy:readiness:schema
```

## Terraform Owns Cloud Infrastructure

Terraform entry point:

```text
deploy/terraform/envs/prod
```

Initialize the approved remote backend, then plan with the approved production
variables:

```powershell
terraform -chdir=deploy/terraform/envs/prod init "-backend-config=backend-veyviz-product.hcl" -input=false
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/veyviz-product.premium-shared-cost.tfvars.json -out=tfplan
```

Review the complete plan before apply. Terraform is the only production cloud
infrastructure mutation path; do not substitute `gcloud` resource creation or
VM provisioning scripts.

Terraform owns resources whose shape changes by tenant isolation:

- asia-south1 GKE foundation when `create_gke_foundation: true`
- VPC/subnet secondary ranges, Cloud NAT, and private service access
- Artifact Registry repository used by release images
- tenant-dedicated Redis when `redisMode: tenant-dedicated`
- tenant-dedicated Cloud SQL when `postgresMode: tenant-dedicated`
- tenant-dedicated buckets when `objectStorageMode: tenant-dedicated-bucket`
- Secret Manager secret shells
- workload Google service accounts for WIF
- Workload Identity, selected Secret Manager access, and Cloud SQL client IAM
- tenant-dedicated Keycloak and Forensics Cloud SQL databases/users when
  `postgresMode: tenant-dedicated`
- generated Keycloak/Forensics database passwords written into the scoped
  Secret Manager names consumed by Helm
- a regional Premium static TURN address for the GKE L4 TURN edge

Secret Manager shell names are scoped by the Helm `cell-or-tier` value. The
premium-cell path uses names like:

```text
veyviz-product-premium-cell-web-nextauth-secret
veyviz-product-premium-cell-api-metrics-internal-token
veyviz-product-premium-cell-forensics-service-jwt-secret
```

Do not mix the older `veyviz-prod-*` names into the `veyviz-product` Terraform
variables or Helm values.

## Cloud Build Owns Images

Production images are built only through checked-in Cloud Build configs. Use
the narrow affected-service config where available; `cloudbuild.tpc-final.yaml`
is the integration build for the TPC owner set and `cloudbuild.images.yaml` is
the full product image build.

```text
cloudbuild.tpc-final.yaml
cloudbuild.images.yaml
```

Validate it:

```powershell
pnpm run deploy:cloudbuild:validate
```

Run it only after the Terraform Artifact Registry repository exists:

```powershell
gcloud builds submit --project=veyviz-product --region=asia-south1 --config=cloudbuild.images.yaml --substitutions="_REGISTRY=asia-south1-docker.pkg.dev/veyviz-product/veyviz,_TAG=<git-sha>"
```

The build config uses top-level `images` and `requestedVerifyOption: VERIFIED`
so Cloud Build can generate and verify provenance for Artifact Registry images.

After Cloud Build and external image mirroring produce digest evidence, generate
the production Helm image values:

```powershell
pnpm run deploy:images:values -- --build artifacts/image-release/<build-id>/cloudbuild-build.json --external artifacts/image-release/<build-id>/external-images.yaml --registry asia-south1-docker.pkg.dev/veyviz-product/veyviz --out artifacts/image-release/<build-id>/helm-images.values.yaml
```

The generated file must contain only Artifact Registry repositories and
`sha256:` digests. External images such as Keycloak, MediaMTX, TURN, VerneMQ,
and ClamAV must be mirrored and approved before they are allowed in this file.

## Helm Owns Product Runtime

Helm chart:

```text
deploy/helm/veyviz-hub
```

Production lint and render:

```powershell
helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml -f <digest-values-file>
helm template veyviz-product deploy/helm/veyviz-hub --namespace veyviz-product -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml -f <digest-values-file>
```

Helm owns Kubernetes runtime rendering:

- namespace selection
- tenant contract config
- capability visibility
- service-pack mode
- runtime safety flags
- rendered product workloads from `deploy/k8s/overlays/env/prod`

The runtime workload bundle is generated, not hand-edited:

```powershell
pnpm run deploy:helm:render
```

The chart must pass the render validator before install:

```powershell
pnpm run deploy:helm:validate
```

The runtime gate is stricter and rejects unresolved production placeholders:

```powershell
pnpm run deploy:helm:validate:runtime
```

At this point the strict runtime gate intentionally waits for real deployment
values that cannot be invented in Git:

```text
runtimePlaceholders.turn-external-ip-overlay-only
```

These values belong in an operator/runtime values file, not in base chart
defaults. A fake TURN IP makes the product look deployed while breaking live
video.

Forensics is intentionally deployable before the AI processor is wired by
setting:

```text
runtimePlaceholders.forensics-processor-enabled=false
```

In that mode the Forensics module remains visible and the service can start,
but new processor-backed searches return "processor integration is not
configured yet" and the dispatch worker does not claim outbox jobs. When the
real AI processor is ready, set `forensics-processor-enabled=true` and replace
the sentinel processor URL, callback URL, client id, and allowlists with real
values.

The VM path did not auto-discover these values either:

- `TURN_EXTERNAL_IP` was supplied from the VM public IP in `.env.vm`. In GKE,
  Terraform reserves the TURN IP and the runtime Helm values file must use
  `terraform output tenant_cell.turn_static_ip_address`.
- `FORENSICS_PROCESSOR_BASE_URL` was supplied from `.env.vm`, or Compose could
  run `forensics-mock-processor` for local/UAT wiring. The mock processor is not
  the production AI processor.
- forensics source and processor allowlists are SSRF controls. They must match
  the real processor endpoint and the real HTTPS hosts used for recording/face
  source URLs.

The prod Kubernetes overlay exposes TURN with two GKE L4 regional external
LoadBalancer Services, `turn-udp` and `turn-tcp`, sharing the same reserved IP
resource. The base `turn` Service stays ClusterIP for internal references.

The production image gate rejects mutable/scaffold image tags:

```powershell
pnpm run deploy:helm:validate:prod
```

`deploy:readiness:schema` proves the Terraform, Helm, Cloud Build, and
Kustomize schemas are coherent. `deploy:readiness:static` is the no-excuses
preinstall gate and must fail until all runtime placeholders are replaced and
Cloud Build publishes signed, scanned, immutable Artifact Registry image
digests that are provided in Helm values.

After Terraform is converged and the digest-pinned render passes review, Helm
is the only production Kubernetes mutation path:

```powershell
helm upgrade --install veyviz-product deploy/helm/veyviz-hub --namespace veyviz-product --create-namespace -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml -f <digest-values-file> --wait --timeout 30m --atomic
```

Do not use VM file transfer, Compose restarts, local Docker pushes, `kubectl
apply`, or ad hoc `kubectl edit` for production rollout. Use Helm rollback with
an identified good revision when rollback is required.

## Switch Example

Shared tenant:

```yaml
tenant:
  isolationTier: shared
resourceIsolation:
  redisMode: shared
  postgresMode: shared
  servicePackMode: shared-reference
```

Independent premium cell:

```yaml
tenant:
  isolationTier: premium-cell
resourceIsolation:
  redisMode: tenant-dedicated
  postgresMode: tenant-dedicated
  servicePackMode: tenant-dedicated
```

The validator rejects unsafe mixed states, for example a `shared` tenant asking
for tenant-dedicated Redis, or a `premium-cell` tenant still referencing shared
service packs.
