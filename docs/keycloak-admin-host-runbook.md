# Keycloak Admin Host Runbook

Production in `vevyiz-tenants` uses the GKE private-admin path in this runbook.
The VM/Caddy material is retained as legacy/local validation guidance and is
not a production deployment path.

This runbook implements the production split between:

- `app.veyviz.com` for the public product and public OIDC paths
- `idp-admin.veyviz.com` for the Keycloak admin console

The historical VM model is:

- public browser login stays on `https://app.veyviz.com/keycloak/...`
- public `https://app.veyviz.com/keycloak/admin/...` is blocked
- Keycloak admin uses a separate public hostname with standard public TLS
- Caddy enforces a dedicated basic-auth gate before forwarding to the Keycloak admin console
- optional IP allowlisting stays disabled for now with `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false`

The GKE production model is stricter:

- public browser login stays on `https://app.veyviz.com/keycloak/...`
- public `https://app.veyviz.com/keycloak/admin/...` and `/keycloak/realms/master...` route to the deny/API backend
- public `https://idp-admin.veyviz.com/...` routes to the deny/API backend while Cloud Armor is disabled
- `edge_cloud_armor_enabled=true` is allowed only with a non-empty `edge_idp_admin_allowed_cidrs`
- private admin access is Helm-owned:
  - primary path: Tailscale-exposed `ClusterIP` Service
  - fallback path: `kubectl port-forward` to the existing Keycloak Service
  - neither path renders a public `Ingress`, `NodePort`, or `LoadBalancer`

## How It Works

Example end-to-end:

1. DNS points `idp-admin.veyviz.com` to the same public IP as `app.veyviz.com`.
2. The Veyviz stack sets:
   - `KEYCLOAK_ADMIN_PUBLIC_HOST=idp-admin.veyviz.com`
   - `KEYCLOAK_ADMIN_BASIC_AUTH_USER=<gate username>`
   - `KEYCLOAK_ADMIN_BASIC_AUTH_HASH=<bcrypt hash>`
   - `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false`
3. Caddy serves the admin host with normal public TLS.
4. If you open `http://idp-admin.veyviz.com/`, Caddy redirects you to HTTPS first.
5. If you open `https://idp-admin.veyviz.com/`, Caddy redirects you to the admin console path:
   - `https://idp-admin.veyviz.com/keycloak/admin/master/console/`
6. Caddy asks for the outer gate credentials on that console entry path.
7. After that gate succeeds, Keycloak asks for the real Keycloak admin login.
8. Once Keycloak starts loading its admin UI, its internal admin API calls are no longer blocked by the outer Caddy gate.

This means admin access has two separate credential layers:

- outer Caddy gate credentials
- inner Keycloak admin credentials

Important behavior:

- the outer Caddy gate protects the admin console entry path
- it does **not** block Keycloak's own internal admin API calls such as `whoami` or `serverinfo`
- browsers may cache successful Basic Auth credentials for `idp-admin.veyviz.com`, so later attempts may appear to "skip" the Caddy prompt even though the gate is still active

## Required env values

Set these in the production VM env file:

```env
KEYCLOAK_PUBLIC_HOST=app.veyviz.com
KEYCLOAK_ADMIN_PUBLIC_HOST=idp-admin.veyviz.com
KEYCLOAK_ADMIN_BASIC_AUTH_USER=idpadmin
KEYCLOAK_ADMIN_BASIC_AUTH_HASH=<bcrypt hash>
KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false
NEXT_PUBLIC_KEYCLOAK_BASE_URL=https://app.veyviz.com/keycloak
KEYCLOAK_PUBLIC_BASE_URL=https://app.veyviz.com/keycloak
KEYCLOAK_ISSUER=https://app.veyviz.com/keycloak/realms/demo
KEYCLOAK_JWKS_URL=https://app.veyviz.com/keycloak/realms/demo/protocol/openid-connect/certs
```

