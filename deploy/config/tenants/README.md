# Tenant Deployment Configs

`ProductDeploymentConfig` is the human-facing switchboard for tenant isolation.

Use the premium-cell config for an independent enterprise tenant cell:

```powershell
node tools/deploy/validate-product-deployment-config.mjs deploy/config/tenants/veyviz-prod.yaml
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json
pnpm run deploy:helm:render
pnpm run deploy:helm:validate
helm upgrade --install veyviz-prod deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-premium-cell.yaml
```

Use the shared config when the tenant should run on shared runtime services:

```powershell
node tools/deploy/validate-product-deployment-config.mjs deploy/config/tenants/veyviz-prod.shared.yaml
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/veyviz-prod.shared.tfvars.json
pnpm run deploy:helm:render
pnpm run deploy:helm:validate
helm upgrade --install veyviz-prod-shared deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/values.yaml -f deploy/helm/veyviz-hub/values-shared.yaml
```

Changing `spec.tenant.isolationTier` must be matched by the
`spec.resourceIsolation` block. The validator rejects mixed states such as
`shared` tenants requesting tenant-dedicated Redis or `premium-cell` tenants
using shared service packs.

`pnpm run deploy:helm:validate` proves that the Helm chart renders actual
runtime workloads, not only tenant metadata. Production install still requires
`pnpm run deploy:helm:validate:prod` to pass with immutable `@sha256` images.
