# Veyviz Tenants Vendor Production Readiness Plan

## Status

This plan is for the `vevyiz-tenants` GKE production cell.

Current state:

- Service-client onboarding, mTLS ingest, watchlist sync, topology sync, Redis publisher separation, and notification routing have source-backed product paths.
- The tenant webhook allowlist is set to `https://kgfaiservices.veyviz.com` through Helm runtime placeholders.
- Alert notification routing is now tenant-scoped backend data, not browser local storage.
- Reports and Alerts read provider credentials from mounted Secret Manager files.
- Real provider credentials must never be committed to Git. Credentials pasted into chat or tickets must be rotated before production use.

This is a finish-and-prove plan. It separates what is already source-backed from what still needs live deployment, operator input, and production smoke.

## Human Model

Veyviz has three different external integration styles:

1. Service-client mTLS APIs
   External AI or service vendors call Veyviz APIs with a Veyviz-issued service-client certificate. The tenant comes from the certificate SAN, for example `urn:veyviz:service-client:kgf-studio:kgf-ai-service`.

2. Webhook push delivery
   Veyviz pushes changes to a vendor HTTPS URL, such as watchlist or topology changes. The operator configures the exact URL in Settings, and Helm controls the allowed base URL list.

3. Redis publishers
   Redis access is not a normal service-client interface. It is a separate, explicitly provisioned publisher path for high-rate streaming contracts that need Redis. Service-client certificates are not Redis credentials.

Forensics processor integration is a fourth, privileged backend-to-processor contract. It is not the same as watchlist or topology sync.

## Done In Source

### Settings UI And API

These configuration surfaces are source-backed:

- Settings service-client list: `/settings/service-clients`
- Service-client detail: `/settings/service-clients/<clientId>`
- Watchlist sync configuration:
  - UI: `Settings > Service-clients > <clientId> > Watchlist sync`
  - Web route: `/web-api/service-clients/:clientId/watchlist-sync`
  - Backend route: `/api/service-clients/:clientId/watchlist-sync`
- Topology sync configuration:
  - UI: `Settings > Service-clients > <clientId> > Topology sync`
  - Web route: `/web-api/service-clients/:clientId/topology-sync`
  - Backend route: `/api/service-clients/:clientId/topology-sync`
- Redis publisher settings:
  - UI: `/settings/redis-publishers`
- Alert notification routing:
  - Web route: `/web-api/alerts/notification-routing`
  - Backend route: `/api/alerts/notification-routing`

### Helm Allowlist

The tenant overlay must render:

```yaml
runtimePlaceholders:
  integration-sync-allowed-webhook-base-urls: https://kgfaiservices.veyviz.com
  topology-sync-allowed-webhook-base-urls: https://kgfaiservices.veyviz.com
  watchlist-sync-allowed-webhook-base-urls: https://kgfaiservices.veyviz.com
```

This means an operator may configure an exact webhook URL under that base URL, for example:

```text
https://kgfaiservices.veyviz.com/api/watchlist/webhook
<topology webhook endpoint from vendor, or written no-push decision>
```

The allowlist is deployment-controlled. The exact endpoint is operator-controlled through Settings.

### Provider Secret Consumption

Alerts and Reports consume provider credentials from mounted files:

- Alerts SMTP:
  - `SMTP_USER_FILE`
  - `SMTP_PASSWORD_FILE`
- Alerts Twilio:
  - `TWILIO_ACCOUNT_SID_FILE`
  - `TWILIO_AUTH_TOKEN_FILE`
- Reports SMTP:
  - `SMTP_USER_FILE`
  - `SMTP_PASS_FILE`

Terraform supports sensitive runtime secret overrides through:

```text
runtime_secret_value_overrides
```

The operator helper is:

```powershell
tools/deploy/run-terraform-vevyiz-tenants-provider-secrets.ps1
```

## Still Required Before Calling Vendor Integrations Production-Ready

### 1. Rotate And Load Provider Secrets

The Brevo and Twilio values shared during troubleshooting must be treated as exposed and rotated before production use.

Required operator-owned secrets:

- Brevo SMTP user or username value, if the provider requires one.
- Brevo SMTP password/API key.
- Twilio Account SID.
- Twilio Auth Token.
- Twilio WhatsApp sender, for example `whatsapp:+14155238886` or the approved production sender.
- Alert email sender address.
- Report email sender address.

Do not put any of these values in Git.

Use the Terraform helper from an operator shell:

```powershell
$env:VEYVIZ_ALERTS_SMTP_USER = "<smtp-user>"
$env:VEYVIZ_ALERTS_SMTP_PASSWORD = "<rotated-smtp-password>"
$env:VEYVIZ_ALERTS_TWILIO_ACCOUNT_SID = "<rotated-twilio-sid>"
$env:VEYVIZ_ALERTS_TWILIO_AUTH_TOKEN = "<rotated-twilio-auth-token>"
$env:VEYVIZ_REPORTS_SMTP_USER = "<smtp-user>"
$env:VEYVIZ_REPORTS_SMTP_PASS = "<rotated-smtp-password>"

powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/run-terraform-vevyiz-tenants-provider-secrets.ps1 `
  plan "-no-color" `
  "-var-file=../../../config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json" `
  "-out=vevyiz-tenants-provider-secrets.tfplan"
```

Apply only if the plan changes expected Secret Manager versions and does not destroy unrelated infrastructure:

```powershell
terraform -chdir=deploy/terraform/envs/prod show -no-color `
  vevyiz-tenants-provider-secrets.tfplan

powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/run-terraform-vevyiz-tenants-provider-secrets.ps1 `
  apply "-no-color" "vevyiz-tenants-provider-secrets.tfplan"