If you later want network-level restriction as an additional layer:

```env
KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=true
KEYCLOAK_ADMIN_ALLOWED_IPS=<space-separated office-or-vpn-cidrs>
```

## Password model

There are two different passwords on purpose.

`KC_ADMIN_GATE_PASS`

- This is the human plaintext password for the outer Caddy gate.
- Store it in your password manager or secure admin vault.
- It does not need to exist as a runtime env var.

`KEYCLOAK_ADMIN_BASIC_AUTH_HASH`

- This is the bcrypt hash of `KC_ADMIN_GATE_PASS`.
- This is what Caddy actually reads at runtime.
- Only the hash belongs in `.env.vm` or Secret Manager.

`KEYCLOAK_ADMIN_PASSWORD`

- This is the actual Keycloak admin account password.
- It is used after you pass the outer gate and reach the Keycloak login form.

Do not reuse the same password for both layers.

## Apply the change

Refresh managed secrets first:

```powershell
pwsh -File vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
```

This provisions both the plaintext outer-gate secret and the bcrypt hash secret
when they are missing:

- `veyviz-prod-idp-admin-basic-auth-password`
- `veyviz-prod-idp-admin-basic-auth-hash`

Retrieve the outer gate password and store it as `KC_ADMIN_GATE_PASS` in your
password manager:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-idp-admin-basic-auth-password \
  --project=veyviz-phase-3
```

If you need to inspect the actual Keycloak admin password too:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-keycloak-admin-password \
  --project=veyviz-phase-3
```

After updating `.env.vm` and Secret Manager:

```bash
cd ~/veyviz-hub
./vm-setup/start-stack.sh
```

Important:

- use `./vm-setup/start-stack.sh` for production restarts instead of raw `docker compose up`
- that wrapper sets `COMPOSE_ENV_FILE=.env.vm.runtime`, which makes every container load the rendered runtime env instead of falling back to the base env file
- this matters for secret-managed values such as Redis, TURN, MediaMTX, and the admin gate hash
- it now also fails the rollout if critical services do not come up `running` / `healthy`

## Operator flow

1. Open `https://idp-admin.veyviz.com/` or `https://idp-admin.veyviz.com/keycloak/admin/master/console/`.
2. At the browser basic-auth prompt, enter:
   - username: `KEYCLOAK_ADMIN_BASIC_AUTH_USER`
   - password: `KC_ADMIN_GATE_PASS`
3. After that succeeds, Keycloak shows the admin login page.
4. Sign in there with:
   - username: `KEYCLOAK_ADMIN`
   - password: `KEYCLOAK_ADMIN_PASSWORD`

Which one do you use where:

- first prompt in browser popup: `KC_ADMIN_GATE_PASS`
- second prompt inside Keycloak: `KEYCLOAK_ADMIN_PASSWORD`

## GKE private admin paths

Use Tailscale as the primary admin path and `kubectl port-forward` as the
fallback. The public `idp-admin.veyviz.com` hostname stays blocked while Cloud
Armor is disabled.

### Primary: Tailscale

The cost-cell Helm profile enables this by default:

```yaml
keycloakAdminPrivateAccess:
  enabled: true
  hostname: keycloak-admin-prod
```

This renders only `Service/keycloak-admin-tailscale` with `type: ClusterIP`,
`tailscale.com/expose: "true"`, and a selector for the existing Keycloak pods.
It does not render a Kubernetes `Ingress`, `NodePort`, or public
`LoadBalancer`. Access is then through the tailnet DNS name assigned by the
Tailscale operator.

Requirement: the Tailscale Kubernetes operator must be installed in the cluster
and authorized in the tailnet. If the operator is not installed, Helm will still
render the Service, but no tailnet hostname will appear.

Expected operator-side result after Helm apply:

```text
keycloak-admin-prod.<tailnet>.ts.net -> keycloak-admin-tailscale -> keycloak:8080
```

