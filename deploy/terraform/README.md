# Veyviz Terraform

Terraform owns cloud infrastructure. Helm owns Kubernetes application runtime.

Day-one repo entry point:

```powershell
terraform -chdir=deploy/terraform/envs/prod init
terraform -chdir=deploy/terraform/envs/prod plan -var-file=../../../config/tenants/veyviz-prod.premium-cell.tfvars.json
```

Use `veyviz-prod.shared.tfvars.json` instead when the tenant should run on
shared infrastructure.

The prod root now has two layers:

- `modules/gke-foundation`: asia-south1 VPC, subnet secondary ranges, Cloud NAT,
  private service access, Artifact Registry, and regional private GKE Standard
  cluster/node pools when `create_gke_foundation=true`.
- `modules/tenant-cell`: tenant resources that change when a tenant switches
  from `shared` to `premium-cell`: dedicated Redis, Cloud SQL, buckets, secret
  shells, workload service accounts, Workload Identity bindings, selected
  Secret Manager access, and Cloud SQL client IAM.
- `modules/global-edge`: reusable global external HTTPS load balancers for
  hub/idp-admin and strict-mTLS machine ingest. It uses existing global static
  IPs, Certificate Manager managed certificates, Certificate Manager
  certificate maps, Certificate Manager TrustConfig plus Network Security
  ServerTLSPolicy for ingest `REJECT_INVALID`, standalone GKE NEGs by zone,
  optional Google IAP for the idp-admin backend, Cloud Armor rate limits, and
  the firewall rule for Google load balancer health/proxy ranges.

`idp-admin.veyviz.com` is controlled by `edge_idp_admin_access_mode`:

- `deny`: route idp-admin to the deny/API backend.
- `iap`: route idp-admin to a separate IAP-protected Keycloak backend. This is
  the selected production path when Cloud Armor quota is unavailable.
- `cloud-armor`: legacy path that requires `edge_cloud_armor_enabled=true` and
  non-empty `edge_idp_admin_allowed_cidrs`.

IAP mode requires at least one `edge_idp_admin_iap_members` entry, for example
`group:veyviz-prod-operators@example.com`. Terraform intentionally creates a
separate `browser-keycloak-admin-iap` backend service so public tenant OIDC on
`hub.veyviz.com/keycloak/realms/<tenant>` is not forced through IAP.
When `edge_idp_admin_iap_oauth2_client_id` and
`edge_idp_admin_iap_oauth2_client_secret` are left empty, Terraform uses
Google's documented single-space unset sentinel so the backend selects the
Google-managed OAuth client instead of literal empty credentials. Google-managed
OAuth only works for projects inside a Google Cloud organization; projects
outside an organization must provide a custom IAP OAuth client ID and secret.
For manual or CI/CD deploys in those projects, keep the client secret out of
Git and inject both values for every Terraform `plan` and `apply`:

```powershell
$env:TF_VAR_edge_idp_admin_iap_oauth2_client_id = "<client-id>.apps.googleusercontent.com"
$env:TF_VAR_edge_idp_admin_iap_oauth2_client_secret = "<client-secret>"
terraform plan ...
terraform apply ...
```

If these variables are omitted later, Terraform will try to restore the
Google-managed OAuth path, which can break IAP in projects outside a Google
Cloud organization. Store the secret in the CI secret store or Secret Manager,
and treat the remote Terraform state as sensitive because backend service OAuth
configuration is recorded there as a sensitive value.

Hub and API abuse protection also depends on Helm runtime values for
Redis-backed app/API rate limits:

```yaml
runtime:
  apiRateLimitEnabled: 'true'
  webAuthRateLimitEnabled: 'true'
  webBffRateLimitEnabled: 'true'
  rateLimitTrustedProxyHops: '1'
```

Those limits are cluster-side protection for login and API abuse. Use Redis for
short-lived counters; do not use Keycloak PostgreSQL/Cloud SQL for request
rate-limit counters. Keep the trusted proxy hop count aligned with the edge
chain; the Google load balancer-only path is `1`.

For ingest, Terraform strips caller-supplied `x-client-cert-*` headers at the
URL map and injects verified values only from the Google load balancer backend
service path. Backends must continue to trust these headers only on requests
that arrive through the managed ingest load balancer, never from direct pod or
internal service paths. Leave `edge_dns_managed_zone = null` while authoritative
DNS remains outside GCP.
