# Veyviz Hosted Tenant Provisioning Handbook

Status: current operator procedure for adding a customer workspace to an
existing hosted Veyviz shared cell.

Last verified: 2026-07-23.

## 1. Purpose

This handbook is for an operator who has access to Google Cloud and the Veyviz
source repository but does not already know the GCP project ID, cluster name,
namespace, Secret Manager names, or release details.

It explains how to:

1. identify the correct hosted Veyviz environment;
2. define a new tenant without editing production by hand;
3. let Terraform generate isolated tenant credentials and GCP permissions;
4. let Helm create the Keycloak realm and product bootstrap users;
5. verify the tenant in GCP, Keycloak, the Web application, and Mobile;
6. stop or roll back safely when any check fails.

This handbook does **not** describe replacing or renaming another tenant. A new
customer must always receive a new canonical tenant ID and isolated identities.

## 2. First understand what a Veyviz tenant is

A Veyviz tenant is a customer workspace inside a hosted Veyviz runtime. It is
not automatically a GCP project, Kubernetes cluster, or namespace.

| Term                 | Human meaning                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------- |
| GCP project          | The Google Cloud account boundary that hosts the Veyviz cell. One shared cell can host several tenants. |
| GKE cluster          | The Kubernetes cluster running Veyviz services.                                                         |
| Kubernetes namespace | The runtime boundary containing one Veyviz Helm release.                                                |
| Tenant ID / realm    | The permanent customer workspace identifier, such as `sparemate`.                                       |
| Tenant display name  | The customer-facing name, such as `Sparemate`.                                                          |
| Site                 | A physical customer location created after the tenant exists.                                           |
| Keycloak realm       | The login boundary for that tenant.                                                                     |

Creating only a Keycloak realm does **not** create a complete Veyviz tenant.
A complete tenant also needs discovery rules, module policy, separate generated
credentials, workload identity, Secret Manager permissions, product roles, and
tenant-isolation proof.

## 3. Current product limitation

The hosted Veyviz application currently has no safe **Create tenant** button.
The Keycloak console also must not be used to create a production tenant by
hand.

The supported process is source-driven:

```text
Tenant definition in Git
        -> reviewed Terraform plan
        -> Terraform-generated credentials and GCP identity
        -> Cloud Build evidence
        -> Helm realm and user bootstrap
        -> hosted-application proof
```

This is reproducible but is currently an engineering-assisted operator
procedure. Do not tell a customer that a tenant exists until all proof in this
handbook passes.

## 4. What must never be done manually

Do not use the GCP or Kubernetes consoles to compensate for a missing source
declaration.

- Do not click **Create secret** or **Add new version** for tenant bootstrap
  passwords. Terraform generates them.
- Do not click **Create service account** for the tenant bootstrap identity.
- Do not create a Kubernetes namespace, ServiceAccount, Secret,
  SecretProviderClass, ConfigMap, Deployment, or Job manually.
- Do not use `kubectl apply`, `edit`, `patch`, `delete`, `scale`, or `set image`.
- Do not click **Create realm**, **Create client**, or **Create user** in
  Keycloak for production onboarding.
- Do not reuse another tenant's passwords, realm, email, site ID, service
  client, or camera IDs.
- Do not put passwords, tokens, private keys, or private configuration in Git,
  chat, tickets, screenshots, evidence files, or shell history.
- Do not apply a Terraform plan that deletes or replaces unrelated resources.
- Do not deploy from a dirty worktree or an unpushed commit.

Terraform owns GCP resources and secret material. Cloud Build owns image builds,
SBOMs, signatures, attestations, and immutable digests. Helm owns Kubernetes
runtime resources and Keycloak bootstrap.

## 5. Required access

The operator needs:

- access to the approved Veyviz Git repository and release branch;
- permission to list accessible GCP projects;
- permission to view the target GKE cluster and workloads;
- permission to view Cloud Build history and logs;
- permission to view Artifact Registry images;
- Terraform execution authority used by the approved deployment runner;
- Tailscale access to the private Keycloak administration endpoint;
- Secret Manager Secret Accessor only when retrieving the generated tenant
  passwords for controlled handoff;
- the existing private provider configuration file outside Git;
- approval to apply the reviewed Terraform plan and deploy Helm.