```

`VEYVIZ_REPORTS_SMTP_PASSWORD` is accepted as a compatibility alias for
`VEYVIZ_REPORTS_SMTP_PASS`, but the canonical operator variable is
`VEYVIZ_REPORTS_SMTP_PASS`. Treat the generated Terraform plan file as
sensitive and remove it after apply.

If the provider live canary reaches report generation but `reports-service` logs
`Invalid login: 535 5.7.8 Authentication failed`, the report path is using
mounted SMTP credentials but the provider rejected the live username/password.
Rotate or repair `VEYVIZ_REPORTS_SMTP_USER` and
`VEYVIZ_REPORTS_SMTP_PASS` through the same provider-secrets helper above.
Do not edit Kubernetes Secrets, commit SMTP values to Git, or bypass Secret
Manager.

Before rerunning the provider live canary, run the non-sending SMTP auth
preflight from an operator shell. It calls the SMTP provider's auth verification
only; it does not send an email, does not create production product data, and
does not print the username or password.

```powershell
$env:SMTP_HOST = "smtp-relay.brevo.com"
$env:SMTP_PORT = "587"
$env:SMTP_SECURE = "false"
$env:VEYVIZ_REPORTS_SMTP_USER = "<rotated-smtp-user>"
$env:VEYVIZ_REPORTS_SMTP_PASS = "<rotated-smtp-password>"

pnpm run check:vendor-integration:provider-smtp-auth -- `
  --summary-out artifacts/live-war-room/reports-smtp-auth-preflight.json
```

`VEYVIZ_REPORTS_SMTP_PASSWORD` is accepted as a compatibility alias for
`VEYVIZ_REPORTS_SMTP_PASS`. In a running pod, the same command can use mounted
secret files through `SMTP_USER_FILE` and `SMTP_PASS_FILE`; file sources take
precedence over direct env values so the preflight matches the Kubernetes CSI
runtime path. A passing result includes:

```text
PASS smtp auth verify - SMTP provider accepted non-sending auth verification.
```

If this preflight fails with `smtp_auth_failed`, fix the provider credential
first. Do not rerun the full provider live canary until this gate is green.

If `reports-service` logs a GCS 403 such as missing
`storage.objects.create` on `vevyiz-tenants-reports`, repair the reports PDF
bucket IAM through Terraform only:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass `
  -File tools/deploy/run-terraform-vevyiz-tenants-reports-bucket-iam-repair.ps1 `
  plan "-no-color" "-out=vevyiz-tenants-reports-bucket-iam-targeted.tfplan"

terraform -chdir=deploy/terraform/envs/prod show -no-color `
  vevyiz-tenants-reports-bucket-iam-targeted.tfplan

terraform -chdir=deploy/terraform/envs/prod apply -no-color `
  vevyiz-tenants-reports-bucket-iam-targeted.tfplan
```

The reports bucket IAM plan must show only:

```text
module.tenant_cell.google_storage_bucket_iam_member.workload_bucket_access["vevyiz-tenants-reports:roles/storage.objectAdmin:reports-service"]
Plan: 1 to add, 0 to change, 0 to destroy.
```

Do not apply a broad Terraform plan if it also wants to replace provider Secret
Manager versions such as `alerts-smtp-password`,
`alerts-twilio-auth-token`, `reports-smtp-pass`, or `reports-smtp-user`.

### 2. Enable Notification Providers In Helm

After secrets exist, set provider metadata in the tenant Helm overlay.

Minimum required values:

```yaml
runtimePlaceholders:
  alerts-email-enabled: 'true'
  alerts-smtp-host: smtp-relay.brevo.com
  alerts-smtp-port: '587'
  alerts-smtp-secure: 'false'
  alerts-email-from: alerts@veyviz.com
  alerts-twilio-enabled: 'true'
  alerts-twilio-whatsapp-from: whatsapp:+<approved-sender>
  report-email-enabled: 'true'
  report-smtp-host: smtp-relay.brevo.com
  report-smtp-port: '587'
  report-smtp-secure: 'false'
  report-email-from: reports@veyviz.com
```

Use the final approved sender addresses and WhatsApp sender. Do not enable until the sender identities are approved in Brevo/Twilio.

### 3. Build Images Only If Runtime Code Changed

If this plan is being deployed together with the source changes that touched Alerts, API Gateway, Reports, or Web, build and pin fresh images.

Use the repo CloudBuild configs and pin immutable digests in Helm values. Do not deploy floating tags.

If only Helm values or Terraform secrets changed, CloudBuild is not needed.

### 4. Helm Validation And Deployment

Before deployment:

```powershell
helm lint deploy/helm/veyviz-hub `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml

helm template vevyiz-tenants deploy/helm/veyviz-hub `
  -n vevyiz-tenants `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
  | Select-String -Pattern "kgfaiservices|ALERTS_EMAIL_ENABLED|ALERTS_TWILIO_ENABLED|SMTP_USER_FILE|SMTP_PASSWORD_FILE|SMTP_PASS_FILE|TWILIO_ACCOUNT_SID_FILE|TWILIO_AUTH_TOKEN_FILE"
```

Deploy through Helm only:

```powershell
helm upgrade --install vevyiz-tenants deploy/helm/veyviz-hub `
  -n vevyiz-tenants `
  --create-namespace `
  -f deploy/helm/veyviz-hub/values.yaml `
  -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml `
  --timeout 30m `
  --debug
```

### 5. Runtime Rollout Verification

```powershell
kubectl -n vevyiz-tenants rollout status deploy/alerts-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/api-gateway-core --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/api-gateway-alerts --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/reports-service --timeout=5m
kubectl -n vevyiz-tenants rollout status deploy/web --timeout=5m

kubectl -n vevyiz-tenants get deploy alerts-service api-gateway-core api-gateway-alerts reports-service web -o wide
```

Provider file mount verification:

```powershell
kubectl -n vevyiz-tenants get pod -l app.kubernetes.io/name=alerts-service -o name
kubectl -n vevyiz-tenants get pod -l app.kubernetes.io/name=reports-service -o name
```

Then inspect the pod env names only, not secret values:

```powershell
kubectl -n vevyiz-tenants exec deploy/alerts-service -- printenv `
  | Select-String -Pattern "SMTP_USER_FILE|SMTP_PASSWORD_FILE|TWILIO_ACCOUNT_SID_FILE|TWILIO_AUTH_TOKEN_FILE|ALERTS_EMAIL_ENABLED|ALERTS_TWILIO_ENABLED"

kubectl -n vevyiz-tenants exec deploy/reports-service -- printenv `
  | Select-String -Pattern "SMTP_USER_FILE|SMTP_PASS_FILE|REPORT_EMAIL_ENABLED"
```

### 6. Settings Configuration Smoke

Use an admin account for the tenant being tested.

For each production tenant that will use vendor integrations:

1. Open `Settings > Service-clients`.
2. Open the service-client detail page.
3. Confirm the Back button returns to the service-client list.
4. Configure Watchlist sync webhook URL under `https://kgfaiservices.veyviz.com`.
5. Configure Topology sync webhook URL under `https://kgfaiservices.veyviz.com`.
6. Save and reload.
7. Confirm the saved configuration returns from the UI and API.

Expected result:

- URLs under `https://kgfaiservices.veyviz.com` save.
- URLs outside the allowlist fail.
- One tenant cannot read or change another tenant service-client sync config.

### 7. Vendor Contract Acknowledgment And Live Webhook Delivery Proof

Before enabling vendor canaries, get a written correction from the vendor that confirms:

```text
Tenant ID: kgf-studio
Browser/bootstrap host: https://app.veyviz.com
Ingest/callback host: https://ingest.veyviz.com
Watchlist webhook endpoint: https://kgfaiservices.veyviz.com/api/watchlist/webhook
Topology webhook endpoint: <exact URL> OR topology push not required
Service-client bootstrap succeeded with SAN urn:veyviz:service-client:kgf-studio:<clientId>
Wrong-tenant calls are denied with a non-2xx safe rejection. Auth-bound reads should return 401/403, hidden-resource reads may return 404, and write payloads that name another tenant's camera may return 400 because the camera is outside the certificate tenant's scope.
```

Do not use `kgf` or `https://kgf.veyviz.com` for this deployment unless a separate tenant-alias or edge-host migration is designed and deployed.

Run the returned checklist through the non-mutating validator before accepting it:

```powershell
pnpm run check:vendor-return-checklist -- "C:\path\to\vendor-return-checklist.md"
```

This command rejects stale values such as `kgf`, `https://kgf.veyviz.com`, missing topology push/no-push decisions, and missing tenant-scoped service-client SAN evidence.

If the validator fails, generate the safe send-back correction report:

```powershell
pnpm run check:vendor-return-correction-report -- "C:\path\to\vendor-return-checklist.md"
```

The report contains only contract corrections and evidence requests. It must not include bearer tokens, signing secrets, SMTP keys, Twilio auth tokens, private keys, or raw certificate material.

The published return checklist template and generated correction packets are instruction artifacts. They are not a completed vendor return and must not be treated as activation evidence.

For topology, the vendor must choose exactly one topology delivery option and delete the unused option before returning the corrected checklist. Do not return both topology choices.

If the correction report later prints:

```text
VERDICT: ACCEPTED
```

that accepts only the corrected contract values. Live canary evidence is still required before production activation.

If the AI-owned API team returns the stale KGF values again, send this correction packet back to them:

```text
docs/vendor/ai-owned-api-team-required-corrections-2026-06-26.md
```

Canary proof:

1. Create or update a test watchlist person.
2. Create or update a test topology camera.
3. Vendor confirms receipt with:
   - request timestamp
   - tenant ID
   - event type
   - request ID
   - signature verification result
4. Veyviz logs show delivery success or retry behavior.

If topology push is not supported by the vendor, record the no-push decision and keep snapshot plus delta pull as the supported topology recovery path.

If delivery is not active, do not call webhook push production-ready. Keep snapshot plus delta pull as the supported recovery path until the dispatcher proof is green.

### 8. Alert Delivery Proof

In Settings:

1. Configure notification routing for a test alert category.
2. Add one email recipient.
3. Add one WhatsApp recipient.
4. Trigger a low-risk test alert.

Expected:

- Alert is classified by alert taxonomy.
- Notification routing selects recipients for that alert category.
- Email delivery succeeds and is logged.
- WhatsApp delivery succeeds and is logged.

Plain example:

- Alert taxonomy says `camera_offline` is operational.
- Notification routing says operational alerts go to `ops@example.com` and the operations WhatsApp group.
- When a camera offline alert is created, Veyviz sends only to that configured operational route.

Taxonomy decides what type of alert it is. Notification routing decides who receives it.

### 9. Report Email Proof

1. Configure report recipients in the product UI.
2. Generate a safe test report.
3. Send the report by email.
4. Confirm delivery and provider log.

Expected:

- No global recipient fallback is used.
- Tenant recipients receive only their tenant report.
- A user without report recipient permission cannot change recipients.

### 10. Forensics Processor Configuration

Forensics processor setup is not the same as watchlist or topology webhook setup.

Sync webhook:

- Veyviz pushes reference data changes, such as watchlist or topology.
- Configured in Settings per service-client.
- Governed by Helm allowlists.

Processor endpoint:

- Veyviz sends a forensics job request to an external processor.
- The processor does video/image search work.
- The processor sends results back to Veyviz through the configured callback endpoint.
- Governed by deployment configuration and secrets because it controls privileged processing.

Required deployment configuration:

```text
FORENSICS_PROCESSOR_BASE_URL
FORENSICS_ALLOWED_PROCESSOR_BASE_URLS
FORENSICS_ALLOWED_SOURCE_HOSTS
FORENSICS_PROCESSOR_CALLBACK_BASE_URL
FORENSICS_CALLBACK_CLIENT_ID
FORENSICS_PROCESSOR_BEARER_TOKEN or FORENSICS_PROCESSOR_BEARER_TOKEN_FILE
```

`FORENSICS_CALLBACK_CLIENT_ID` must be the exact id of a registered, active service-client that has the `forensics_callbacks` capability. Values such as `pending-forensics-processor`, `placeholder`, `todo`, or `replace_me` are allowed only while the processor is disabled; they must fail the activation gate when `FORENSICS_PROCESSOR_ENABLED=true`.

The processor base URL must be HTTPS, must not contain credentials, and must be from the approved processor allowlist. For KGF that approved vendor base is expected to be under:

```text
https://kgfaiservices.veyviz.com
```

`FORENSICS_ALLOWED_PROCESSOR_BASE_URLS` must include `FORENSICS_PROCESSOR_BASE_URL` exactly. `FORENSICS_ALLOWED_SOURCE_HOSTS` must also be configured before enabling the processor because the processor searches media sources and Veyviz must constrain which source hosts can be sent.

The bearer token must come from Secret Manager through the Kubernetes runtime, either as a Secret-backed `FORENSICS_PROCESSOR_BEARER_TOKEN` env source or as a mounted `FORENSICS_PROCESSOR_BEARER_TOKEN_FILE`. Do not place the token value in Git, Helm values, docs, or screenshots.

