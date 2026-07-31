# GCP Environment Rollout And Tenant Onboarding

This guide is the operator path for deploying Veyviz into a new GCP environment with Terraform and Helm. It is intentionally source-of-truth first: direct `kubectl`, `gcloud`, or console edits are diagnostic or convergence steps only. A production-candidate environment is accepted only when Terraform and Helm source are applied and proven.

## Guardrails

- Do not print, paste, commit, or attach secret values, tokens, cookies, private keys, client certificates, storage states, or raw tenant payloads.
- Use Terraform for durable GCP resources: projects, APIs, IAM, service accounts, Secret Manager shells, WIF, buckets, static IPs, load balancers, Cloud SQL or managed data resources, and DNS/LB edge resources.
- Use Helm for durable Kubernetes runtime: namespaces, service accounts, deployments, services, ingress paths, ExternalSecrets or SecretSync, SecretProviderClasses, Keycloak bootstrap jobs, runtime env, and service routing.
- If existing live resources predate Helm, adopt or reconcile them safely. Do not delete working services just to satisfy Helm ownership.
- If an environment already has live GCP resources, import/adopt them into Terraform state before broad apply.

## Required Inputs

| Input                    | Example                                 | Owned by                         |
| ------------------------ | --------------------------------------- | -------------------------------- |
| GCP project ID           | `veyviz-qa`                             | Operator                         |
| Region                   | `asia-south1`                           | Terraform tfvars                 |
| Zone                     | `asia-south1-a`                         | Terraform tfvars                 |
| Cluster name             | `veyviz-qa-gke`                         | Terraform tfvars                 |
| Namespace                | `veyviz-qa`                             | Helm values                      |
| Public app host          | `hub.veyviz.com`                        | Helm values / DNS                |
| Public ingest host       | `hubingest.veyviz.com`                     | Terraform + Helm                 |
| Keycloak realms          | `qa-tenant-a`, `qa-tenant-b`            | Helm values                      |
| Tenant display names     | `Tenant A`, `Tenant B`                  | Helm values                      |
| Enabled modules          | `dashboard`, `alerts`, `lpr`, `reports` | Helm values                      |
| Terraform backend bucket | `veyviz-tfstate-veyviz-qa`              | Terraform backend                |
| Terraform backend prefix | `preonboarding/premium-cell`            | Terraform backend                |
| Image digests            | per service                             | Helm values or image values file |

## Deployment Profile Matrix

| Profile                        | Use when                                                                                                                  | Terraform config                                                                                                                                                    | Helm values                                                                                               | Tenant model                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Shared multi-tenant runtime    | Multiple tenants share one runtime cell with tenant isolation in app/data layers                                          | Copy or adapt `deploy/config/tenants/veyviz-prod.shared.tfvars.json`                                                                                                | `deploy/helm/veyviz-hub/values.yaml` then `deploy/helm/veyviz-hub/values-shared.yaml`                     | Multiple realms in one shared namespace                      |
| Premium shared cell            | One premium cell hosts one or more premium tenants with stronger isolation boundaries and dedicated runtime configuration | `deploy/config/tenants/veyviz-prod.premium-cell.tfvars.json`; use QA overlay pattern from `deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json` when available | `values.yaml`, `values-premium-cell.yaml`, and environment overlay such as `values-qa-preonboarding.yaml` | One premium namespace/cell with explicit tenant catalog      |
| Premium independent / isolated | Tenant needs isolated project, cluster, edge, and data resources                                                          | Copy premium-cell tfvars to a new project-specific tfvars file and change project, backend, namespace, domains, buckets, IPs, IAM, and secrets                      | Copy premium-cell values to an environment-specific values file                                           | One project/cluster/cell per isolated tenant or tenant group |

## Terraform Backend

Create one backend per target environment. Do not run Terraform apply against empty local state for an environment that already has live resources.

Example backend file:

```hcl
# deploy/terraform/envs/prod/backend-veyviz-qa.hcl
bucket = "veyviz-tfstate-veyviz-qa"
prefix = "preonboarding/premium-cell"
```

Bootstrap commands:

```powershell
gcloud storage buckets describe gs://veyviz-tfstate-veyviz-qa --project=veyviz-qa
gcloud storage buckets create gs://veyviz-tfstate-veyviz-qa --project=veyviz-qa --location=asia-south1 --uniform-bucket-level-access
gcloud storage buckets update gs://veyviz-tfstate-veyviz-qa --versioning
```

Initialize and plan:

```powershell
terraform -chdir=deploy/terraform/envs/prod init -backend-config=backend-veyviz-qa.hcl
terraform -chdir=deploy/terraform/envs/prod plan -detailed-exitcode -var-file=../../../config/tenants/veyviz-qa.premium-cell.tfvars.json
```

If resources already exist, import them before broad apply. A safe plan has:

- 0 unrelated destroys.
- 0 destructive replacements.
- Creates only for intentional production-candidate resources.
- Updates only for safe IAM, labels, metadata, env, or routing changes.

## Helm Values Selection

Use values in this order:

```powershell
helm template veyviz-qa deploy/helm/veyviz-hub `
  -n veyviz-qa `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml
```

For shared deployments, use:

```powershell
helm template veyviz-shared deploy/helm/veyviz-hub `
  -n veyviz-prod-shared `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-shared.yaml
```

When the server dry-run is clean:

```powershell
helm upgrade --install veyviz-qa deploy/helm/veyviz-hub `
  -n veyviz-qa `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/values-premium-cell.yaml `
  -f deploy/helm/veyviz-hub/values-qa-preonboarding.yaml
