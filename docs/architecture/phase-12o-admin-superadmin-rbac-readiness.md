# Phase 12O Admin, Super-Admin, RBAC, And Admin Audit Readiness

Status: `production-gate-proof`

This phase separates two admin paths that must both be proven before final production readiness:

- Keycloak master/admin console access through `https://app.veyviz.com/keycloak/admin/`.
- Product super-admin access through the Veyviz UI at `https://app.veyviz.com/en/login`, backed by Keycloak and Veyviz RBAC.

## Evidence Collected

- Product login reachability: `200`.
- Keycloak admin surface reachability: `302`.
- Tenant A OIDC metadata reachability: `200`.
- Keycloak admin and product super-admin are tracked as separate proof requirements.
- Keycloak master admin login proof passed inside the running Keycloak pod with `kcadm.sh`.
- Metadata-only admin proof saw `realmCount=3`, tenant A realm visible, tenant B realm visible, and tenant A `hub-web` client visible.
- Product admin metadata proof returned tenant A user visible: `true`.
- Product admin metadata proof returned tenant B user visible: `true`.
- Product admin metadata proof returned tenant A admin realm-role mapped: `true`.
- Product admin metadata proof returned tenant B admin realm-role mapped: `true`.
- Veyviz IAM runtime repair upserted the `platform` permission catalog with `132` permissions.
- Veyviz IAM runtime repair upserted `prod.admin` bindings for tenant A and tenant B.
- Product super-admin UI login proof passed through the Veyviz UI.
- Product super-admin login reached `https://app.veyviz.com/en`, left Keycloak, and `/api/auth/session` returned user and role data.
- Product super-admin UI login root cause: `password-reset-stdin-cr-stripped`.
- Policy-audit admin trail proof passed through topology to policy-audit owner-service.
- Admin audit proof action: `admin.proof.phase12o`.
- Admin audit proof readback found the tenant A product-admin actor, `allow` decision, write source, entry hash, and created timestamp.
- Helm release `veyviz-qa` is deployed at revision `67`.
- The Helm-rendered Keycloak `SecretSync` creates `keycloak-runtime-secrets` from 12 enabled Secret Manager refs.
- Product admin and RBAC bootstrap are represented in Helm source.
- Phase 12N now proves final Terraform/Helm drift reconciliation, no-op plan/apply convergence, and healthy GKE SecretSync runtime evidence.
- Manual drift remaining: `false`.
- Durable backport required: `false`.
- No secret value, token, cookie, storage state, or private key was printed or committed.

## Stream A Closure Evidence

- Stream A closure branch: `codex/close-a-12o-admin-durable-recovery`.
- Secret-delivery evidence scope: `source-and-metadata-only-no-secret-values`.
- 12O carries durable evidence forward from:
  - `artifacts/architecture/phase-12i-ai-service-client-mtls-validation.json`
  - `artifacts/architecture/phase-12i-r-qa-keycloak-bootstrap-admin-secret-shell.json`
  - `artifacts/architecture/phase-12n-terraform-helm-drift-reconciliation.json`
- Terraform/Helm secret-delivery source files inspected:
  - `deploy/config/tenants/veyviz-qa.premium-cell.tfvars.json`
  - `deploy/helm/veyviz-hub/values-qa-preonboarding.yaml`
  - `deploy/helm/veyviz-hub/templates/external-secret-store.yaml`
  - `deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml`
  - `deploy/terraform/envs/prod/main.tf`
  - `deploy/terraform/modules/tenant-cell/main.tf`
  - `deploy/terraform/modules/global-edge/main.tf`

## Durable Closure

Product super-admin UI login proof and admin audit proof are no longer blocked. The earlier live runtime repair created the expected QA product admin identities, mapped the Keycloak `admin` realm role, upserted the IAM permission catalog, bound `prod.admin` in Veyviz RBAC for both tenant realms, proved a tenant A product-admin browser login through Veyviz UI with user and role session data, then recorded and read back a safe synthetic admin proof action through the topology-to-policy-audit owner-service path. The earlier login timeout was caused by the temporary reset script passing a PowerShell CR into the Keycloak password value; stripping `\r` from stdin before reset fixed the browser proof.

Durable admin bootstrap/recovery is now closed for the 12O gate. The canonical 12N convergence artifact proves the QA Terraform backend/import/plan/apply reconciliation is complete with no remaining drift, Helm release `veyviz-qa` is deployed at revision `67`, and GKE SecretSync runtime reconciliation is healthy. The 12O checker additionally inspects Helm source to ensure the Keycloak runtime SecretSync path, product admin users, Keycloak bootstrap Job, and Veyviz `prod.admin` RBAC bootstrap remain represented in durable chart source.

The phase keeps `productionReady=false` and `productArchitectureReworkFullyComplete=false`.

## Remaining Work

- Keep `productionReady=false` until final 12Z.
- Keep Keycloak admin credentials separate from product super-admin credentials.