The callback URL sent to the processor is the Veyviz callback endpoint. The external processor calls that callback after it has results.

Required canary:

1. Configure processor base URL and token through Helm/Secret Manager.
2. Submit a safe test forensics search.
3. Verify Veyviz calls the processor endpoint.
4. Verify the processor calls back to `/ingest-api/api/forensics/callbacks/search-results`.
5. Verify results appear only in the requesting tenant.

Until this proof passes, Forensics can be visible but processor-backed search must not be called production-ready.

### 11. Redis Publisher Proof

Normal AI/service vendors should not use Redis directly.

If a vendor truly needs Redis, follow the privileged activation runbook in
`docs/redis-external-publisher-access.md`. Do not enable the Redis publisher
runtime until the non-mutating activation preflight is clean except for the
expected disabled-runtime checks:

```powershell
pnpm run check:redis-publisher-activation-preflight -- --report-only
```

Before Helm activation, clear the current Redis publisher prerequisites through
the approved Terraform, Secret Manager, and internal PKI paths:

1. Confirm `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json`
   declares the `redis-publisher-bridge` and `redis-publisher-gateway` workload
   service accounts, Secret Manager shells, and secret access bindings.
2. Materialize enabled Secret Manager versions for
   `vevyiz-tenants-premium-cell-redis-publisher-gateway-admin-password` and
   `vevyiz-tenants-premium-cell-redis-publisher-gateway-url` by using
   `tools/deploy/run-terraform-vevyiz-tenants-redis-publisher-secrets.ps1`
   from an operator shell. The helper derives the gateway URL from the same
   password value so the bridge and gateway cannot drift.
3. Keep `redisPublisherBridge.runtimeRegistry.enabled=true`; the static ACL
   fragment fallback is not the production activation path.
4. Ensure the live `internal-http-pki` secret contains
   `redis-publisher-gateway.crt` and `redis-publisher-gateway.key`.
5. Enable runtime only after those blockers are clear, with:

```text
redisPublisherBridge.enabled=true
redisPublisherGateway.enabled=true
redisPublisherGateway.tailscale.enabled=true
```

After deployment, verify ACL keys are tenant-scoped, the bridge rejects
wrong-tenant payloads, and a vendor cannot write to another tenant key.

Example tenant-scoped streams:

```text
tenant:kgf-studio:analytics:perimeter
tenant:kgf-studio:analytics:footfall
tenant:kgf-studio:analytics:lnpr
tenant:kgf-studio:img:stream
```

Do not give Redis access to normal service-client vendors unless the Redis publisher contract is explicitly approved.

### 12. Product Smoke After Integration

Run the source and runtime gates:

```powershell
node --test tools/quality/vendor-bible-contract.test.mjs tools/quality/settings-ux-contract.test.mjs tools/quality/production-vendor-readiness-plan.test.mjs tools/quality/vendor-return-checklist.test.mjs
pnpm run check:vendor-return-checklist -- "C:\path\to\vendor-return-checklist.md"
pnpm run check:vendor-return-correction-report -- "C:\path\to\vendor-return-checklist.md"
pnpm run check:vendor-integration:readiness
pnpm run check:vendor-integration:mock-canary
pnpm run check:vendor-integration:webhook-delivery-mock-canary
pnpm run check:vendor-integration:provider-mock-canary
pnpm run check:vendor-integration:forensics-mock-canary
pnpm run check:vendor-integration:live-safe
pnpm run check:tenant-isolation:release-gate
pnpm run loadtest:auth:validate
pnpm run loadtest:validate
```

Run live smoke with operator credentials from environment only:

```powershell
$env:E2E_WEB_NO_SERVER = "1"
$env:E2E_WEB_BASE_URL = "https://app.veyviz.com"
$env:E2E_IGNORE_HTTPS_ERRORS = "1"
$env:E2E_DEFAULT_TENANT = "kgf-studio"
$env:RUNTIME_BASE_URL = "https://app.veyviz.com"
$env:RUNTIME_GATEWAY_HEALTH_URL = "https://app.veyviz.com/api/healthz"
$env:RUNTIME_LOGIN_URL = "https://app.veyviz.com/login"

node tools/quality/runtime-slo-security-check.mjs
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
```

Do not claim full vendor production readiness unless live webhook delivery, alert delivery, report email, and forensics processor canaries have all passed.

### 13. Repeatable External Proof Gate

Use the consolidated readiness suite first after every deployment that touches integrations, notifications, reports, or forensics:

```powershell
pnpm run check:vendor-integration:readiness
```

For production release candidates, the same readiness suite is also part of the release gate:

```powershell
$env:VEYVIZ_VENDOR_RETURN_FILE = "artifacts/vendor-return-checklist-YYYYMMDD.md"
$env:VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE = "artifacts/vendor-live-canary-evidence-YYYYMMDD.json"
pnpm run check:ci-release-gates -- --mode=release --hardening-profile=prod
```

For generated evidence packs, release mode can use one folder env var instead:

```powershell
$env:VEYVIZ_VENDOR_EVIDENCE_PACK_DIR = "artifacts/vendor-integration/vendor-integration-YYYYMMDD"
pnpm run check:ci-release-gates -- --mode=release --hardening-profile=prod
```

Plain English: an operator can still run the non-strict vendor readiness suite directly while iterating, but a release candidate should not pass the release gate without the corrected vendor return and live evidence. Release mode runs strict readiness. The evidence-pack environment variable is preferred when the generated pack workflow is used because the gate validates the pack folder and then reads both required files from the same folder.

Release mode uses the strict readiness report command:

```powershell
pnpm run check:vendor-integration:strict-readiness-report
```

When the corrected vendor return and live evidence are present, this writes:

```text
artifacts/vendor-integration/latest-strict-readiness-summary.json
```

Plain English: the non-strict report proves whether Veyviz is ready to ask for vendor canaries. The strict report is the final activation record and should only pass when vendor evidence is present and accepted.

This command runs `tools/quality/vendor-integration-readiness-suite.mjs`, which executes the local mock canaries, the Settings UX contract, and the live-safe runtime gate in one operator-readable pass. It does not call the vendor, Brevo, Twilio, or the forensics processor. If it passes, the Veyviz side is wired enough to run external canaries, but it still prints pending external evidence.

