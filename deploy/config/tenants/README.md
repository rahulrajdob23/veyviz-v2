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

## Building a brand new project: three settings that cost real money if missed

None of these appear in any committed tfvars, because putting them in an existing
one would propose destroying live infrastructure. They belong in the new project's
tfvars, set **before its first apply** — after the cluster exists there is no way
back except destroy and rebuild.

| Setting                | Value                | Why                                                                                                                                                                                                                                                   |
| ---------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cluster_location`     | e.g. `asia-south1-a` | Left unset, the cluster is regional and pays the regional control-plane premium — about $73/month on the 2026-07-31 costing, which assumes today's single-cluster shape. A single-zone node pool is not enough; the control plane is what is charged. |
| `enable_private_nodes` | `false`              | Private nodes have no route out without a paid NAT gateway.                                                                                                                                                                                           |
| `create_cloud_nat`     | `false`              | Set with the line above, never alone — public nodes with NAT still on pays for a gateway nothing routes through.                                                                                                                                      |

Cloud NAT is billed by the gigabyte, so its saving is a range, not a figure. The
2026-07-31 costing records **$251.34/month** actually billed today, of which roughly
**$184** is what these two lines remove once the AI video round trip is also gone — the
two changes overlap, and taking the NAT line out first saves less than $184.

None of these three can be changed on the running cluster. `private_cluster_config`
sits inside `lifecycle.ignore_changes` (`modules/gke-foundation/main.tf`), so flipping
`enable_private_nodes` on an existing cluster is a silent no-op; `cluster_location`
forces a replacement; and clearing `create_cloud_nat` destroys the live router and
gateway. All three are day-one settings or nothing.

`veyviz-prod.e2-standard-2-cost-cell.tfvars.json` is a sizing override for the
older `veyviz-prod` environment, not the greenfield file. Do not put these in it.

## Known: the forensics bucket is declared and unusable

`veyviz-product-forensics` is listed in `bucket_names` but has no entry in
`bucket_iam_bindings`, so Terraform grants no repo-managed workload service account
any bucket-level object role on it. (Project-level IAM granted outside this repo could
still reach it; nothing here does.) That is harmless
today because nothing reads or writes it — the forensics service holds no object
storage client and no bucket environment variable. It is empty and costs nothing.
Do not "fix" it by granting a service account access to a bucket the product does
not use. Remove it from `bucket_names` only as a deliberate change, and expect a
Terraform destroy of the live bucket.