Do not grant a human the GCP Owner role merely to make this process convenient.
Use the approved operator identity and least-privilege roles.

## 6. Tenant intake worksheet

Complete this before touching source.

| Field                | Example                         | Rule                                                                                 |
| -------------------- | ------------------------------- | ------------------------------------------------------------------------------------ |
| Customer name        | Acme Retail                     | Human-readable name.                                                                 |
| Tenant ID            | `acme-retail`                   | Lowercase letters, digits, hyphens; permanent and unique. Keep it short.             |
| Admin email          | `acme-retail-admin@veyviz.com`  | Must belong only to this tenant.                                                     |
| Viewer email         | `acme-retail-viewer@veyviz.com` | Must be different from the admin email.                                              |
| Discovery domain     | empty                           | Add a whole email domain only if every matching account must resolve to this tenant. |
| Native Mobile login  | yes/no                          | Enable only when the approved native credential broker must serve this tenant.       |
| Site/report name     | Acme Retail                     | Customer-facing report identity.                                                     |
| Site/report location | `acme-retail-veyviz-product`    | Metadata only; this does not create a physical site.                                 |
| Modules              | explicit true/false             | Never enable a module merely because it appears in another tenant.                   |

Recommended default module decision:

- Enable Dashboard, Alerts, Watchlist, Analytics, Live, LNPR, Recordings, Site
  Topology, IAM, and Settings only when their normal owner services are part of
  the hosted cell.
- Keep Operations Ledger disabled until its tenant settings, data authority,
  roles, and proof are ready.
- Keep Forensics disabled until its processor, callback identity, media access,
  and proof are ready.
- Keep push notifications disabled unless the provider/Firebase capability is
  configured and proven.

Approval must record the final module decision. “Same as another tenant” is not
an adequate decision record.

## 7. Find the correct GCP environment

### 7.1 Open Google Cloud Console

1. Open <https://console.cloud.google.com/>.
2. Sign in with the approved operator account.
3. At the top of the page, click the current **project selector**.
4. Select the **All** tab.
5. Search for the approved Veyviz project name or ID supplied by the release
   profile.
6. Click the candidate project.

For the current default production cell, the approved target is:

```text
Project:   veyviz-product
Region:    asia-south1
Cluster:   veyviz-product-gke-asia-south1
Namespace: veyviz-product
Release:   veyviz-product
App:       https://hub.veyviz.com
```

These values are an example of the current cell, not permission to reuse them
for a different GCP account.

### 7.2 Confirm the project contains the intended Veyviz cell

1. Click the navigation menu in the upper-left corner.
2. Select **Kubernetes Engine** -> **Clusters**.
3. Locate the expected cluster.
4. Confirm the cluster has a green status indicator.
5. Click the cluster name.
6. Record its project, location, and cluster name in the change record.
7. Do not click **Edit**.

If the expected cluster is absent, stop. You may have selected the wrong GCP
project or may be dealing with a new-project deployment rather than a new
tenant.

### 7.3 Use Cloud Shell for read-only discovery

1. In the Google Cloud Console header, click **Activate Cloud Shell**.
2. If Google shows **Authorize Cloud Shell**, click **Authorize**.
3. Run:

```bash
gcloud auth list --filter=status:ACTIVE --format='value(account)'
gcloud config get-value project
gcloud container clusters list --format='table(name,location,status)'
```

4. Confirm the account, project, and cluster match the approved target.
5. Close Cloud Shell if you only needed discovery.

Cloud Shell is suitable for read-only discovery. The canonical Veyviz release
runner is PowerShell, so execute the release from the approved operator
workstation unless a separately tested cloud workstation image provides the
same toolchain.

## 8. Obtain the deployment target from source, not memory

On the approved operator workstation:

```powershell
git clone https://github.com/accumenbridge/veyviz-mobile-app-v1.git
Set-Location veyviz-mobile-app-v1
git fetch origin
git checkout codex/mobile-release-closure-integration-v1
git pull --ff-only
git status --short
```

Expected result: `git status --short` prints nothing.

Run a non-mutating preview:

```powershell
$runId = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$planStore = Join-Path $env:LOCALAPPDATA "Veyviz\release-plans\$runId"
$privateConfig = 'C:\secure\veyviz-product.private.json'

powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1 `
  -Phase All -RunId $runId -PlanStorePath $planStore `
  -PrivateConfigPath $privateConfig -DryRun
```

The preview must print the intended project, region, cluster, namespace, and
release. It must not call the cloud.

For a separately hosted GCP account, use the committed portable target renderer
and pass the resulting `target-profile.json` with `-TargetProfilePath` to every
runner invocation. Do not override project or cluster names ad hoc.

## 9. Define the tenant in Helm values

Open the environment-specific product values file. For the current production
cell it is:

```text
deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
```

The examples below use:

```text
TENANT_ID       = acme-retail
DISPLAY_NAME    = Acme Retail
ADMIN_EMAIL     = acme-retail-admin@veyviz.com
VIEWER_EMAIL    = acme-retail-viewer@veyviz.com
SECRET_PREFIX   = veyviz-product-premium-cell
BOOTSTRAP_KSA   = keycloak-bootstrap-acme-retail
```

Replace the examples consistently. Never copy the example tenant into
production unchanged.

### 9.1 Add Mobile/API allowlist membership

Under `mobileApi.allowedTenants`, add the new tenant ID once.

If and only if native credential login is approved for the tenant, also add it
under `mobileApi.nativeCredentialLoginAllowedTenants`.

Do not add it to the native-login allowlist merely to make a failed login test
pass.

### 9.2 Add Keycloak runtime allowlist membership

Add the tenant ID once to the comma-separated
`runtimePlaceholders.keycloak-allowed-tenants-overlay` value.

Do not remove or reorder unrelated tenants as part of the onboarding.

### 9.3 Add the tenant catalogue entry

Under `tenantCatalog.tenants`, add:

```yaml
- realm: acme-retail
  displayName: Acme Retail
  keycloak:
    adminUsername: acme-retail-admin@veyviz.com
    viewerUsername: acme-retail-viewer@veyviz.com
    adminPasswordSecret: veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-admin-password
    viewerPasswordSecret: veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-viewer-password
    workloadServiceAccount: keycloak-bootstrap-acme-retail
  discovery:
    emails:
      - acme-retail-admin@veyviz.com
      - acme-retail-viewer@veyviz.com
    emailDomains: []
  report:
    siteName: Acme Retail
    siteLocation: acme-retail-veyviz-product
    preparedFor: Acme Retail Operations
    siteScope: pre-onboarding
  modules:
    dashboard: true
    alerts: true
    watchlist: true
    analytics: true
    live: true
    lnpr: true
    recordings: true
    operationsLedger: false
    forensics: false
    siteTopology: true
    iam: true
    settings: true
```

Set every module explicitly. Never omit a module and depend on an unknown
default.

### 9.4 Add the Keycloak bootstrap realm

Under `keycloakBootstrap.extraRealms`, add:

```yaml
- realm: acme-retail
  displayName: Acme Retail
  adminUsername: acme-retail-admin@veyviz.com
  viewerUsername: acme-retail-viewer@veyviz.com
```

Do not put passwords in this YAML.

### 9.5 Add the tenant bootstrap workload identity

Under `workloadIdentity.deriveGoogleServiceAccounts`, add:

```yaml
- keycloak-bootstrap-acme-retail
```

This lets Helm bind the tenant bootstrap Kubernetes ServiceAccount to the
Terraform-owned Google ServiceAccount. It does not grant access until Terraform
adds the exact secret bindings.

## 10. Define generated credentials and IAM in Terraform inputs

Open the environment-specific Terraform input file. For the current production
cell it is:

```text
deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json
```

### 10.1 Add the per-realm credential declaration

Under `keycloak_realm_bootstrap_credentials`, add:

```json
"acme-retail": {
  "admin_password_secret_name": "veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-admin-password",
  "viewer_password_secret_name": "veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-viewer-password"
}
```

Terraform generates two different random values. Do not supply the values.

### 10.2 Declare both Secret Manager names

Add both names once to `secret_names`:

```json
"veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-admin-password",
"veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-viewer-password"
```

### 10.3 Add least-privilege secret access

Under `secret_access_bindings`, add:

```json
"veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-admin-password": [
  "keycloak-bootstrap-acme-retail"
],
"veyviz-product-premium-cell-keycloak-bootstrap-acme-retail-viewer-password": [
  "keycloak-bootstrap-acme-retail"
]
```

Append `keycloak-bootstrap-acme-retail` to the existing access lists for:

```text
<SECRET_PREFIX>-api-internal-service-token
<SECRET_PREFIX>-keycloak-mobile-native-direct-client-secret
```

Do not grant the tenant bootstrap identity access to other tenants' bootstrap
passwords.

### 10.4 Declare the workload service account

Add `keycloak-bootstrap-acme-retail` once to `workload_service_accounts`.

The following four surfaces must now agree:

```text
tenant ID
  -> Helm tenant keycloak.workloadServiceAccount
  -> Helm workloadIdentity.deriveGoogleServiceAccounts
  -> Terraform workload_service_accounts
  -> Terraform secret_access_bindings
```

Any mismatch must fail before deployment.

## 11. Update the source validators and focused tenant test

The current production validator intentionally requires the exact active tenant
set. Update:

```text
tools/deploy/validate-veyviz-product-greenfield-config.mjs
```

1. Add the tenant ID to `TENANT_IDS`.
2. Add it to the expected native-login tenant set only when native login is
   approved.
3. Do not remove quarantined tenant IDs from the quarantine list merely to
   reuse an old realm.

Adding the ID to `TENANT_IDS` is the only edit most tenants need. The validator
already checks, for every tenant that declares an isolated `keycloak:` block in
section 9.3, that the four surfaces named at the end of section 10.4 agree:

- Helm `tenantCatalog[].keycloak.workloadServiceAccount`, `adminPasswordSecret`,
  and `viewerPasswordSecret` use the derived `keycloak-bootstrap-<tenant>` and
  `<SECRET_PREFIX>-keycloak-bootstrap-<tenant>-{admin,viewer}-password` names;
- Helm `workloadIdentity.deriveGoogleServiceAccounts` lists the account;
- Terraform `workload_service_accounts` lists the account;
- Terraform `keycloak_realm_bootstrap_credentials`, `secret_names`, and
  `secret_access_bindings` declare both password secrets and bind each to that
  account alone;
- the account is appended to the two shared bindings named in section 10.3.

Omitting any one of those raises an issue prefixed `tenant <id>:`. If the
validator passes, the mechanical half of the tenant definition is consistent.

Still write a focused test for the new tenant under `tools/deploy/`. The
validator cannot know your intended values, so the test must prove the
judgement calls:

- unique tenant ID and display name;
- exact discovery emails;
- no unintended whole-domain discovery;
- exact module decisions;
- inclusion in the required allowlists;
- absence from another tenant's credentials;
- no reactivation or aliasing of a retired tenant.

This is an engineering-maintained safety gate. An operator who cannot review
JavaScript tests must stop and request repository-maintainer review rather than
disabling the validator.

Known gap, deliberately not automated here:
`tools/security/audit-tenant-isolation-boundary.mjs` carries its own hardcoded
tenant list and reads the legacy `vevyiz-tenants` values file, so it neither
sees nor extends to a tenant added to the `veyviz-product` cell. Do not treat
`check:tenant-isolation:boundary` as coverage of a new tenant. Raise it with the
repository maintainer instead of editing it during an onboarding.

## 12. Run focused validation before any cloud change

Run:

```powershell
node tools/deploy/validate-veyviz-product-greenfield-config.mjs
node --test tools/deploy/keycloak-realm-bootstrap-secrets.test.mjs
node tools/security/run-tenant-isolation-release-gate.mjs
node tools/k8s/validate-production-day-one-parity.mjs
node tools/k8s/validate-all-kustomize.mjs
node tools/deploy/audit-helm-runtime-bundle-parity.mjs --enforce

terraform -chdir=deploy/terraform/envs/prod fmt -check -recursive
terraform -chdir=deploy/terraform/envs/prod validate

helm lint deploy/helm/veyviz-hub `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml

git diff --check
```

Also run the newly added tenant-focused test.

Expected result: every command succeeds. Do not weaken or skip a failing test.

## 13. Review and push the source change

1. Run `git status --short`.
2. Confirm only the intended tenant configuration, validators, tests, and this
   change's documentation are modified.
3. Review the diff:

```powershell
git diff -- deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml
git diff -- deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json
git diff -- tools/deploy
```

4. Commit with a tenant-specific message.
5. Push the approved release branch without force-pushing.
6. Confirm the remote commit matches local `HEAD`.

The deployment runner rejects dirty or unpushed build source.

## 14. Prepare the existing private operator configuration

Adding a tenant does not require inventing new provider secrets. It does require
the existing private provider override file so Terraform knows the current
provider versions must remain.

The private file must:

- remain outside Git and outside the run-artifact directory;
- contain the current Tailscale and enabled-provider inputs;
- never be printed or attached;
- use the current version counters;
- be readable only by the approved operator.

If the private file is absent, stop. Running Terraform without it can produce a
plan that removes existing provider secret versions. Such a plan must never be
applied.

## 15. Run the Terraform Foundation plan

Use one new `RunId` and an external plan directory:

```powershell
$runId = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$planStore = Join-Path $env:LOCALAPPDATA "Veyviz\release-plans\$runId"
$privateConfig = 'C:\secure\veyviz-product.private.json'
$runner = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1'

powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Foundation -TerraformAction Plan `
  -RunId $runId -PlanStorePath $planStore `
  -PrivateConfigPath $privateConfig -Execute
```

The command prints a SHA-256 approval digest. Do not apply yet.

### 15.1 Human plan review

Open:

```text
artifacts/deploy/<PROJECT_ID>-greenfield/<RunId>/foundation-no-edge.plan.txt
```

Expected tenant-related changes include:

- two tenant-specific generated password Secret Manager versions;
- one tenant bootstrap Google ServiceAccount/workload identity;
- only the exact required Secret Manager IAM bindings;
- no unrelated infrastructure changes.

Reject the plan if it contains:

- any unexpected `destroy`;
- replacement of a cluster, database, Redis, load balancer, certificate, state
  bucket, KMS key, or existing service identity;
- removal of existing provider secret versions;
- access to another tenant's bootstrap credentials;
- broader public networking or IAM;
- changes not explained by the source diff.

## 16. Apply exactly the approved Terraform plan

After the authorized reviewer approves the plan digest:

```powershell
$approvedDigest = 'sha256:<COPY-THE-REVIEWED-FOUNDATION-DIGEST>'

powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Foundation -TerraformAction ApplyApprovedPlan `
  -ApprovedPlanDigest $approvedDigest `
  -RunId $runId -PlanStorePath $planStore `
  -PrivateConfigPath $privateConfig -Execute
```

The runner refuses a different plan, source commit, configuration digest, or
`RunId`.

Do not re-plan and then apply the new plan without another review.

## 17. Verify Terraform-created resources in GCP Console

### 17.1 Secret Manager

1. In GCP Console, keep the approved project selected.
2. Open the navigation menu.
3. Select **Security** -> **Secret Manager**.
4. Use **Filter** to search for:

```text
keycloak-bootstrap-<TENANT_ID>-admin-password
```

5. Click the secret name.
6. Open the **Versions** tab.
7. Confirm an enabled version exists.
8. Repeat for the viewer password secret.
9. Do not view the secret value yet.

### 17.2 Service account

1. Open the navigation menu.
2. Select **IAM & Admin** -> **Service Accounts**.
3. Filter for `keycloak-bootstrap-<TENANT_ID>`.
4. Confirm exactly one intended bootstrap service account exists.
5. Do not add roles manually.

If either resource is missing, stop before Helm.

## 18. Build and verify immutable release evidence