The readiness summary has two separate meanings:

```text
VEYVIZ_SIDE_READY true
PRODUCTION_ACTIVATION_READY false
```

Plain English:

- `VEYVIZ_SIDE_READY=true` means Veyviz-side mock gates, Settings UX checks, live-safe runtime checks, Helm/image drift checks, provider flags, and protected routes passed.
- `PRODUCTION_ACTIVATION_READY=false` means external proof is still missing. Do not call the vendor integration production-active until the blockers are cleared.

For automation or release records, use the machine-readable activation summary:

```powershell
pnpm run check:vendor-integration:readiness-report
```

By default this writes:

```text
artifacts/vendor-integration/latest-readiness-summary.json
```

Equivalent explicit forms:

```powershell
node tools/quality/vendor-integration-readiness-suite.mjs --json

node tools/quality/vendor-integration-readiness-suite.mjs `
  --summary-out artifacts/vendor-integration/latest-readiness-summary.json
```

The JSON summary includes:

```json
{
  "mode": "non-strict",
  "veyvizSideReady": true,
  "productionActivationReady": false,
  "failedGateDetails": [],
  "satisfiedExternalEvidence": [
    {
      "key": "serviceClientBootstrap",
      "label": "service-client bootstrap and tenant-scoped SAN evidence",
      "reference": "artifact:artifacts/live-war-room/current/service-client-proof.json#tenantSan"
    },
    {
      "key": "wrongTenantDenied",
      "label": "wrong-tenant service-client denial evidence",
      "reference": "artifact:artifacts/live-war-room/current/service-client-proof.json#wrongTenantStatus400"
    }
  ],
  "activationBlockers": [
    "corrected vendor return checklist accepted by check:vendor-return-checklist",
    "vendor KGF tenant/host contract evidence",
    "topology endpoint or no-push decision evidence",
    "watchlist webhook receiver evidence",
    "topology webhook receiver evidence when push mode is used",
    "alert email delivery evidence",
    "alert WhatsApp delivery evidence",
    "report SMTP auth preflight evidence",
    "report email delivery evidence",
    "forensics processor activation and callback evidence"
  ]
}
```

Archive this JSON with the release record. The `satisfiedExternalEvidence` list
shows safe evidence references that were accepted and removed from the pending
list. The `activationBlockers` list is the authoritative remaining work list
until strict readiness passes. If any gate fails, `failedGateDetails` carries the
exact failed check names and details emitted by that gate, such as the stale
tenant id or stale host rejected by the vendor return checklist. Plain English:
this file is the guardrail against someone saying "Veyviz side is ready" and
accidentally treating that as "production activation is ready."

The Settings UX contract proves the operator-facing configuration surfaces remain in Settings:

- service-client list and detail pages;
- service-client watchlist and topology sync panels;
- webhook policy/status visibility;
- Redis publisher settings link;
- alert taxonomy dialog cleanup and delete confirmation;
- notification routing backend settings;
- report recipient route protection through the broader live-safe gate.

The suite includes the receiver-side webhook delivery canary:

```powershell
pnpm run check:vendor-integration:webhook-delivery-mock-canary
```

This local gate uses the runtime `integration-dispatcher` delivery path with a mock receiver. It proves the receiver-side webhook delivery contract before a real vendor is called:

- Watchlist and topology deliveries use the actual signed delivery request path.
- Receiver sees `POST`.
- Receiver verifies `X-Veyviz-Tenant-Id` and body `tenantId`.
- Receiver recomputes `X-Veyviz-Signature` using the shared signing secret.
- Receiver sees replay-window metadata.
- Signing secret material is not present in URL, headers, or body.

After the vendor confirms the exact webhook endpoints and supplies the shared signing secret through the approved operator channel, run the opt-in live webhook canary:

```powershell
$env:VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET = "<shared webhook signing secret from the vendor handoff>"

pnpm run check:vendor-integration:webhook-live-canary -- `
  --tenant-id kgf-studio `
  --watchlist-webhook-url https://kgfaiservices.veyviz.com/api/watchlist/webhook `
  --topology-webhook-url https://kgfaiservices.veyviz.com/api/topology/webhook `
  --topology-mode push
```

If topology push is not used, run:

```powershell
$env:VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET = "<shared webhook signing secret from the vendor handoff>"

pnpm run check:vendor-integration:webhook-live-canary -- `
  --tenant-id kgf-studio `
  --watchlist-webhook-url https://kgfaiservices.veyviz.com/api/watchlist/webhook `
  --topology-mode no-push