helm status veyviz-qa -n veyviz-qa
```

## Tenants, Modules, And Services

Configure tenant-visible names, realms, modules, and service ownership in Helm values:

```yaml
tenantCatalog:
  tenants:
    - id: qa-tenant-a
      realm: qa-tenant-a
      displayName: Tenant A
      modules:
        dashboard: true
        alerts: true
        lpr: true
        reports: true
      services:
        lpr: lpr-service
        legal: legal-service
        operationsLedger: operations-ledger-service
    - id: qa-tenant-b
      realm: qa-tenant-b
      displayName: Tenant B
```

The exact schema is defined by the chart. Keep module and service flags in source so onboarding a new tenant is reproducible.

## Keycloak And Product User Bootstrap

Keycloak bootstrap is Helm-owned. Configure product users through:

- `keycloakBootstrap.adminUsername`
- `keycloakBootstrap.viewerUsername`
- `keycloakBootstrap.lnprDeniedUsername`
- `keycloakBootstrap.extraRealms[]`

Example:

```yaml
keycloakBootstrap:
  adminUsername: tenant-a-admin@veyviz.com
  viewerUsername: tenant-a-read-only-user@veyviz.com
  lnprDeniedUsername: tenant-a-lnpr-denied@veyviz.com
  extraRealms:
    - realm: qa-tenant-b
      adminUsername: tenant-b-admin@veyviz.com
      viewerUsername: tenant-b-read-only-user@veyviz.com
      lnprDeniedUsername: tenant-b-lnpr-denied@veyviz.com
```

Retrieve credentials by secret name and key only. Do not print values in tickets, docs, logs, or terminal output shared with others. Approved patterns:

- Operator copies from an existing Kubernetes runtime secret key to Secret Manager without printing the value.
- Terraform creates or imports the Secret Manager secret/version.
- Existing CI/deploy pipeline populates the Secret Manager version.

Key runtime secret references:

- Keycloak master admin: `keycloak-runtime-secrets` keys `KEYCLOAK_ADMIN` and `KEYCLOAK_ADMIN_PASSWORD`.
- Product bootstrap password: environment-specific Secret Manager name such as `veyviz-qa-premium-cell-keycloak-bootstrap-admin-password`.

Login checks:

```text
Product UI: https://hub.veyviz.com/en/login
Keycloak base: https://hub.veyviz.com/keycloak
Keycloak admin console: https://hub.veyviz.com/keycloak/admin/
```

Use the configured tenant product admin or viewer username. Retrieve the password through the approved secret path without printing it.

## Public Edge Split

Use separate public edges:

- `hub.veyviz.com`: browser, app, API, and Keycloak.
- `hubingest.veyviz.com`: service-client mTLS ingest only.

The ingest edge may rewrite `/ingest-api/...` to `/api/...` only when the edge enforces mTLS, strips spoofable client-certificate headers, and injects verified identity headers before traffic reaches the API gateway or ingest service.

## Runtime Verification

After Terraform and Helm converge:

```powershell
kubectl -n veyviz-qa rollout status deployment/web --timeout=300s
kubectl -n veyviz-qa rollout status deployment/api-gateway --timeout=300s
kubectl -n veyviz-qa rollout status deployment/keycloak --timeout=300s
kubectl -n veyviz-qa rollout status deployment/alerts-service --timeout=300s
kubectl -n veyviz-qa rollout status deployment/lpr-service --timeout=300s
kubectl -n veyviz-qa rollout status deployment/operations-ledger-service --timeout=300s
kubectl -n veyviz-qa rollout status deployment/legal-service --timeout=300s
curl -I https://hub.veyviz.com/en/login
curl -I https://hub.veyviz.com/keycloak
curl -k -I https://hubingest.veyviz.com/ingest-api/api/topology/ai-rule-measurements
```

Then run product acceptance:

```powershell
pnpm run loadtest:post12z:validate
pnpm run loadtest:post12z:contract
```

Run long load and soak only after product login, realtime, mTLS ingest, Terraform no-change plan, and Helm deployed status are confirmed.

## Rollback

Helm rollback:

```powershell
helm history veyviz-qa -n veyviz-qa
helm rollback veyviz-qa <previous-revision> -n veyviz-qa
kubectl -n veyviz-qa rollout status deployment/web --timeout=300s
kubectl -n veyviz-qa rollout status deployment/api-gateway --timeout=300s
```

Terraform rollback:

- Keep the backend bucket versioning enabled.
- Before apply, save the reviewed plan summary and state object generation.
- Prefer forward fix or explicit import/adoption correction.
- Do not restore old state unless the operator has reviewed the blast radius.

DNS/LB rollback:

- Record previous DNS A records and forwarding rule IPs before cutover.
- Roll back DNS to the previous IP only if the previous LB/backend is still healthy.
- Keep app and ingest edge rollback independent.

## New Environment Checklist

- [ ] Backend bucket exists and versioning is enabled.
- [ ] Terraform init uses the environment backend file.
- [ ] Existing live resources are imported before broad apply.
- [ ] Terraform plan is reviewed and non-destructive.
- [ ] Helm values include the selected profile and environment overlay.
- [ ] Tenant catalog contains all tenant realms, display names, modules, and service ownership.
- [ ] Keycloak bootstrap users are configured for every realm.
- [ ] Secrets are referenced by name only and populated through Secret Manager/SecretSync/CSI.
- [ ] `hub.veyviz.com` and `hubingest.veyviz.com` route to separate intended edges.
- [ ] Product login and Keycloak admin console are reachable.
- [ ] Post-12Z acceptance and load profiles are ready to run.