The current Runtime phase requires Cloud Build and signing evidence tied to the
same source/configuration run.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Builds -RunId $runId -PlanStorePath $planStore -Execute
```

### 18.1 Watch Cloud Build in GCP Console

1. Open the navigation menu.
2. Select **Cloud Build** -> **History**.
3. Set the region filter to the release region when shown.
4. Use **Filter** to locate builds created for the current commit or `RunId`.
5. Click each build.
6. On **Build summary**, confirm **Status: Success**.
7. Review **Build log** for errors.
8. Review **Execution details** and confirm the expected source revision.
9. Confirm signing, SBOM, vulnerability, provenance, and verification steps
   succeeded.

Do not accept “image pushed” as completion. The immutable digest and supply
chain evidence must exist.

### 18.2 Check Artifact Registry

1. Open the navigation menu.
2. Select **Artifact Registry** -> **Repositories**.
3. Click the approved Docker repository.
4. Click the affected image.
5. Confirm the candidate has a `sha256` digest.
6. Do not delete or retag images.

## 19. Deploy the tenant through Helm Runtime

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
  -Phase Runtime -RunId $runId -PlanStorePath $planStore `
  -PrivateConfigPath $privateConfig -Execute
```

The runner obtains GKE credentials, generates Terraform/digest overlays,
validates the chart, and performs the waited Helm rollout. It must create the
tenant bootstrap job named:

```text
keycloak-prod-bootstrap-<TENANT_ID>
```

Do not run Edge, DNS, or Certificates for a tenant-only change in an existing
hosted cell unless the approved change also alters those resources.

## 20. Watch the runtime in GCP Console

1. Open the navigation menu.
2. Select **Kubernetes Engine** -> **Workloads**.
3. Select the approved cluster.
4. Set the namespace filter to the approved Veyviz namespace.
5. Search for `keycloak-prod-bootstrap-<TENANT_ID>`.
6. Confirm the Job completed successfully.
7. Search for `keycloak`, `api-gateway`, `web`, and
   `mobile-experience-service`.
8. Confirm each intended workload is healthy.
9. If a workload is unhealthy, open it and inspect **Logs** and **Events**.
10. Do not click **Edit**, **Scale**, **Delete**, or **Redeploy**.

Also confirm Helm reports `deployed` through the release evidence generated by
the runner.

## 21. Verify the realm in the private Keycloak console

This step is verification only.

1. Connect the operator device to the approved Tailscale tailnet.
2. Obtain the private hostname from
   `keycloakAdminPrivateAccess.hostname` and
   `keycloakAdminPrivateAccess.tailnetDomain` in the environment Helm values.
3. Open:

```text
https://<KEYCLOAK_PRIVATE_HOST>.<TAILNET_DOMAIN>/keycloak/admin/master/console/
```

For the current production cell, the verified URL is:

<https://veyviz-product-keycloak-admin.tail4507f4.ts.net/keycloak/admin/master/console/>

4. Sign in with the authorized Keycloak master administrator identity obtained
   through the approved secret-access process.
5. Open the realm selector in the upper-left area.
6. Search for the exact tenant ID.
7. Select the realm.
8. Click **Users**.
9. Search for the admin email and confirm one enabled user exists.
10. Search for the viewer email and confirm one enabled user exists.
11. Click **Clients** and verify the expected Veyviz clients are present.
12. Do not change users, passwords, roles, clients, flows, or realm settings.

If the realm or users are absent, the Helm bootstrap did not complete. Diagnose
and rerun the source-owned process; do not create them manually.

## 22. Retrieve tenant bootstrap credentials safely

Only an authorized password custodian should do this.

1. In GCP Console, open **Security** -> **Secret Manager**.
2. Search for the tenant admin password secret.
3. Click the secret.
4. Open **Versions**.
5. On the enabled version, click the three-dot **Actions** menu.
6. Click **View secret value**.
7. Copy it directly into the approved password manager or controlled handoff
   channel.
8. Click **Done**.
9. Repeat for the viewer password.
10. Do not paste either value into a ticket, chat, document, terminal output,
    screenshot, or evidence artifact.

The admin and viewer password values must be different.

## 23. Verify the hosted Web application click by click

Test admin and viewer separately. Use a private browsing window for the second
identity so sessions cannot mix.

### 23.1 Admin first login

1. Open `<APP_URL>/login`, for example
   <https://hub.veyviz.com/login>.
2. In **Work email**, enter the new tenant admin email.
3. Leave **Remember this email on this device** unchecked on a shared operator
   device.
4. Click **Continue to Secure Sign In**.
5. If more than one workspace is shown, click the exact intended tenant display
   name. If an unrelated tenant appears, stop immediately.
6. On the organization's secure sign-in page, confirm the realm/tenant is the
   intended tenant.
7. Enter the admin password from the controlled handoff.
8. Complete any approved MFA step.
9. On first login, Veyviz opens **Review and accept required legal documents**.
10. Click each **Read document** action and review it.
11. Select all four required acknowledgements.
12. Click **Accept and continue**.
13. Confirm the Dashboard loads without an internal-server error.
14. Open the user/account menu and confirm the tenant and admin identity.
15. Confirm only the modules enabled in the tenant catalogue are visible.

### 23.2 Viewer first login

1. Sign out completely.
2. Open a new private browsing window.
3. Repeat the process with the viewer email and viewer password.
4. Accept the legal documents for the viewer identity.
5. Confirm the Dashboard loads.
6. Confirm viewer-only access and absence of admin-only actions.

Do not use the Keycloak master administrator account to test the product.

## 24. Verify Mobile workspace discovery and login

Use the exact candidate Mobile application intended for customers.

1. Open the native Veyviz application.
2. If another tenant is signed in, use the normal sign-out action and confirm
   local session removal.
3. Enter the new tenant admin email in the workspace discovery screen.
4. Confirm only the new tenant workspace is returned.
5. Continue to the approved native in-app credential login.
6. Enter the tenant admin password manually on the device.
7. Confirm the Dashboard loads and the tenant identity is correct.
8. Sign out.
9. Repeat with the viewer account.
10. Confirm viewer permissions and disabled modules.

Never inject passwords through ADB, command-line arguments, logs, screenshots,
or test evidence.

## 25. Mandatory tenant-isolation proof

Provisioning is incomplete until all of these pass:

- Admin discovery returns only the new tenant.
- Viewer discovery returns only the new tenant.
- Admin and viewer are distinct principals with distinct passwords.
- Both Web and Mobile sessions are issued by the new tenant realm.
- A new-tenant token cannot access another tenant's sites, cameras, alerts,
  recordings, watchlist, analytics, LNPR, IAM, settings, media, or realtime
  channels.
- Another tenant's token cannot access the new tenant.
- Supplying a forged tenant header does not switch tenant context.
- Disabled modules are absent from navigation and reject direct API access with
  `403`.
- No tenantless data is returned.
- The old or retired tenant has not been silently reactivated.

Run the tenant isolation release gate and preserve only sanitized evidence:

```powershell
pnpm run check:tenant-isolation:release-gate
```

Do not record access tokens, cookies, passwords, full API payloads, customer
images, or private media in proof artifacts.

## 26. Empty tenant behavior is normal

A newly created tenant usually has no sites, cameras, alerts, recordings,
watchlist people, analytics, or LNPR events. Empty screens are not proof of a
failed tenant if the empty state is truthful and the APIs return successfully.

After tenant provisioning is accepted, the tenant administrator can perform a
separate approved onboarding flow for:

1. sites and floors;
2. agents/connectors;
3. cameras;
4. service clients and certificates;
5. users and role bindings;
6. watchlist policy;
7. notifications/providers;
8. AI rules and operational configuration.

Do not fabricate sample cameras, alerts, analytics, or recordings merely to
make the tenant look populated.

## 27. Acceptance checklist

The tenant is complete only when every applicable box is checked.

- [ ] Intake and module decisions approved.
- [ ] Unique canonical tenant ID approved.
- [ ] Source change reviewed, committed, and pushed.
- [ ] Focused tenant, Helm, Terraform, parity, and isolation gates passed.
- [ ] Terraform Foundation plan reviewed with no unrelated destroy/replace.
- [ ] Exact reviewed Terraform plan applied.
- [ ] Separate admin/viewer Secret Manager versions exist.
- [ ] Separate tenant bootstrap workload identity exists.
- [ ] Cloud Build, SBOM, scan, signature, provenance, and verification passed.
- [ ] Helm release is deployed and workloads converged.
- [ ] Tenant Keycloak bootstrap Job completed.
- [ ] Realm, admin user, viewer user, and clients exist.
- [ ] Admin Web login and legal acceptance passed.
- [ ] Viewer Web login and legal acceptance passed.
- [ ] Admin Mobile login passed when Mobile is enabled.
- [ ] Viewer Mobile login passed when Mobile is enabled.
- [ ] Enabled modules are visible and usable.
- [ ] Disabled modules are hidden and direct access returns `403`.
- [ ] Cross-tenant negative proof passed in both directions.
- [ ] Generated passwords handed off through an approved secret channel.
- [ ] Sanitized release evidence retained.

## 28. Failure handling

### Terraform plan contains a destroy

Stop. Do not apply it. Confirm the private provider override file was supplied,
the source commit is correct, and the plan belongs to the intended target.

### Terraform apply succeeded but Helm failed

Do not delete the generated Secret Manager versions or service account. Helm
uses atomic rollback for the final runtime upgrade. Correct the source or
configuration, use an approved resume/new run as required, and rerun proof.

### Realm exists but product discovery returns no workspace

Do not modify Keycloak. Check the Helm tenant catalogue, discovery emails,
Mobile/API allowlists, Keycloak allowlist, deployed values, and API Gateway
logs.

### Discovery works but login fails

Check the realm bootstrap Job, enabled user state, expected client, secret-file
mount, native-login allowlist, rate limiting, and API Gateway logs. Do not set a
manual password in Keycloak to bypass the source contract.

### Login succeeds but APIs return `428`

This means the user has not accepted the current legal documents. Complete the
normal legal acceptance screen. Do not disable the legal gate.

### Login succeeds but a disabled module returns `403`

That is the expected result. Enable the module only through a new approved
source change after its owner data/configuration and permissions are ready.

### Customer asks to remove a tenant

Tenant retirement is a separate destructive workflow. First remove discovery
and login exposure through an approved source release while preserving the
realm and data for audit. Do not delete the realm, database, bucket, secrets, or
state without a separate retention/deletion approval.

## 29. Rollback

Record the pre-change Helm revision before deployment.

If the candidate fails after Helm deployment:

```powershell
helm history <RELEASE> --namespace <NAMESPACE>
helm rollback <RELEASE> <PREVIOUS_REVISION> `
  --namespace <NAMESPACE> --wait --timeout 30m
```