```

Plain English: this command sends signed canary events to the real vendor webhook endpoint. It is not part of the default readiness suite because it intentionally calls the vendor. The signing secret must come from the operator environment variable `VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET`; do not put it on the command line, in Git, or in the evidence file. The command prints evidence references that can be copied into `vendor-live-canary-evidence.json`.

Use the live-safe gate after every deployment that touches integrations, notifications, reports, or forensics:

```powershell
pnpm run check:vendor-integration:mock-canary
pnpm run check:vendor-integration:webhook-delivery-mock-canary
pnpm run check:vendor-integration:provider-mock-canary
pnpm run check:vendor-integration:provider-smtp-auth
pnpm run check:vendor-integration:forensics-mock-canary
pnpm run check:vendor-integration:live-safe
```

The mock canary is local and non-mutating. It proves the Veyviz webhook request contract without calling the real vendor:

- Watchlist and topology webhook requests are accepted only under the configured allowlist.
- Requests use `POST`.
- Requests refuse redirects.
- `X-Veyviz-Tenant-Id` is present.
- The body `tenantId` matches the expected tenant.
- `X-Veyviz-Domain`, `X-Veyviz-Event-Type`, and `X-Veyviz-Cursor` are present.
- `X-Veyviz-Signature` verifies against the mock signing secret.
- The signing secret is not leaked in headers, URL, or body.

The provider mock canary is also local and non-mutating. It proves the provider delivery envelope contract without sending real Brevo or Twilio traffic:

- Alert email envelopes carry a non-empty tenant id.
- Alert email envelopes use explicit valid recipients.
- Alert WhatsApp envelopes carry a non-empty tenant id.
- Accepted WhatsApp recipients use Twilio `whatsapp:+E.164` format.
- Invalid WhatsApp recipients are skipped before Twilio delivery.
- Report email envelopes carry a non-empty tenant id.
- Report email canaries use explicit recipients instead of fallback delivery.
- Report email envelopes include a PDF attachment contract.
- Provider secret material is not exposed in generated delivery envelopes.
- Alert and Reports provider source paths support mounted Secret Manager files.

After `live-safe` passes and the operator intentionally wants to send real provider canaries, run the opt-in provider live canary:

```powershell
$env:VEYVIZ_PROVIDER_CANARY_TENANT_ID = "kgf-studio"
$env:VEYVIZ_PROVIDER_CANARY_USERNAME = "<tenant admin username>"
$env:VEYVIZ_PROVIDER_CANARY_PASSWORD = "<tenant admin password from approved secret source>"
$env:VEYVIZ_PROVIDER_CANARY_CERT_FILE = "C:\path\to\service-client.crt"
$env:VEYVIZ_PROVIDER_CANARY_KEY_FILE = "C:\path\to\service-client.key"
$env:VEYVIZ_PROVIDER_CANARY_CAMERA_ID = "cam-03"
$env:VEYVIZ_PROVIDER_CANARY_REGISTRY_CAMERA_ID = "full-screen-cinemas-ground-cam-03"
$env:VEYVIZ_PROVIDER_CANARY_FLOOR_ID = "full-screen-cinemas-ground"
$env:VEYVIZ_PROVIDER_CANARY_ZONE_ID = "<tenant zone id from topology>"
$env:VEYVIZ_PROVIDER_CANARY_ALERT_EMAIL_RECIPIENTS = "ops@example.com"
$env:VEYVIZ_PROVIDER_CANARY_ALERT_WHATSAPP_RECIPIENTS = "+919999999999"
$env:VEYVIZ_PROVIDER_CANARY_REPORT_EMAIL_RECIPIENTS = "reports@example.com"

pnpm run check:vendor-integration:provider-live-canary -- `
  --run-id provider-live-YYYYMMDD-HHMM
```

For a multi-tenant proof, use a matrix file instead of KGF-only environment variables:

```powershell
pnpm run check:vendor-integration:provider-live-canary -- `
  --matrix artifacts/live-war-room/provider-live-canary-matrix.json `
  --run-id provider-live-YYYYMMDD-HHMM
```

Each matrix tenant must supply its own web username/password, service-client cert/key paths, camera/floor/zone ids, and explicit alert/report recipients. The matrix may use `alertEmailRecipientsEnv`, `alertWhatsappRecipientsEnv`, and `reportEmailRecipientsEnv` so recipient lists can come from the operator shell instead of the file. When the vendor sends a short camera id such as `cam-03`, provide `registryCameraId` or `VEYVIZ_PROVIDER_CANARY_REGISTRY_CAMERA_ID` from the topology snapshot when available. If omitted, the canary derives the common registry id form as `<floorId>-<cameraId>`.

Do not pass `service-client-ca.pem` as the HTTPS server trust bundle for `ingest.veyviz.com`. The public ingest host uses the normal public TLS chain. Use `serverCaFile` or `VEYVIZ_PROVIDER_CANARY_SERVER_CA_FILE` only for a private test host with a private server CA.

Plain English: this command logs into the tenant through `https://app.veyviz.com`, configures canary alert/report recipients through normal product APIs, asks `https://ingest.veyviz.com` for a signed alert media upload URL using the service-client certificate, uploads a tiny canary image through the signed URL, posts a canary alert through the external ingest API, and requests a report email. It writes a redacted artifact with the `runId`; it does not print passwords, private keys, signed upload URLs, SMTP secrets, Twilio secrets, or raw recipient values.

This command is intentionally not part of the default non-mutating readiness suite because it creates production canary data and sends real provider messages. Its artifact proves live Veyviz submission only. Strict activation still requires provider-side references for the same `runId`:

- `VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE`: Brevo/SMTP message or log reference.
- `VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE`: Twilio WhatsApp message SID or log reference.
- `VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE`: Brevo/SMTP report email message or log reference.

The forensics mock canary is local and non-mutating. It proves the forensics processor request and callback contract without enabling the real processor or calling the vendor:

- The processor base URL is safe HTTPS.
- `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS` includes the active processor base URL.
- Veyviz submits jobs with `POST /api/forensics/searches`.
- Redirects are refused.
- `X-Veyviz-Tenant-Id` is present.
- Body `tenantId` matches the tenant header.
- `callbackUrl` uses `https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`.
- Bearer token evidence is redacted.
- Approved source hosts are configured.
- `FORENSICS_CALLBACK_CLIENT_ID` is a real registered service-client id, not a placeholder.
- The callback receiver requires a service-client principal and expected callback client id.

The live-safe command is also intentionally non-mutating. It checks:

- Helm release status.
- Required workloads are ready.
- Required workload images match the Helm release manifest, so the gate catches manual image drift from the reproducible Helm path.
- Vendor-critical ConfigMap data matches the Helm release manifest, so webhook allowlists, provider flags, and forensics callback settings cannot silently drift through manual cluster edits.
- `app.veyviz.com` health is good.
- The Settings webhook-policy route exists and is protected.
- The Settings service-client watchlist sync route exists and is protected.
- The Settings service-client topology sync route exists and is protected.
- The Settings alert notification-routing route exists and is protected.
- The Settings report-recipient route exists and is protected.
- Watchlist, topology, and integration webhook allowlists render as `https://kgfaiservices.veyviz.com`.
- Alerts email and Twilio WhatsApp runtime flags are enabled.
- Reports email runtime flag is enabled.
- Alerts and Reports use mounted Secret Manager file env vars for provider secrets.
- Required provider Secret Manager versions exist, without reading secret values.
- Forensics callback route information renders as `https://ingest.veyviz.com/ingest-api/api/forensics/callbacks/search-results`.
- If `FORENSICS_PROCESSOR_ENABLED=true`, the gate also requires a safe HTTPS processor base URL, a matching processor allowlist entry, approved source hosts, a real callback service-client id, a Secret-backed processor bearer token source, and an enabled Secret Manager version for `vevyiz-tenants-premium-cell-forensics-processor-bearer-token`.

Use the strict gate only after the real external canaries have passed and you have evidence references:

```powershell
$env:VEYVIZ_TOPOLOGY_WEBHOOK_MODE = "push" # use "no-push" only if vendor confirms snapshot/delta pull instead of topology webhooks
$env:VEYVIZ_WATCHLIST_WEBHOOK_CANARY_EVIDENCE = "<vendor log URL or ticket>"
$env:VEYVIZ_VENDOR_KGF_CONTRACT_EVIDENCE = "<vendor written confirmation/ticket>"
$env:VEYVIZ_SERVICE_CLIENT_BOOTSTRAP_EVIDENCE = "<bootstrap success log/ticket showing tenant-scoped SAN>"
$env:VEYVIZ_WRONG_TENANT_DENIAL_EVIDENCE = "<400/401/403/404 wrong-tenant denial log/ticket>"
$env:VEYVIZ_TOPOLOGY_WEBHOOK_ENDPOINT_DECISION_EVIDENCE = "<exact topology endpoint or no-push decision ticket>"
$env:VEYVIZ_TOPOLOGY_WEBHOOK_CANARY_EVIDENCE = "<vendor topology delivery log, required only when VEYVIZ_TOPOLOGY_WEBHOOK_MODE=push>"
$env:VEYVIZ_ALERT_EMAIL_CANARY_EVIDENCE = "<Brevo message/log reference>"
$env:VEYVIZ_ALERT_WHATSAPP_CANARY_EVIDENCE = "<Twilio message/log reference>"
$env:VEYVIZ_REPORTS_SMTP_AUTH_PREFLIGHT_EVIDENCE = "<Reports SMTP auth preflight artifact or ticket>"
$env:VEYVIZ_REPORT_EMAIL_CANARY_EVIDENCE = "<Brevo report email reference>"
$env:VEYVIZ_FORENSICS_PROCESSOR_CANARY_EVIDENCE = "<processor task/callback reference>"

pnpm run check:vendor-integration:live-canary
```

Or run the strict consolidated command:

```powershell
pnpm run check:vendor-integration:strict-readiness -- `
  --vendor-return "C:\path\to\vendor-return-checklist.md" `
  --evidence-file artifacts/vendor-live-canary-evidence-YYYYMMDD.json
```

If the evidence was prepared with the generated pack workflow, prefer the folder-level strict command:

```powershell
pnpm run check:vendor-integration:strict-readiness -- `
  --evidence-pack artifacts/vendor-integration/vendor-integration-YYYYMMDD
```

Equivalent environment form:

```powershell
$env:VEYVIZ_VENDOR_EVIDENCE_PACK_DIR = "artifacts/vendor-integration/vendor-integration-YYYYMMDD"
pnpm run check:vendor-integration:strict-readiness
```

Plain English: folder-level strict readiness first validates the evidence pack itself, then uses `veyviz-vendor-corrected-return-template-v1.md` and `vendor-live-canary-evidence.json` from that same folder. This prevents operators from accidentally validating a corrected return from one run with live evidence from another run. `vendor-return-checklist.md` is still present as a compatibility checklist copy, but the normal generated-pack activation path reads the fillable corrected-return template.

For a reviewable/re-runnable production record, prefer an evidence file instead of only shell variables:

```powershell
pnpm run check:vendor-integration:prepare-evidence-pack -- `
  --out artifacts/vendor-integration `
  --run-id YYYYMMDD
```

If the vendor has already returned a checklist, include it so the pack also contains a machine-generated correction review:

```powershell
pnpm run check:vendor-integration:prepare-evidence-pack -- `
  --out artifacts/vendor-integration `
  --run-id YYYYMMDD `
  --vendor-return "C:\Users\rahul\Downloads\ai-owned-api-team-calls.md"
```

If some evidence slots were already accepted in a previous run, prefill already
accepted evidence references into the new pack instead of retyping them. The
input evidence file must contain only short safe refs under `liveCanaryEvidence`
or as top-level keys. Do not use this for raw payloads, screenshots, bearer
tokens, SMTP credentials, Twilio tokens, private keys, or certificate PEMs; the
generator rejects unsafe and placeholder-looking values before writing the pack.

```powershell
pnpm run check:vendor-integration:prepare-evidence-pack -- `
  --out artifacts/vendor-integration `
  --run-id YYYYMMDD `
  --vendor-return "C:\Users\rahul\Downloads\ai-owned-api-team-calls.md" `
  --evidence-file artifacts/vendor-live-canary-evidence-YYYYMMDD.json
```

Plain English: use `--evidence-file` to carry forward already proven refs such
as `serviceClientBootstrap` and `wrongTenantDenied` while leaving missing
vendor/provider slots blank. This does not make the vendor return accepted and
does not replace watchlist, topology, email, WhatsApp, report, or forensics live
proof.

This creates:

```text
artifacts/vendor-integration/vendor-integration-YYYYMMDD/vendor-return-checklist.md
artifacts/vendor-integration/vendor-integration-YYYYMMDD/veyviz-vendor-corrected-return-template-v1.md
artifacts/vendor-integration/vendor-integration-YYYYMMDD/veyviz-service-client-vendor-integration-bible-v1.md
artifacts/vendor-integration/vendor-integration-YYYYMMDD/vendor-live-canary-evidence.json
artifacts/vendor-integration/vendor-integration-YYYYMMDD/vendor-return-review.md      # when --vendor-return is supplied
artifacts/vendor-integration/vendor-integration-YYYYMMDD/README.md
```

Plain English: the generated pack includes the binding vendor Bible, the checklist, the fillable corrected-return template, and the evidence file. Send the whole folder to the vendor so they do not fall back to stale `kgf` or `kgf.veyviz.com` instructions.

Before sending or archiving a generated evidence pack, validate the pack folder itself:

```powershell
pnpm run check:vendor-integration:validate-evidence-pack -- `
  artifacts/vendor-integration/vendor-integration-YYYYMMDD
```

Plain English: this command checks that the pack contains the corrected return checklist, the fillable corrected-return template, the binding vendor Bible, the live canary evidence JSON, and the README. If `vendor-return-review.md` is present, it is validated too. The command also checks that the checklist and template use the current `kgf-studio`, `app.veyviz.com`, and `ingest.veyviz.com` contract values, that the template names the strict evidence variables and JSON keys, that the Bible and README include the live webhook canary instructions, and that no obvious SMTP/Twilio/bearer/private-key material leaked into the pack.

The final activation gate can validate the same folder directly:

```powershell
pnpm run check:vendor-integration:strict-readiness -- `
  --evidence-pack artifacts/vendor-integration/vendor-integration-YYYYMMDD
```