Open this path from a machine joined to the tailnet:

```text
http://keycloak-admin-prod.<tailnet>.ts.net/keycloak/admin/master/console/
```

### Fallback: kubectl port-forward

Port-forward does not depend on Tailscale or Cloud Armor. It uses your local
Kubernetes credentials and opens a temporary tunnel from your workstation to the
Keycloak Service.

```powershell
gcloud config set project vevyiz-tenants
gcloud container clusters get-credentials vevyiz-tenants-gke-asia-south1 `
  --region asia-south1 `
  --project vevyiz-tenants

kubectl -n vevyiz-tenants port-forward svc/keycloak 18080:8080
```

Then open:

```text
http://127.0.0.1:18080/keycloak/admin/master/console/
```

Fetch the admin username:

```powershell
$u = kubectl -n vevyiz-tenants get secret keycloak-runtime-secrets `
  -o jsonpath="{.data.KEYCLOAK_ADMIN}"
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($u))
```

Copy the admin password to the clipboard without printing it:

```powershell
$p = kubectl -n vevyiz-tenants get secret keycloak-runtime-secrets `
  -o jsonpath="{.data.KEYCLOAK_ADMIN_PASSWORD}"
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p)) | Set-Clipboard
```

### Minimum access needed for the operator workstation

The workstation identity that runs Helm or port-forward must be allowed to read
the GKE cluster and the `vevyiz-tenants` namespace. For the current project, these
are the practical minimums:

```text
GCP IAM:
- container.clusters.get

Kubernetes namespace RBAC:
- get services
- get pods
- create pods/portforward
- get secrets, only if this operator is allowed to read the Keycloak admin password

Helm deploy RBAC:
- list/get/create/update/delete secrets in the namespace, because Helm stores release state in Secrets
- create/update/delete the chart-owned resources being deployed
```

The following Role/RoleBinding commands are a historical access-policy example,
not a production mutation procedure. Production RBAC changes must be reviewed
and delivered through the Terraform/Helm path:

```powershell
kubectl -n vevyiz-tenants create role keycloak-port-forwarder `
  --verb=get --resource=services,pods
kubectl -n vevyiz-tenants create role keycloak-port-forward-secret-reader `
  --verb=get --resource=secrets
kubectl -n vevyiz-tenants create role keycloak-port-forward-session `
  --verb=create --resource=pods/portforward

kubectl -n vevyiz-tenants create rolebinding rahul-keycloak-port-forward `
  --role=keycloak-port-forwarder `
  --user=<operator-google-email>
kubectl -n vevyiz-tenants create rolebinding rahul-keycloak-port-forward-secret-reader `
  --role=keycloak-port-forward-secret-reader `
  --user=<operator-google-email>
kubectl -n vevyiz-tenants create rolebinding rahul-keycloak-port-forward-session `
  --role=keycloak-port-forward-session `
  --user=<operator-google-email>
```

For day-to-day operations, prefer a named Google Group such as
`gke-vevyiz-tenants-operators@...` instead of binding one personal account.

Do not enable public `idp-admin` routing without an outer admin gate. The
selected GKE path is Google IAP:

```text
edge_idp_admin_access_mode = iap
edge_idp_admin_iap_members = ["group:vevyiz-tenants-operators@example.com"]
```

Cloud Armor can be added later as a WAF/rate-limit layer, but it is no longer
the blocker for Keycloak admin access.

Hub still rate-limits login and API abuse inside the application through
Redis-backed Helm runtime values:

```yaml
runtime:
  webAuthRateLimitEnabled: 'true'
  webAuthRateLimitLimit: '20'
  webBffRateLimitEnabled: 'true'
  webBffRateLimitLimit: '240'
  apiRateLimitEnabled: 'true'
  apiRateLimitLimit: '120'
  rateLimitTrustedProxyHops: '1'