After rollback:

1. confirm the Helm release is `deployed`;
2. confirm existing tenant login still works;
3. confirm the new tenant is no longer discoverable if the previous values did
   not contain it;
4. rerun runtime and tenant-negative proof;
5. leave Terraform-generated resources in place unless a separate reviewed
   Terraform plan safely changes them.

Prefer a forward fix over restoring or editing Terraform state. Never delete
the state bucket as rollback.

## 30. Adding a tenant versus creating a new GCP deployment

Use this handbook's main procedure when a new tenant will share an existing
hosted Veyviz cell.

Use the greenfield deployment runbook only when the customer contract requires
a separate GCP project/cell. A greenfield deployment additionally needs a
portable target profile, project/folder/billing authority, state bootstrap,
complete infrastructure, DNS delegation, managed certificates, empty-state
proof, and full product acceptance.

Canonical greenfield guide:

```text
docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md
```

Do not create a new project for a routine shared-cell tenant.

## 31. GCP Console reference links

- [Launch Cloud Shell](https://docs.cloud.google.com/shell/docs/launching-cloud-shell)
- [How Cloud Shell uses the selected project](https://docs.cloud.google.com/shell/docs/how-cloud-shell-works)
- [View GKE cluster and workload health](https://cloud.google.com/kubernetes-engine/docs/troubleshooting/introduction-console)
- [View Cloud Build results](https://docs.cloud.google.com/build/docs/view-build-results)
- [View Artifact Registry repositories](https://docs.cloud.google.com/artifact-registry/docs/repositories/list-repos)
- [Access a Secret Manager version](https://docs.cloud.google.com/secret-manager/docs/access-secret-version)

## 32. Final operator statement

Use this wording only after every applicable acceptance item passes:

```text
Tenant <TENANT_ID> is provisioned in <PROJECT_ID>/<CLUSTER>/<NAMESPACE> from
source commit <COMMIT>. Terraform created isolated bootstrap credentials and
workload identity, Cloud Build produced verified immutable evidence, Helm
created the realm and users, admin/viewer hosted-application login passed, and
tenant-negative checks passed. No manual production resource or secret edits
were used.
```

If any part is unproven, state the exact missing proof instead of saying the
tenant is complete.