You can also copy the evidence template manually:

```powershell
Copy-Item docs/operations/vevyiz-tenants-vendor-live-canary-evidence.template.json `
  artifacts/vendor-live-canary-evidence-YYYYMMDD.json

# Fill the copied file with ticket IDs, vendor log URLs, Brevo/Twilio message IDs, or callback references.
# The template is intentionally blank. Leaving blanks means missing evidence; replacing them with placeholders still fails strict readiness.
# Do not put tokens, private keys, SMTP credentials, Twilio auth tokens, raw payloads, or full certificate PEMs in this file.
# The live-canary gate rejects obvious placeholders, credential material, PEM, bearer header, raw JSON payload, and oversized evidence strings.

$env:VEYVIZ_TOPOLOGY_WEBHOOK_MODE = "push"

pnpm run check:vendor-integration:live-canary -- `
  --evidence-file artifacts/vendor-live-canary-evidence-YYYYMMDD.json
```

You can also set:

```powershell
$env:VEYVIZ_VENDOR_CANARY_EVIDENCE_FILE = "artifacts/vendor-live-canary-evidence-YYYYMMDD.json"
pnpm run check:vendor-integration:live-canary
```

If both an evidence file and `VEYVIZ_*_CANARY_EVIDENCE` environment variables are present, the environment variable overrides the file for that one run.

Plain meaning:

- `live-safe` proves the Veyviz side is wired and ready to run canaries.
- `live-canary` proves the vendor/provider side actually accepted the corrected contract and received and processed the canaries.
- `VEYVIZ_TOPOLOGY_WEBHOOK_MODE=push` means topology webhook delivery evidence is required.
- `VEYVIZ_TOPOLOGY_WEBHOOK_MODE=no-push` means topology webhook delivery evidence is not required, but the written no-push decision is required and topology must use snapshot/delta pull.
- If `live-safe` passes but `live-canary` is pending, Veyviz is configured but production external delivery is not fully proven yet.

## Acceptance Criteria

Vendor integration production readiness is acceptable only when:

- No real provider credential appears in Git.
- Pasted SMTP/Twilio values have been rotated.
- Terraform Secret Manager versions contain the rotated provider secrets.
- Helm renders `kgfaiservices` allowlists.
- Alerts and Reports pods read provider secrets from mounted files.
- Watchlist and topology sync URLs under `https://kgfaiservices.veyviz.com` save from Settings.
- Out-of-allowlist webhook URLs are rejected.
- `pnpm run check:vendor-return-checklist -- "<returned checklist>"` passes for the vendor response.
- The returned checklist contains concrete short evidence references for contract confirmation, service-client bootstrap, service-client SAN, wrong-tenant denial, watchlist webhook receipt, and topology webhook receipt or no-push decision.
- `pnpm run check:vendor-integration:mock-canary` passes for the signed tenant-scoped webhook request contract.
- `pnpm run check:vendor-integration:webhook-delivery-mock-canary` passes for the receiver-side webhook delivery contract.
- `pnpm run check:vendor-integration:provider-mock-canary` passes for the provider delivery envelope contract.
- `pnpm run check:vendor-integration:forensics-mock-canary` passes for the forensics processor request and callback contract.
- `pnpm run check:vendor-integration:live-safe` passes after deployment.
- Vendor confirms `kgf-studio`, `app.veyviz.com`, and `ingest.veyviz.com` as the current contract values.
- Vendor proves service-client bootstrap created a certificate with a tenant-scoped SAN such as `urn:veyviz:service-client:kgf-studio:<clientId>`.
- Vendor proves the same service-client is denied when it attempts a wrong-tenant read or write.
- Vendor supplies the exact topology webhook URL or written confirmation that topology push is not required.
- Watchlist webhook delivery canary is proven.
- Topology webhook delivery canary is proven when `VEYVIZ_TOPOLOGY_WEBHOOK_MODE=push`; if `no-push`, the written decision and snapshot/delta pull fallback are recorded.
- Alert email and WhatsApp canaries pass.
- Report email canary passes.
- Forensics processor canary passes before processor-backed forensics is called production-ready.
- `pnpm run check:vendor-integration:live-canary` passes when all external canary evidence references are available.
- Final production activation gate: `pnpm run check:vendor-integration:strict-readiness` passes with the corrected vendor return and live evidence file.
- Redis publisher access is either disabled for vendors or proven with tenant-scoped ACLs.
- Tenant isolation gate passes after deployment.
- Load-test validation runs on Docker/k6 before resource sizing decisions.

## Inputs Required From Vendor

Ask the AI/service vendor to return:

- Production webhook base URL.
- Exact watchlist webhook endpoint. Current expected KGF value: `https://kgfaiservices.veyviz.com/api/watchlist/webhook`.
- Exact topology webhook endpoint, or written confirmation that topology push is not required.
- Contract confirmation reference.
- Service-client bootstrap success reference.
- Service-client SAN reference showing `urn:veyviz:service-client:kgf-studio:<clientId>`.
- Wrong-tenant denial reference showing a non-2xx safe rejection such as `400`, `401`, `403`, or `404`, with no cross-tenant data in the response.
- Watchlist webhook receipt reference.
- Topology webhook receipt reference, or no-push decision reference.
- Public TLS certificate chain details for their webhook host.
- Webhook signature verification support.
- Forensics processor endpoint, if they provide forensics processing.
- Forensics callback auth expectations.
- Expected event volume and peak request rate.
- Whether they require Redis publisher access. Default answer should be no.
- Contact email and escalation phone.
- IP ranges, only if they require IP allowlisting on their side.

## Inputs Required From Veyviz Operator

The operator must provide:

- Rotated Brevo SMTP credentials.
- Approved email sender addresses.
- Rotated Twilio SID and auth token.
- Approved Twilio WhatsApp sender.
- Tenant list that should use each vendor integration.
- Service-client capability set for each vendor.
- Confirmation whether forensics processor is enabled for the tenant.
- Confirmation whether Redis publisher access is approved.