```

This protects the BFF/API after traffic reaches GKE. Cloud Armor remains the
preferred edge control because it blocks before cluster resources are consumed.
The trusted proxy hop count must match the edge chain; the current Google load
balancer-only path uses `1`.

## How to rotate credentials

To change the outer gate password:

1. choose a new plaintext password
2. save it in your password manager as `KC_ADMIN_GATE_PASS`
3. generate a new bcrypt hash
4. update `KEYCLOAK_ADMIN_BASIC_AUTH_HASH` in Secret Manager or runtime env
5. rerender env and restart the stack

To change the Keycloak admin password:

1. update the secret feeding `KEYCLOAK_ADMIN_PASSWORD`
2. apply the change with the existing Keycloak password-rotation flow, or change it from within Keycloak if you already have admin access

Existing repo-supported password rotation path:

- [fix-keycloak-secrets.sh](/E:/Quadbridge/Veyviz/Veyviz_cctv_app/hub_dashboard/veyviz-hub/tools/scripts/fix-keycloak-secrets.sh)

## Validation

Public product host:

```bash
curl -sSI https://app.veyviz.com/login | head -n 8
curl -sSI https://app.veyviz.com/keycloak/realms/demo/.well-known/openid-configuration | head -n 8
curl -sSI https://app.veyviz.com/keycloak/admin/master/console/ | head -n 8
```

Expected:

- login works
- realm metadata returns `200`
- admin path returns `403` or `404`

Admin host:

```bash
curl -sSI "http://idp-admin.veyviz.com/" | head -n 8
curl -sSI "https://idp-admin.veyviz.com/" | head -n 8
curl -sSI "https://idp-admin.veyviz.com/keycloak/admin/master/console/" | head -n 8
```

Expected:

- bare `http://` returns `308` to HTTPS
- bare `https://` returns `308` to `/keycloak/admin/master/console/`
- unauthenticated requests to the console path return `401` with a basic-auth challenge
- authenticated requests render the Keycloak admin login flow

GKE no-quota public edge:

```bash
curl -sSI "https://app.veyviz.com/keycloak/admin/master/console/" | head -n 8
curl -sSI "https://app.veyviz.com/keycloak/realms/master/.well-known/openid-configuration" | head -n 8
curl -sSI "https://idp-admin.veyviz.com/keycloak/admin/master/console/" | head -n 8
```

Expected:

- app admin paths return `403` or `404`
- app master-realm paths return `403` or `404`
- `idp-admin` returns `403` or `404` while Cloud Armor is disabled

## Notes

- Public app traffic stays unchanged on `app.veyviz.com`.
- `KEYCLOAK_ADMIN_ALLOWED_IPS` is optional in the current rollout because `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false`.
- If you later enable IP allowlisting, use explicit office or VPN egress CIDRs rather than broad public ranges.
- For closer ASVS Level 2 alignment, keep MFA enabled for Keycloak admin users in addition to this outer gate.

## Troubleshooting

### The browser does not show the Caddy login prompt anymore

Possible cause:

- the browser already cached successful Basic Auth credentials for `idp-admin.veyviz.com`

What to do:

- retry in an incognito/private window
- or clear cached credentials for that host

### Keycloak admin login succeeds but the admin UI stays blank or spins forever

This usually means one of Keycloak's internal admin API calls is being intercepted or denied.

Check:

- `https://idp-admin.veyviz.com/keycloak/admin/master/console/` should challenge with `401` before auth
- after passing the outer gate and Keycloak login, internal admin routes such as `whoami` and `serverinfo` should not be blocked by Caddy

If those internal routes are being challenged by Basic Auth, the Caddy admin-host matcher is too broad and needs to be narrowed to the console entry path only.

## Rollback

If admin access must be restored temporarily on the old design:

1. revert the Caddy admin-host split
2. restart the stack
3. remove `idp-admin.veyviz.com` routing from DNS if it was newly added

Do not keep rollback mode longer than necessary because it weakens the production trust boundary.
