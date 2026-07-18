# GCP VM Deployment Runbook For A New Project And Tenant

> **Legacy/local validation only (not production).** This project-agnostic VM
> runbook is preserved for historical reference and isolated validation. It is
> not an alternative production path. Production is `vevyiz-tenants` GKE via
> Cloud Build, Terraform, and Helm; use
> `docs/terraform-helm-product-deployment.md`.

This is the project-agnostic operator runbook. Use this when the GCP project,
VM, DNS names, and tenant/realm are not the current `<current-product-host>` deployment.

Do not follow `docs/deploy-vm.md` or `docs/deployment-guide.md` as-is for a new
project. They contain old project and domain values.

## Operator And Agent Ground Rules

This runbook is the operator source of truth for a new GCP project and tenant.
If an assistant, Codex session, or future agent helps with this deployment, make
it follow these rules before touching commands or files:

- Read the repo state files first:
  - `context/PROJECT.md`
  - `context/CURRENT_TASK.md`
  - `context/RUNBOOK.md`
  - `context/DECISIONS.md`
- Treat `AGENTS.md` as the canonical repo instruction file that Codex reads
  automatically. It is generated from `AGENTS.human.md`, so do not edit
  `AGENTS.md` directly for stable rule changes.
- Keep changing task state out of `AGENTS.md`. Put task status, blockers, and
  links to long logs in `context/CURRENT_TASK.md`; store long logs in `logs/` or
  `artifacts/`.
- When the operator says `deploy`, `release`, `ship`, `roll out`,
  `smoke test`, or `deploy and test`, use the repo deployment workflow and the
  `deploy-test` skill instead of inventing commands.
- Prefer the narrowest safe rollout. If only one service changed, use
  `TARGET_SERVICES='<service-name>'` instead of restarting the full stack.
- Use explicit project, zone, and VM flags in every live command so the target
  is unambiguous in logs and handoff notes.
- Treat production deployment as high impact. Do not change DNS, traffic,
  Secret Manager contents, VM provisioning, or `.env.vm` unless the operator
  explicitly asks.
- Do not run destructive Docker cleanup, backup restore, or data backfill
  commands unless the operator explicitly asks.
- Wait for service convergence after VM restarts. If auth checks fail
  immediately after restart, inspect for Keycloak/web startup races and rerun
  after the stack is healthy.
- Report exactly what was restarted, which URLs were checked, which
  verification commands ran, and any remaining gaps.

Important for this new-project runbook: repo-level `AGENTS.md` may contain
older default examples such as `<legacy-gcp-project-id>`, `<legacy-gcp-zone>`, and
`<legacy-vm-name>`. For a new tenant/project, the values in section 0 below
override those defaults.

Use this mental model:

- `AGENTS.md`: durable Codex/repo behavior instructions.
- `AGENTS.human.md`: human-edited source used to regenerate `AGENTS.md`.
- `.codex/config.toml` and `.codex/hooks.json`: optional repo-level Codex hook
  wiring.
- This runbook: the actual human deployment procedure for a new project and
  tenant.

## 0. Decide Your Deployment Values

Pick these first and keep them consistent everywhere:

```powershell
$PROJECT_ID="<gcp-project-id>"
$REGION="<gcp-region>"              # example: us-central1
$ZONE="<gcp-zone>"                  # example: us-central1-a
$VM_NAME="<vm-name>"                # example: veyviz-hub-vm
$IP_NAME="<static-ip-name>"         # example: veyviz-hub-ip
$APP_HOST="<product-hostname>"      # example: hub.customer.example
$IDP_ADMIN_HOST="<idp-admin-host>"  # example: idp-admin.customer.example
$ACME_EMAIL="<real-operator-email>"
$SECRET_PREFIX="<secret-prefix>"    # example: veyviz-prod
$TENANT_ID="<tenant-id>"            # also Keycloak realm unless you customize auth differently
$HUB_TAILNET_HOST="<hub-tailnet-host>" # after Tailscale join, example: hub.tailnet-name.ts.net
$HUB_TAILNET_IP="<hub-tailnet-ipv4>"   # after Tailscale join, example: 100.x.y.z
```

Concrete values used for the KGF / Full Screen Cinemas deployment:

```powershell
$PROJECT_ID="<gcp-project-id>"
$REGION="asia-south1"
$ZONE="<gcp-zone>"
$VM_NAME="<vm-name>"
$IP_NAME="<static-ip-name>"
$APP_HOST="<product-hostname>"
$IDP_ADMIN_HOST="<idp-admin-host>"
$ACME_EMAIL="<operator-email>"
$TENANT_ID="<tenant-id>"
$SECRET_PREFIX="<secret-prefix>"
$HUB_TAILNET_HOST="<hub-tailnet-host>"
$HUB_TAILNET_IP="<hub-tailnet-ipv4>"
```

Important:

- `$APP_HOST` and `$IDP_ADMIN_HOST` must be different hostnames.
- `$ACME_EMAIL` must be real. Do not use `admin@example.com`.
- `$TENANT_ID` is not a cosmetic value. It is the Keycloak realm used by login
  and the product tenant id used by access checks.

## 1. Current Documentation Status

No existing document is a complete safe guide for a different GCP project and
different tenant.

Closest current docs:

- `deploy-vm.md`: closest VM deployment doc, but it is still written around the
  current hub profile.
- `docs/hub-veyviz-com-fresh-vm-operator-runbook.md`: accurate for the current
  `<current-product-host>` deployment only.
- `docs/keycloak-admin-host-runbook.md`: useful for understanding the two-layer
  Keycloak admin login, but examples still mention old hosts.

Do not use these as final new-project instructions:

- `docs/deploy-vm.md`: still references old `<legacy-product-host>`,
  `<legacy-gcp-project-id>`, `<legacy-vm-name>`, and `<legacy-gcp-zone>`.
- `docs/deployment-guide.md`: generic, but still contains current-project
  assumptions and incomplete fresh-tenant steps.

Known confusing or wrong areas:

- Conflicting product hosts: `<current-product-host>` vs `<legacy-product-host>`.
- Conflicting projects/zones: current `<older-gcp-project-id>/us-central1-a`
  and old `<legacy-gcp-project-id>/<legacy-gcp-zone>`.
- Some docs say to open Redis publicly. Do not do that. Current compose binds
  Redis to localhost for Tailnet/private forwarding.
- Tenant instructions are incomplete. Most docs assume tenant/realm `demo`.
- Operations Ledger tenant enablement is missing from general deployment docs.
- Keycloak admin docs must distinguish Caddy Basic entry protection from
  Keycloak Bearer-token admin APIs.

## 2. New Tenant Reality Check

Changing `.env.vm` alone is not enough if `$TENANT_ID` is not `demo`.

The checked-in Keycloak import file is:

```text
keycloak/realm-demo.json
```

It contains:

```json
"realm": "demo"
```

`docker-compose.vm.yml` imports that file directly:

```text
./keycloak/realm-demo.json:/opt/keycloak/data/import/realm-demo.json:ro
```

So for a true new tenant/realm, you must do one of these before first Keycloak
startup:

Option A, simplest manual path:

1. Copy `keycloak/realm-demo.json` to a tenant-specific file.
2. Change `"realm": "demo"` to `"realm": "$TENANT_ID"`.
3. Change display names if needed.
4. Update `docker-compose.vm.yml` to mount that new realm file into
   `/opt/keycloak/data/import/`.

Option B, overwrite path:

1. Keep the filename `keycloak/realm-demo.json`.
2. Edit its `"realm"` value to `$TENANT_ID` before deployment.
3. Deploy that changed repo state.

Do not set:

```dotenv
KEYCLOAK_REALM=<new-tenant>
```

while still importing a realm JSON named and configured as `demo`. Login and
token validation will not match.

## 3. Provision GCP Infrastructure

Run from the repo root:

```powershell
gcloud config set project $PROJECT_ID

pwsh -File vm-setup/provision.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -REGION $REGION `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME `
  -IP_NAME $IP_NAME
```

KGF example:

```powershell
vm-setup/provision.ps1 `
  -PROJECT_ID "<gcp-project-id>" `
  -REGION "asia-south1" `
  -ZONE "<gcp-zone>" `
  -VM_NAME "<vm-name>" `
  -IP_NAME "<static-ip-name>"
```

The provision script creates:

- static IP
- firewall rules
- Debian VM
- standard GCS buckets unless skipped

After it prints the VM public IP, create DNS records:

- `$APP_HOST` A record -> VM public IP
- `$IDP_ADMIN_HOST` A record -> same VM public IP

Check DNS before starting Caddy:

```powershell
Resolve-DnsName $APP_HOST -Type A
Resolve-DnsName $IDP_ADMIN_HOST -Type A

gcloud compute instances describe $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --format="value(networkInterfaces[0].accessConfigs[0].natIP)"
```

## 4. Configure Secret Manager

Grant the VM access to Secret Manager:

```powershell
pwsh -File vm-setup/configure-secret-manager-access.ps1 `
  -ProjectId $PROJECT_ID `
  -Zone $ZONE `
  -VmName $VM_NAME
```

KGF example:

```powershell
vm-setup/configure-secret-manager-access.ps1 `
  -ProjectId "<gcp-project-id>" `
  -Zone "<gcp-zone>" `
  -VmName "<vm-name>"
```

Create or rotate managed secrets:

```powershell
pwsh -File vm-setup/initialize-secret-manager.ps1 `
  -ProjectId $PROJECT_ID `
  -SecretPrefix $SECRET_PREFIX `
  -Rotate
```

KGF example for a fresh project:

```powershell
vm-setup/initialize-secret-manager.ps1 `
  -ProjectId "<gcp-project-id>" `
  -SecretPrefix "<secret-prefix>" `
  -Rotate
```

`-Rotate` creates new secret versions. Use it for a fresh project. Omit it only
when preserving existing credentials.

Do not pass a bare trailing `-`. If the intent is to create fresh secret
versions, the flag is `-Rotate`.

The script creates these important secrets:

- `$SECRET_PREFIX-idp-admin-basic-auth-password`
- `$SECRET_PREFIX-idp-admin-basic-auth-hash`
- `$SECRET_PREFIX-loki-basic-auth-password`
- `$SECRET_PREFIX-loki-basic-auth-hash`
- `$SECRET_PREFIX-keycloak-admin-password`
- `$SECRET_PREFIX-keycloak-bridge-client-secret`
- `$SECRET_PREFIX-internal-service-token`
- `$SECRET_PREFIX-metrics-internal-token`
- `$SECRET_PREFIX-redis-password`
- `$SECRET_PREFIX-auth-redis-password`
- `$SECRET_PREFIX-redis-occupancy-writer-password`
- `$SECRET_PREFIX-forensics-db-password`
- `$SECRET_PREFIX-turn-pass`
- `$SECRET_PREFIX-turn-cli-password`
- `$SECRET_PREFIX-mediamtx-read-pass`
- `$SECRET_PREFIX-mediamtx-publish-pass`

Store plaintext operator passwords in your password manager. Do not paste them
into docs or Git.

The bootstrap script does not currently create product login passwords. If you
want to load demo/admin user passwords from Secret Manager, create your own
secrets and map them with `GCP_SECRET_KEYCLOAK_DEMO_ADMIN_PASSWORD`,
`GCP_SECRET_KEYCLOAK_DEMO_VIEWER_PASSWORD`, and
`GCP_SECRET_KEYCLOAK_DEMO_LNPR_DENIED_PASSWORD`, or place those values in
`.env.vm` from your password manager before first bootstrap.

Do not add `GCP_SECRET_KEYCLOAK_DEMO_*` lines unless those secrets already
exist. The runtime renderer fails closed when a named `GCP_SECRET_*` secret is
missing.

If this tenant will push topology/watchlist changes to an external AI service,
also create a webhook signing secret and map it in `.env.vm`:

```powershell
gcloud secrets create "$SECRET_PREFIX-ai-sync-signing-secret" `
  --project=$PROJECT_ID `
  --replication-policy=automatic

$AiSyncSecretFile = Join-Path $env:TEMP "veyviz-ai-sync-signing-secret.txt"
try {
  Set-Content -NoNewline -Path $AiSyncSecretFile -Value "<generated-random-secret>"
  gcloud secrets versions add "$SECRET_PREFIX-ai-sync-signing-secret" `
    --project=$PROJECT_ID `
    --data-file=$AiSyncSecretFile
} finally {
  Remove-Item -Force -ErrorAction SilentlyContinue $AiSyncSecretFile
}
```

Use a generated random value from your password manager. Do not commit it.
When you later configure the AI service-client topology/watchlist sync
subscription, set its signing reference to:

```text
signingSecretRef=env:AI_SYNC_SIGNING_SECRET
```

## 5. Create `.env.vm`

Copy:

```powershell
Copy-Item .env.vm.example .env.vm
```

Then replace values. This block shows tenant-specific replacements and the
important current runtime knobs. It is not the full `.env.vm`; keep the rest of
`.env.vm.example`, but replace every explicit `GCP_SECRET_*` value that still
uses `veyviz-prod-*`.

If you want to rely on `GCP_SECRET_PREFIX` defaults instead, remove explicit
`GCP_SECRET_*` lines. Do not leave stale explicit secret names from another
tenant.

```dotenv
APP_HOST=<APP_HOST>
APP_DOMAIN=<APP_HOST>
KEYCLOAK_PUBLIC_HOST=<APP_HOST>
KEYCLOAK_ADMIN_PUBLIC_HOST=<IDP_ADMIN_HOST>

GCP_PROJECT_ID=<PROJECT_ID>
GCP_SECRET_PREFIX=<SECRET_PREFIX>
HUB_TAILNET_HOST=<HUB_TAILNET_HOST>
HUB_TAILNET_IP=<HUB_TAILNET_IP>
MQTT_SERVER_SAN_DNS=
MQTT_SERVER_SAN_IPS=

ACME_EMAIL=<ACME_EMAIL>

NEXTAUTH_URL=https://<APP_HOST>
NEXT_PUBLIC_API_BASE=https://<APP_HOST>
NEXT_PUBLIC_BRIDGE_HTTP_BASE=https://<APP_HOST>
NEXT_PUBLIC_SIGNALING_BASE=https://<APP_HOST>
NEXT_PUBLIC_SIGNALING_WS=wss://<APP_HOST>/signaling/events
NEXT_PUBLIC_ALERTS_WS=wss://<APP_HOST>/ws/alerts
NEXT_PUBLIC_OCCUPANCY_WS=wss://<APP_HOST>/ws/alerts
NEXT_PUBLIC_SD_WS_BASE=wss://<APP_HOST>
NEXT_PUBLIC_MEDIA_MTX_WHEP_BASE=https://<APP_HOST>/whep
NEXT_PUBLIC_STREAM_DEBUG_OVERLAYS=false
NEXT_PUBLIC_STREAM_REJECT_LOW_INFO_JPEG=true
NEXT_PUBLIC_STREAM_MIN_JPEG_LUMA_STDEV=3.5
NEXT_PUBLIC_SD_H264_TTL_SEC=90
NEXT_PUBLIC_SD_H264_WHEP_MAX_WAIT_MS=3000
NEXT_PUBLIC_STREAM_VISIBLE_THRESHOLD=0.25
NEXT_PUBLIC_STREAM_VISIBILITY_ACTIVATE_DELAY_MS=1000
NEXT_PUBLIC_STREAM_VISIBILITY_RELEASE_GRACE_MS=3000
NEXT_PUBLIC_STREAM_TAB_HIDDEN_RELEASE_GRACE_MS=120000
NEXT_PUBLIC_WHEP_RECOVERY_INITIAL_DELAY_MS=2000
NEXT_PUBLIC_WHEP_RECOVERY_INTERVAL_MS=5000
NEXT_PUBLIC_WHEP_RECOVERY_MAX_INTERVAL_MS=15000
NEXT_PUBLIC_STREAM_POSTER_CAPTURE_INTERVAL_MS=10000
NEXT_PUBLIC_STREAM_POSTER_CACHE_TTL_MS=300000
NEXT_PUBLIC_STREAM_POSTER_CACHE_MAX_WIDTH=640
SD_WS_BASE=wss://mqtt-bridge-tls:4443
MQTT_BRIDGE_INTERNAL_BASE=https://mqtt-bridge-tls:4443
MQTT_BRIDGE_API_BASE=https://mqtt-bridge-tls:4443

NEXT_PUBLIC_KEYCLOAK_BASE_URL=https://<APP_HOST>/keycloak
NEXT_PUBLIC_KEYCLOAK_REALM=<TENANT_ID>
NEXT_PUBLIC_DEFAULT_TENANT=<TENANT_ID>

KEYCLOAK_REALM=<TENANT_ID>
KEYCLOAK_DEFAULT_TENANT=<TENANT_ID>
KEYCLOAK_PUBLIC_BASE_URL=https://<APP_HOST>/keycloak
KEYCLOAK_ISSUER=https://<APP_HOST>/keycloak/realms/<TENANT_ID>
KEYCLOAK_JWKS_URL=https://keycloak:8443/keycloak/realms/<TENANT_ID>/protocol/openid-connect/certs

KEYCLOAK_ADMIN_BASIC_AUTH_USER=<outer-gate-username>
KEYCLOAK_ADMIN_BASIC_AUTH_HASH=__REPLACE_WITH_BCRYPT_HASH__
GCP_SECRET_KEYCLOAK_ADMIN_BASIC_AUTH_HASH=<SECRET_PREFIX>-idp-admin-basic-auth-hash
KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false

KEYCLOAK_BOOTSTRAP_DEMO_USERS=false
KEYCLOAK_DEMO_ADMIN_USERNAME=admin@<TENANT_ID>.local
KEYCLOAK_DEMO_VIEWER_USERNAME=viewer@<TENANT_ID>.local
KEYCLOAK_DEMO_LNPR_DENIED_USERNAME=lnpr-no-access@<TENANT_ID>.local

IAM_CATALOG_GOVERNANCE_TENANT=<TENANT_ID>
IAM_CATALOG_MUTATION_ENABLED=true

CONNECTOR_API_BASE=https://<APP_HOST>/connector-api
CONNECTOR_BOOTSTRAP_BASE=https://<APP_HOST>/connector-bootstrap
INGEST_API_BASE=https://<APP_HOST>/ingest-api
INGEST_BOOTSTRAP_BASE=https://<APP_HOST>/ingest-bootstrap
CORS_ALLOWED_ORIGINS=https://<APP_HOST>
ALERT_SNAPSHOT_ALLOWED_HOSTS=<APP_HOST>

REDIS_MAXMEMORY=512mb
REDIS_MAXMEMORY_POLICY=volatile-lru
REDIS_CONTAINER_MEM_LIMIT=768m
GCP_SECRET_REDIS_PASSWORD=<SECRET_PREFIX>-redis-password
REDIS_STREAM_MAXLEN=20000
REDIS_STREAM_TRIM_EVERY=250
REDIS_TRIM_MAXLEN=20000
REDIS_TRIM_DRY_RUN=true
REDIS_STREAM_WRITER_KEYS=img:stream,analytics:perimeter,analytics:footfall,analytics:lnpr,analytics:stream
AUTH_REDIS_MAXMEMORY=128mb
AUTH_REDIS_MAXMEMORY_POLICY=volatile-lru
AUTH_REDIS_CONTAINER_MEM_LIMIT=192m
GCP_SECRET_AUTH_REDIS_PASSWORD=<SECRET_PREFIX>-auth-redis-password
GCP_SECRET_REDIS_OCCUPANCY_WRITER_PASSWORD=<SECRET_PREFIX>-redis-occupancy-writer-password
GCP_SECRET_INTERNAL_SERVICE_TOKEN=<SECRET_PREFIX>-internal-service-token
GCP_SECRET_FORENSICS_DB_PASSWORD=<SECRET_PREFIX>-forensics-db-password
GCP_SECRET_MEDIA_MTX_READ_PASS=<SECRET_PREFIX>-mediamtx-read-pass
GCP_SECRET_MEDIA_MTX_PUBLISH_PASS=<SECRET_PREFIX>-mediamtx-publish-pass
GCP_SECRET_KEYCLOAK_ADMIN_PASSWORD=<SECRET_PREFIX>-keycloak-admin-password
GCP_SECRET_KEYCLOAK_BRIDGE_CLIENT_SECRET=<SECRET_PREFIX>-keycloak-bridge-client-secret
GCP_SECRET_TURN_PASS=<SECRET_PREFIX>-turn-pass
GCP_SECRET_TURN_CLI_PASSWORD=<SECRET_PREFIX>-turn-cli-password
GCP_SECRET_METRICS_INTERNAL_TOKEN=<SECRET_PREFIX>-metrics-internal-token

WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS=
INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS=
TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS=
AI_SYNC_SIGNING_SECRET=
GCP_SECRET_AI_SYNC_SIGNING_SECRET=<SECRET_PREFIX>-ai-sync-signing-secret

MEDIA_MTX_WHEP_PUBLIC_BASE=https://<APP_HOST>/whep
MEDIA_MTX_WEBRTC_EXTERNAL_HOST=<APP_HOST>
WEBRTC_MEDIA_MODE=turn_only
MEDIA_MTX_WEBRTC_UDP_PORT=8000
MEDIA_MTX_WEBRTC_UDP_HOST_BIND=0.0.0.0
RTSP_PUBLISH_BASE=rtsp://<HUB_TAILNET_HOST>:8554
RTSP_PUBLISH_PUBLIC_BASE=rtsp://<HUB_TAILNET_HOST>:8554
MEDIA_MTX_RTSP_PUBLIC_BASE=rtsp://<HUB_TAILNET_HOST>:8554
FORENSICS_PROCESSOR_CALLBACK_BASE_URL=https://<APP_HOST>

TURN_EXTERNAL_IP=<VM_PUBLIC_IP>
ICE_TURNS=turn:<APP_HOST>:3478?transport=udp,turn:<APP_HOST>:3478?transport=tcp
SD_H264_TRANSCODE_ENABLED=true
SD_H264_TRANSCODE_MODE=demand
LIVE_TRANSCODER_MAX_WORKERS=<VISIBLE_COMPATIBILITY_STREAM_CAP>
SD_H264_MAX_ACTIVE_TRANSCODES=auto
SD_H264_TARGET_FPS=auto
SD_H264_MAX_WIDTH=source
SD_H264_ADMISSION_POLICY=prefer_video_then_snapshot
LIVE_SD_H264_LEASE_MAX_TTL_SEC=180
SD_H264_SOURCE_PATH_TEMPLATE=tenants/{tenantId}/agents/{agentId}/{cameraId}/sd
SD_H264_TARGET_PATH_TEMPLATE=tenants/{tenantId}/agents/{agentId}/{cameraId}/sd_h264
```

If you changed `$SECRET_PREFIX`, every explicit `GCP_SECRET_*` line must point
to the matching new secret name. Do not leave `veyviz-prod-*` names unless that
is your chosen prefix.

Keep direct secret values blank or placeholder-like in `.env.vm` when a matching
`GCP_SECRET_*` line exists. The runtime renderer will fetch the real values from
Secret Manager.

If you use Secret Manager for bootstrap demo users, create those secrets first,
then add:

```dotenv
GCP_SECRET_KEYCLOAK_DEMO_ADMIN_PASSWORD=<SECRET_PREFIX>-keycloak-demo-admin-password
GCP_SECRET_KEYCLOAK_DEMO_VIEWER_PASSWORD=<SECRET_PREFIX>-keycloak-demo-viewer-password
GCP_SECRET_KEYCLOAK_DEMO_LNPR_DENIED_PASSWORD=<SECRET_PREFIX>-keycloak-demo-lnpr-denied-password
```

If you do not create those secrets, keep the `GCP_SECRET_KEYCLOAK_DEMO_*` lines
absent and set `KEYCLOAK_DEMO_*_PASSWORD` directly from your password manager
before running the demo user bootstrap.

## 6. Deploy Code And Env To VM

First deployment needs `.env.vm`:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME `
  -IncludeEnvVm
```

Later code-only deployments should omit `-IncludeEnvVm`.

### Change The Mall Display Name After Deployment

The mall display name comes from `.env.vm`:

```dotenv
NEXT_PUBLIC_MALL_NAME=<new mall display name>
```

If you also need to change the product/brand label, update:

```dotenv
NEXT_PUBLIC_PRODUCT_NAME=<new product display name>
```

This is a web build-time value. It is passed through `docker-compose.vm.yml` as
a web build arg and is inlined into the Next.js frontend bundle during
`next build`. That means changing `.env.vm` is not enough by itself; the `web`
image must be rebuilt.

Operator steps:

1. Edit `.env.vm` locally.
2. Deploy the changed `.env.vm` to the VM.
3. Rebuild and recreate only `web`.
4. Verify the rendered runtime env and the running web container.
5. Hard refresh the browser.

Deploy the env change:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME `
  -IncludeEnvVm
```

Then rebuild only `web`:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && TARGET_SERVICES='web' ./vm-setup/start-stack.sh"
```

Do not use `NO_BUILD=1` for this change. `NO_BUILD=1` would recreate containers
without rebuilding the frontend bundle, so the old mall name could remain in the
browser JavaScript.

`TARGET_SERVICES='web'` is enough. `start-stack.sh` automatically expands it to
the `web` service and its `web-tls` sidecar. Caddy does not need a restart for a
mall-name-only change.

Verify:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "grep '^NEXT_PUBLIC_MALL_NAME=' ~/veyviz-hub/.env.vm.runtime && docker exec veyviz-hub-web-1 printenv NEXT_PUBLIC_MALL_NAME"
```

Then open:

```text
https://<APP_HOST>
```

If the old name still appears after the web rebuild, use an incognito window or
clear the site/service-worker cache and hard refresh.

## 7. Install Runtime Dependencies And Start Stack

Run:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && chmod +x vm-setup/*.sh && ./vm-setup/setup.sh && ./vm-setup/start-stack.sh"
```

`start-stack.sh` renders `.env.vm.runtime` from `.env.vm` plus Secret Manager.
Use this script instead of raw `docker compose up`.

Watch for:

```text
Verified KEYCLOAK_ADMIN_BASIC_AUTH_HASH sourced from Secret Manager secret: ...
Rendered runtime env: .../.env.vm.runtime
```

Important: a successful `start-stack.sh` does not create the first product
users. Normal runtime keeps:

```dotenv
KEYCLOAK_BOOTSTRAP_DEMO_USERS=false
```

During a full compose start you may see these one-shot containers start and
exit:

```text
veyviz-hub-keycloak-demo-user-bootstrap-1
veyviz-hub-demo-access-bootstrap-1
```

That is not enough. If their logs say `disabled`, no tenant users or IAM grants
were created yet. Continue to section 8 before trying product login.

## 8. Bootstrap First Tenant Users And IAM

This step is mandatory once for every fresh tenant. Without it, the app and
Keycloak can be healthy, but login will fail with `user_not_found`.

For first startup only, run the bootstrap jobs against your tenant/realm values.
The scripts still have `demo` in their names, but they read `KEYCLOAK_REALM`
and the `KEYCLOAK_DEMO_*` username/password variables from `.env.vm.runtime`.

Do not permanently set `KEYCLOAK_BOOTSTRAP_DEMO_USERS=true` in `.env.vm` for
normal runtime. Use the one-command `-e KEYCLOAK_BOOTSTRAP_DEMO_USERS=true`
override below.

Run:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime run --rm --no-deps -e KEYCLOAK_BOOTSTRAP_DEMO_USERS=true keycloak-demo-user-bootstrap"

gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime run --rm --no-deps -e KEYCLOAK_BOOTSTRAP_DEMO_USERS=true demo-access-bootstrap"
```

Expected `keycloak-demo-user-bootstrap` output includes lines like:

```text
[keycloak-demo-user-bootstrap] synced client URLs for hub-web to https://<APP_HOST>
[keycloak-demo-user-bootstrap] created user admin@<TENANT_ID>.local
[keycloak-demo-user-bootstrap] updated password for admin@<TENANT_ID>.local
[keycloak-demo-user-bootstrap] assigned realm role admin to admin@<TENANT_ID>.local
```

Existing users are okay; the script is idempotent and may say:

```text
[keycloak-demo-user-bootstrap] user admin@<TENANT_ID>.local already exists
```

Expected `demo-access-bootstrap` output should show IAM/role/binding work and
finish without errors. If either job prints only:

```text
[keycloak-demo-user-bootstrap] disabled
[demo-access-bootstrap] disabled
```

the override did not reach the job and the bootstrap did not run.

Confirm the bootstrap job logs if login is still blocked:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime logs --no-color keycloak-demo-user-bootstrap demo-access-bootstrap"
```

Then keep normal runtime:

```dotenv
KEYCLOAK_BOOTSTRAP_DEMO_USERS=false
IAM_CATALOG_MUTATION_ENABLED=true
IAM_CATALOG_GOVERNANCE_TENANT=<TENANT_ID>
```

If you changed `.env.vm`, redeploy it with `-IncludeEnvVm` and restart the
affected services.

## 9. Configure Tailnet Live Stream Ingest

For production connector streams, do not advertise the public app hostname as
the RTSP ingest endpoint unless the VM intentionally exposes public RTSP. The
standard VM profile binds MediaMTX RTSP to localhost and forwards it over
Tailscale.

Expected Tailnet forwarding on the Hub:

```text
<HUB_TAILNET_HOST>:8554 -> 127.0.0.1:8554
<HUB_TAILNET_HOST>:8883 -> 127.0.0.1:8883
<HUB_TAILNET_HOST>:16379 -> 127.0.0.1:16379
```

Check it on the VM:

```bash
tailscale status
tailscale ip -4
tailscale serve status
```

For KGF, expected values are:

```text
<hub-tailnet-host>
<hub-tailnet-ipv4>
```

### 9.1 Fix The RTSP URLs Advertised To Connectors

If publish tickets are granted but no streams arrive in MediaMTX, check
`.env.vm.runtime`:

```bash
grep -E '^(RTSP_PUBLISH_BASE|RTSP_PUBLISH_PUBLIC_BASE|MEDIA_MTX_RTSP_PUBLIC_BASE)=' ~/veyviz-hub/.env.vm.runtime
```

Wrong for the KGF Tailnet deployment:

```dotenv
RTSP_PUBLISH_BASE=rtsp://<product-hostname>:8554
RTSP_PUBLISH_PUBLIC_BASE=rtsp://<product-hostname>:8554
MEDIA_MTX_RTSP_PUBLIC_BASE=rtsp://<private-rtsp-host>:8554
```

Correct for the KGF Tailnet deployment:

```dotenv
RTSP_PUBLISH_BASE=rtsp://<hub-tailnet-host>:8554
RTSP_PUBLISH_PUBLIC_BASE=rtsp://<hub-tailnet-host>:8554
MEDIA_MTX_RTSP_PUBLIC_BASE=rtsp://<hub-tailnet-host>:8554
```

Generic form:

```dotenv
RTSP_PUBLISH_BASE=rtsp://<HUB_TAILNET_HOST>:8554
RTSP_PUBLISH_PUBLIC_BASE=rtsp://<HUB_TAILNET_HOST>:8554
MEDIA_MTX_RTSP_PUBLIC_BASE=rtsp://<HUB_TAILNET_HOST>:8554
```

After changing `.env.vm`, deploy the env and restart only the API gateways so
new connector publish tickets contain the corrected RTSP base:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME `
  -IncludeEnvVm

gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && ./vm-setup/render-runtime-env.sh .env.vm .env.vm.runtime && NO_BUILD=1 TARGET_SERVICES='api-gateway-core api-gateway-alerts' ./vm-setup/start-stack.sh"
```

Then restart the Pi connector so it fetches fresh publish tickets.

### 9.2 Configure The Connector MQTT URL

The connector should use the Hub Tailnet MQTT endpoint:

```dotenv
MQTT_URI=mqtts://<HUB_TAILNET_HOST>:8883
MQTT_TLS_ENABLED=true
MQTT_MTLS_REQUIRED=true
MQTT_TLS_INSECURE_SKIP_VERIFY=false
```

KGF example:

```dotenv
MQTT_URI=mqtts://<hub-tailnet-host>:8883
MQTT_TLS_INSECURE_SKIP_VERIFY=false
```

The connector also needs its issued device files:

```dotenv
MQTT_TLS_CA_CERT_FILE=/etc/veyviz-connector/device-ca.crt
MQTT_TLS_CLIENT_CERT_FILE=/etc/veyviz-connector/device.crt
MQTT_TLS_CLIENT_KEY_FILE=/etc/veyviz-connector/device.key
```

### 9.3 Verify The Hub MQTT Server Certificate SAN

If the connector reports `mqttConnected=false`, verify the Hub MQTT certificate
from the Pi:

```bash
timeout 10 openssl s_client \
  -connect <HUB_TAILNET_HOST>:8883 \
  -servername <HUB_TAILNET_HOST> \
  -verify_hostname <HUB_TAILNET_HOST> \
  -CAfile /etc/veyviz-connector/device-ca.crt \
  -cert /etc/veyviz-connector/device.crt \
  -key /etc/veyviz-connector/device.key \
  -verify_return_error < /dev/null 2>&1 \
  | grep -E 'CONNECTED|Verification|Verify return code|subject=|issuer=|error|alert|Protocol|Cipher'
```

Expected:

```text
Verify return code: 0 (ok)
```

`-servername` sets the TLS SNI value. `-verify_hostname` is the part that
confirms the server certificate SAN actually matches the Tailnet DNS name.

If verification fails because the broker certificate does not match the Tailnet
hostname, the MQTT server certificate must include:

```text
DNS:<HUB_TAILNET_HOST>
IP:<HUB_TAILNET_IP>
```

KGF values:

```text
DNS:<hub-tailnet-host>
IP:<hub-tailnet-ipv4>
```

Current repo limitation:

- `.env.vm` may set `HUB_TAILNET_HOST` and `HUB_TAILNET_IP`, but the MQTT server
  certificate generator does not currently consume those values.
- `MQTT_SERVER_SAN_DNS` and `MQTT_SERVER_SAN_IPS` are placeholders only in the
  current codebase. Do not rely on them to change the MQTT broker certificate.
- `docker-compose.vm.yml` currently creates `mqtt-server.crt` with only the
  hard-coded SANs `DNS:mqtt`, `DNS:localhost`, `DNS:hub.localtest.me`, and
  `IP:127.0.0.1` when the persistent cert is missing.
- `vm-setup/start-stack.sh` does not currently fail the deploy when the MQTT
  broker certificate is missing the Tailnet SAN.

Production strict MQTT over Tailnet requires a runtime fix before rollout:

- teach `mqtt-pki-init` to include `HUB_TAILNET_HOST` / `HUB_TAILNET_IP` or
  explicit `MQTT_SERVER_SAN_DNS` / `MQTT_SERVER_SAN_IPS`;
- regenerate `mqtt-server.crt` when the existing certificate is missing required
  SANs;
- make `start-stack.sh` verify the expected SANs after MQTT starts.

Until that runtime fix exists, a connector using
`MQTT_TLS_INSECURE_SKIP_VERIFY=false` against `<HUB_TAILNET_HOST>:8883` will
fail hostname verification. Do not mark a new tenant production-ready on strict
MQTT Tailnet transport until the `openssl s_client -verify_hostname` command
above returns `Verify return code: 0 (ok)`.

For KGF, record these values in `.env.vm` for the rest of the runtime, but do
not expect them to change the MQTT broker certificate yet:

```dotenv
HUB_TAILNET_HOST=<hub-tailnet-host>
HUB_TAILNET_IP=<hub-tailnet-ipv4>
MQTT_SERVER_SAN_DNS=
MQTT_SERVER_SAN_IPS=
```

After the runtime SAN fix lands, deploy the env/code change from your local
workstation. Use `-IncludeEnvVm` when `.env.vm` was changed:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME `
  -IncludeEnvVm
```

On the VM, restart MQTT and the MQTT clients so `mqtt-pki-init` can regenerate
the broker cert and the clients reconnect with the updated broker certificate:

```bash
cd ~/veyviz-hub
./vm-setup/render-runtime-env.sh .env.vm .env.vm.runtime
NO_BUILD=1 TARGET_SERVICES='mqtt mqtt-bridge signaling cloud-processor' ./vm-setup/start-stack.sh
```

Then rerun the Pi `openssl s_client` check. After the connector restarts, check
the broker session list:

```bash
docker exec veyviz-hub-mqtt-1 /vernemq/bin/vmq-admin session show
```

Expected: the connector device user, for example `rpi-studio`, appears online.

### 9.4 Configure SD Ticket Bridge URL

SD camera preview in the browser has two separate parts:

- RTSP publish from the connector into MediaMTX.
- A short-lived SD websocket ticket issued through the MQTT bridge.

If MediaMTX shows ready camera paths but the product still does not show
streams, check the SD websocket ticket path:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker logs veyviz-hub-api-gateway-core-1 --tail 200 2>&1 | grep -Ei 'failed to issue sd ticket|/api/ws/ticket' | tail -40"
```

If you see `failed to issue sd ticket`, verify the API gateway can reach the
MQTT bridge TLS sidecar:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-api-gateway-core-1 sh -lc 'wget -S -O- --no-check-certificate https://mqtt-bridge-tls:4443/healthz 2>&1 | head -40'"
```

Expected: HTTP `200 OK`. The internal bridge URL must be:

```dotenv
SD_WS_BASE=wss://mqtt-bridge-tls:4443
MQTT_BRIDGE_INTERNAL_BASE=https://mqtt-bridge-tls:4443
MQTT_BRIDGE_API_BASE=https://mqtt-bridge-tls:4443
```

Do not use:

```dotenv
SD_WS_BASE=wss://mqtt-bridge:4443
MQTT_BRIDGE_INTERNAL_BASE=https://mqtt-bridge:4443
MQTT_BRIDGE_API_BASE=https://mqtt-bridge:4443
```

In this Compose file, the TLS proxy is a separate service named
`mqtt-bridge-tls`; it does not share the `mqtt-bridge` network namespace. That
means `https://mqtt-bridge:4443` refuses connections and SD ticket issuance
returns `502`.

Current repo behavior: `vm-setup/render-runtime-env.sh` also normalizes those
legacy bad values to the `mqtt-bridge-tls` service when rendering
`.env.vm.runtime`. That means an older `.env.vm` with the old bridge host no
longer silently breaks the next VM deploy.

After changing these values in `.env.vm`, redeploy the env file and rebuild the
API gateway so the updated bridge allowlist/code and runtime env are active:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME `
  -IncludeEnvVm

gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && TARGET_SERVICES='api-gateway-core' ./vm-setup/start-stack.sh"
```

Confirm the running container has the corrected value:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-api-gateway-core-1 printenv MQTT_BRIDGE_API_BASE"
```

Expected:

```text
https://mqtt-bridge-tls:4443
```

### 9.4.1 Fix `SD connecting` With MediaMTX Ready Paths

If the live page shows cameras stuck at `SD connecting`, but MediaMTX already
shows ready SD paths, the connector is publishing video and the remaining
problem is the MQTT control path.

Check MediaMTX:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-api-gateway-core-1 sh -lc 'wget -qO- --no-check-certificate https://mediamtx:9997/v3/paths/list'"
```

Good: `itemCount` is greater than `0`, and the expected
`agents/<agentId>/<cameraId>/sd` paths are `ready:true`.

Then check the MQTT bridge logs:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker logs veyviz-hub-mqtt-bridge-1 --tail 300 2>&1 | grep -Ei 'fallback_demand_publish_failed|Not authorized|/ws/sd' | tail -80"
```

Also check the bridge readiness endpoint. A container can be running while the
MQTT wildcard subscriptions failed during startup; in that state the browser can
open `/ws/sd`, but no fallback frames or camera state will arrive.

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-mqtt-bridge-1 wget -qO- http://127.0.0.1:4000/healthz"
```

Good:

```json
{ "ok": true, "mqttConnected": true, "mqttSubscriptionsReady": true, "redisReady": true }
```

If `mqttSubscriptionsReady` is `false`, rebuild/restart `mqtt-bridge` after
deploying the current repo. Do not use `NO_BUILD=1` when the bridge code changed.
The bridge health check intentionally fails until Redis, MQTT, and the wildcard
subscriptions are all ready.

If you see:

```text
fallback_demand_publish_failed ... Publish error: Not authorized
```

the generated VerneMQ ACL is missing the SD preview demand permissions. The
browser can ask for SD preview, but the Hub bridge must be allowed to publish
the request to:

```text
agents/<agentId>/cameras/<cameraId>/sd/fallback-demand
```

The cloud processor must also be allowed to read the same request. Otherwise the
bridge can ring the bell, but the process that creates JPEG fallback frames
cannot hear it.

Also verify the generated `/vernemq/etc/vmq.acl` has no blank lines between
entries. VerneMQ's file ACL parser is picky; a file that visually contains the
right lines can still fail with `no_matching_hook_found` if blank separators
break parsing.

The repo fix belongs in the runtime-config refresher ACL generator. If the
processor is online but does not subscribe to fallback demand, also check the
cloud processor MQTT connect path. With MQTT v5, Paho can report the successful
connect reason as `Success` instead of numeric `0`; the processor must treat
that as success and still subscribe to:

```text
agents/+/cameras/+/sd/fallback-demand
```

After those fixes are deployed, do the rollout in two steps. First build/restart
the services that write the ACL or contain processor code:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME

gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && TARGET_SERVICES='runtime-config-refresher cloud-processor' ./vm-setup/start-stack.sh"
```

Then restart the broker and MQTT clients without rebuilding, so VerneMQ loads
the already-regenerated ACL file at startup:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && NO_BUILD=1 TARGET_SERVICES='mqtt mqtt-bridge cloud-processor' ./vm-setup/start-stack.sh"
```

After restart, confirm the generated ACL contains:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-mqtt-1 cat /vernemq/etc/vmq.acl | grep -E 'fallback-demand|proc/state'"
```

Expected lines include:

```text
topic write agents/+/cameras/+/sd/fallback-demand
topic read agents/+/cameras/+/sd/fallback-demand
topic read agents/+/cameras/+/proc/state
```

Also confirm the processor actually subscribed. The processor code subscribes
to `agents/+/cameras/+/sd/fallback-demand` and then filters to the generated
camera manifest. If the ACL only contains exact per-camera demand topics, the
processor can appear online but receive no demand, so the bridge will show
active fallback demand while `mqtt_frames_total` stays `0`.

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker logs veyviz-hub-cloud-processor-1 --since=5m 2>&1 | grep -E 'subscribed to agents/.*/sd/fallback-demand|fallback demand subscribe failed' | tail -40"
```

Good: the logs include `subscribed to agents/+/cameras/+/sd/fallback-demand`.
With MQTT v5, a successful Paho connect can be reported as `Success` instead of
numeric `0`; the processor must treat both as success and subscribe.

Then reload the live page. The bridge log should no longer show
`fallback_demand_publish_failed`, and the live cards should move past
`SD connecting`.

Final proof that fallback frames are flowing:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-mqtt-bridge-1 sh -lc 'wget -qO- http://127.0.0.1:4000/metrics | grep -E \"mqtt_frames_total|ws_frames_sent_total|mqtt_state_total|sd_fallback_demand\"'"
```

Good: `mqtt_frames_total` and `ws_frames_sent_total` increase while the live page
is open. `mqtt_state_total` should also increase; that is what feeds camera
health state.

### 9.5 Fix Browser WebRTC Playback Config

RTSP/MQTT gets the stream into the Hub. Browser playback also needs MediaMTX
WebRTC config to advertise the correct public app host and current public IP.

Do not hand-edit the static repo-root `mediamtx.yml` for a tenant deploy. The VM
startup script renders the active file from `.env.vm.runtime`:

```text
runtime/generated/mediamtx.yml
```

`docker-compose.vm.yml` mounts that generated file through
`MEDIA_MTX_CONFIG_FILE`, which defaults to:

```dotenv
MEDIA_MTX_CONFIG_FILE=./runtime/generated/mediamtx.yml
```

In the generated file, do not leave old hosts such as:

```yaml
webrtcAllowOrigin: 'https://<current-product-host>'
webrtcAdditionalHosts:
  - '<old-vm-public-ip>'
  - '<current-product-host>'
```

KGF values:

```yaml
webrtcAllowOrigin: 'https://<product-hostname>'
webrtcAdditionalHosts:
  - '127.0.0.1'
  - 'hub.localtest.me'
  - '<vm-public-ip>'
  - '<product-hostname>'
```

For KGF, the values come from `.env.vm` / Secret Manager render inputs such as:

```dotenv
APP_HOST=<product-hostname>
APP_DOMAIN=<product-hostname>
TURN_EXTERNAL_IP=<vm-public-ip>
MEDIA_MTX_WEBRTC_ADDITIONAL_HOSTS=<vm-public-ip>
```

Choose the WebRTC media exposure mode explicitly:

```dotenv
WEBRTC_MEDIA_MODE=turn_only
```

Allowed values:

```text
turn_only
direct_udp
hybrid
```

Use `turn_only` as the enterprise default. In `turn_only`, the base Compose
file does not publish MediaMTX UDP `8000`, and the generated MediaMTX config
sets `webrtcLocalUDPAddress` to an empty value. Browser media is expected to go
through TURN.

Use `direct_udp` only when you intentionally want browsers to connect directly
to MediaMTX on UDP `8000`. Use `hybrid` when both TURN and direct UDP are
allowed. For `direct_udp` and `hybrid`, `start-stack.sh` automatically adds the
repo override:

```text
docker-compose.vm.direct-udp.yml
```

That override publishes:

```dotenv
MEDIA_MTX_WEBRTC_UDP_HOST_BIND=0.0.0.0
MEDIA_MTX_WEBRTC_UDP_PORT=8000
```

Human meaning:

- `turn_only`: no public MediaMTX UDP listener. Safer exposure. More TURN load.
- `direct_udp`: public UDP media listener. Lower relay load. More internet
  surface.
- `hybrid`: both are available. Useful while proving TURN, but do not leave it
  undocumented.

Render and verify before restarting MediaMTX:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME

gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && ./vm-setup/render-runtime-env.sh .env.vm .env.vm.runtime && python3 vm-setup/render-mediamtx-config.py .env.vm.runtime runtime/generated/mediamtx.yml && grep -E 'webrtcAllowOrigin|<product-hostname>|<vm-public-ip>|<current-product-host>|<legacy-product-host>|<old-vm-public-ip>' runtime/generated/mediamtx.yml || true"
```

Good: the grep shows `<product-hostname>` and `<vm-public-ip>`, and does not show
`<current-product-host>`, `<legacy-product-host>`, or `<old-vm-public-ip>`.

Then restart only MediaMTX unless Caddy host routing also changed:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && NO_BUILD=1 TARGET_SERVICES='mediamtx' ./vm-setup/start-stack.sh"
```

Security note for UDP `8000`: if `WEBRTC_MEDIA_MODE=direct_udp` or `hybrid`,
anyone on the internet can send packets to that UDP port. That does not give
them a normal app login, WHEP ticket, or decrypted stream, but it is still a
public listener that can be probed or flooded. For ASVS L2, keep the mode
intentional, documented, monitored, and firewall-controlled. Use `turn_only`
when the customer wants the stricter exposure posture.

### 9.6 Confirm Streams Are Actually Present

Run from an SSH shell on the VM:

```bash
docker exec veyviz-hub-api-gateway-core-1 node -e "require('https').get({hostname:'mediamtx',port:9997,path:'/v3/paths/list',rejectUnauthorized:false},r=>r.pipe(process.stdout)).on('error',e=>{console.error(e);process.exit(1)})"
```

Bad:

```json
{ "itemCount": 0, "pageCount": 0, "items": [] }
```

Good: `itemCount` is greater than `0`, and the expected camera paths are listed.

### 9.7 Browser Codec Decision

Do not assume "Edge/Chrome supports H265" means this exact browser instance
offers H265 in WebRTC SDP. Check the browser offer or MediaMTX logs.

Known KGF evidence:

```text
MediaMTX path track: H265
Chrome WHEP: 201, framesDecoded > 0
Edge original H265 WHEP: not offered/usable in this run
Edge compatibility WHEP: 201 on `sd_h264`, framesDecoded > 0
Edge SDP offer: no H265 rtpmap lines
```

That means the browser is not suitable for original SD H265 WHEP. This is not
a connector publish failure. Product playback must use this order:

1. If the SD source is already H264, use original SD WHEP.
2. If the SD source is H265 and the browser proves H265 WebRTC decode, use
   original SD H265 WHEP.
3. If the SD source is H265 and the browser cannot decode it, request
   demand-driven `sd_h264` and use `agents/<agent>/<camera>/sd_h264` WHEP.
4. Use MQTT JPEG / last good image only as emergency backup.

The demand-driven `sd_h264` path is controlled by:

```dotenv
NEXT_PUBLIC_SD_H264_WHEP_MAX_WAIT_MS=3000
NEXT_PUBLIC_STREAM_VISIBLE_THRESHOLD=0.25
NEXT_PUBLIC_STREAM_VISIBILITY_ACTIVATE_DELAY_MS=1000
NEXT_PUBLIC_STREAM_VISIBILITY_RELEASE_GRACE_MS=3000
NEXT_PUBLIC_STREAM_TAB_HIDDEN_RELEASE_GRACE_MS=120000
NEXT_PUBLIC_WHEP_RECOVERY_INITIAL_DELAY_MS=2000
NEXT_PUBLIC_WHEP_RECOVERY_INTERVAL_MS=5000
NEXT_PUBLIC_WHEP_RECOVERY_MAX_INTERVAL_MS=15000
NEXT_PUBLIC_STREAM_POSTER_CAPTURE_INTERVAL_MS=10000
NEXT_PUBLIC_STREAM_POSTER_CACHE_TTL_MS=300000
NEXT_PUBLIC_STREAM_POSTER_CACHE_MAX_WIDTH=640
SD_H264_TRANSCODE_ENABLED=true
SD_H264_TRANSCODE_MODE=demand
LIVE_TRANSCODER_MAX_WORKERS=<VISIBLE_COMPATIBILITY_STREAM_CAP>
SD_H264_MAX_ACTIVE_TRANSCODES=auto
SD_H264_TARGET_FPS=auto
SD_H264_MAX_WIDTH=source
SD_H264_ADMISSION_POLICY=prefer_video_then_snapshot
LIVE_SD_H264_LEASE_MAX_TTL_SEC=180
SD_H264_SOURCE_PATH_TEMPLATE=tenants/{tenantId}/agents/{agentId}/{cameraId}/sd
SD_H264_TARGET_PATH_TEMPLATE=tenants/{tenantId}/agents/{agentId}/{cameraId}/sd_h264
```

The frontend requests an SD H264 lease only when a visible card needs it. It
does not transcode all cameras. Multiple users watching the same camera share
the same `sd_h264` output. When no viewer keeps the lease alive, the live
transcoder stops that worker.

The live transcoder must not block every cold `sd_h264` start on sequential
`ffprobe` calls. The API gateway's internal
`/api/internal/live-transcoder/ready-sources` response includes MediaMTX
`tracksByPath`, and the live transcoder uses that track hint to decide:

- `H265` / `HEVC` source track -> start an H264 transcode worker.
- `H264` source track -> still run `ffprobe` before passthrough, because the
  track name alone does not prove browser-safe profile/pixel format.
- Unknown track -> fall back to `ffprobe`.

This is a permanent code path, not a VM one-off. In logs, the fast path looks
like:

```json
{
  "event": "live_transcoder_worker_start",
  "codecName": "hevc",
  "pixFmt": "track_hint",
  "transcode": true
}
```

Visibility demand means:

- Start WHEP, SD H264 leases, JPEG fallback, and recovery polling only for
  cards that are visible, focused, fullscreen, or explicitly selected.
- A normal grid card becomes active when at least 25% of it is in the viewport.
- Activation waits 1 second to avoid accidental scroll starts.
- Release waits 3 seconds so fast scrolling does not start/stop streams
  repeatedly.
- Offscreen cards release SD H264 leases and JPEG fallback demand.
- HD leases are created only when the user selects HD/fullscreen/focused view
  for that camera.

`NEXT_PUBLIC_SD_H264_WHEP_MAX_WAIT_MS=3000` is the normal compatibility
startup budget. If `sd_h264` is still warming after roughly 2-3 seconds, the
UI keeps the last good image or temporary MQTT JPEG backup visible while
lightweight WHEP recovery continues. When original SD WHEP or `sd_h264` WHEP
becomes playable again, the card should upgrade back automatically without
requiring a browser refresh.

`NEXT_PUBLIC_STREAM_TAB_HIDDEN_RELEASE_GRACE_MS=120000` keeps an already-visible
camera alive briefly when the operator switches browser tabs. Scrolling a card
offscreen still releases demand after `NEXT_PUBLIC_STREAM_VISIBILITY_RELEASE_GRACE_MS=3000`.
`NEXT_PUBLIC_STREAM_POSTER_CACHE_TTL_MS=300000` keeps the latest decoded frame
in browser session storage for reload/tab-return startup, so the operator sees
a recent image instead of a black panel while WHEP reconnects.

If only code changed, deploy the repo without `.env.vm` and restart only the
services involved:

```powershell
powershell -File vm-setup/deploy-code.ps1 `
  -PROJECT_ID $PROJECT_ID `
  -ZONE $ZONE `
  -VM_NAME $VM_NAME

gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && TARGET_SERVICES='web web-tls api-gateway-core api-gateway-core-tls live-transcoder' ./vm-setup/start-stack.sh"
```

Use `-IncludeEnvVm` only when the operator intentionally changed `.env.vm`.
Add `mediamtx` to `TARGET_SERVICES` only when `WEBRTC_MEDIA_MODE`,
`MEDIA_MTX_WEBRTC_*`, `ICE_TURNS`, or host/IP values changed.

Capacity is not unlimited. `SD_H264_MAX_ACTIVE_TRANSCODES=auto` follows
`LIVE_TRANSCODER_MAX_WORKERS`, which is the deployment profile cap. For a
six-camera tenant where Edge users must see all six visible cards at once, set
`LIVE_TRANSCODER_MAX_WORKERS=6` or set `SD_H264_MAX_ACTIVE_TRANSCODES=6`
explicitly. For larger tenants, size this value from the number of simultaneous
visible compatibility streams the VM is meant to carry, then size the VM for
that load. Prefer configuring the Pi/NVR SD substream as H264 when possible.

Normal product UI must stay non-technical:

```dotenv
NEXT_PUBLIC_STREAM_DEBUG_OVERLAYS=false
```

With debug overlays off, users should not see labels such as `JPEG fallback`,
codec names, fps, kbps, or transcode path. They should see video, a clean
startup spinner, or the last good frame. Normal live cards should not show
`Waiting for video` / `Waiting for stream` text.

Set this only for engineering/admin diagnosis:

```dotenv
NEXT_PUBLIC_STREAM_DEBUG_OVERLAYS=true
```

JPEG backup must not overwrite a good frame with gray/blank garbage. Keep:

```dotenv
NEXT_PUBLIC_STREAM_REJECT_LOW_INFO_JPEG=true
NEXT_PUBLIC_STREAM_MIN_JPEG_LUMA_STDEV=3.5
```

If gray fallback frames appear, inspect cloud-processor logs and metrics; do
not treat gray JPEG as an acceptable normal playback mode.

#### 9.7.1 Prove Demand-Driven Playback

Use this proof after deploy. The counts must follow what is visible on screen,
not the total number of registered cameras.

Check active SD H264 lease keys:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command 'docker exec veyviz-hub-redis-1 sh -lc "redis-cli --tls --cacert /run/internal-http-pki/internal-http-ca.crt -a \"$REDIS_PASSWORD\" --scan --pattern \"live:sd-h264:camera:*\""'
```

Check MediaMTX paths:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-api-gateway-core-1 sh -lc 'wget -qO- --no-check-certificate https://mediamtx:9997/v3/paths/list'"
```

Expected:

- Chrome or another browser that proves H265 WebRTC decode uses original
  `agents/<agent>/<camera>/sd` WHEP and should not create `sd_h264` leases.
- Edge or another browser that cannot decode the H265 WebRTC offer creates
  `sd_h264` leases only for visible H265 camera cards.
- Scrolling down releases old visible-card demand after the grace period and
  starts demand for newly visible cards.
- Closing the browser or route releases demand. A hard browser close may rely
  on the lease TTL, so wait up to `LIVE_SD_H264_LEASE_MAX_TTL_SEC` before
  declaring a leaked lease.

Check HD demand separately:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command 'docker exec veyviz-hub-redis-1 sh -lc "redis-cli --tls --cacert /run/internal-http-pki/internal-http-ca.crt -a \"$REDIS_PASSWORD\" --scan --pattern \"live:viewer-hd:camera:*\""'
```

Expected:

- Selecting HD for one camera creates one HD lease and one live-transcoder
  worker for that camera.
- Switching away from HD, leaving fullscreen/focus, route change, or lease TTL
  releases that HD worker.
- HD failure must fall back visually without breaking SD demand.

Check fallback is only backup:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-mqtt-bridge-1 sh -lc 'wget -qO- http://127.0.0.1:4000/metrics | grep -E \"sd_fallback_demand|mqtt_frames_total|ws_frames_sent_total\"'"
```

Expected:

- MQTT JPEG demand appears only while a visible card temporarily needs backup.
- WHEP recovery keeps trying while the card remains visible.
- Once WHEP is playable again, the card upgrades out of JPEG backup.
- For a browser that needs `sd_h264`, first-time cold start can still take a
  few seconds because FFmpeg must start and MediaMTX must publish the derived
  path. A production CCTV-grade deployment should prefer H264 SD substreams
  from the Pi/NVR when immediate first-frame startup is required. The Hub
  compatibility transcode is the fallback path for H265-only sources and
  browsers that cannot decode H265.

### 9.8 Remove Stale Demo Inventory

If the live page shows a camera such as `edappally_home/home-cam` as
`SD unavailable`, first confirm whether MediaMTX has a matching path:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "docker exec veyviz-hub-api-gateway-core-1 sh -lc 'wget -qO- --no-check-certificate https://mediamtx:9997/v3/paths/list'"
```

If MediaMTX has no path for that camera and the current connector session is
only the expected tenant connector, the camera is not currently publishing a
playable SD stream to this Hub.

Do not confuse these two states:

- Camera health/online state: comes from connector node heartbeat/state. This
  answers "is the connector reporting the camera alive?"
- Playback readiness: comes from MediaMTX paths and browser playback. This
  answers "can this browser show a stream right now?"

The dashboard can show `6/6` cameras online because the connector reports six
cameras healthy, while one camera can still be `Waiting for video` because its
MediaMTX SD path is absent or not browser-playable.

If the camera is real, fix connector mapping/publish for that camera. If the
camera is stale demo data, clean or migrate the tenant inventory. Do not make
camera health depend on stream readiness; they are different product signals.

The top-bar warning `site(s) need registration` means cameras exist whose
`site` value is not present in the registered site list. It will keep appearing
until the site registry and camera inventory agree, or the stale demo cameras
are removed.

### 9.9 Provision The Linux Connector

Use this section after the Hub is deployed, the Hub Tailnet host is known, and
the app has generated a connector enrollment package for the target device and
cameras.

The Linux connector does not send full video over MQTT. It pulls local camera
RTSP, publishes RTSP to Hub MediaMTX with scoped publish tickets, and uses MQTT
only for control, policy, status, and browser-incompatible SD fallback metadata.

Canonical stream names:

- `sd`: always-on baseline stream published by the connector.
- `hd_source`: temporary viewer/live-view HD upstream published by the
  connector.
- `hd_hevc`: browser-facing HD output produced by the Hub live transcoder from
  `hd_source`.
- `hd_ai`: durable AI/external RTSP stream published by the connector.

Do not use `hd_ai` for frontend playback. Do not use `hd_source` as final
browser playback. Do not use MQTT as full video transport.

#### 9.6.1 Files The Operator Must Have

On the connector machine, copy these files before starting:

```text
/home/pi/linux-arm64-0.1.0.tar.gz
/home/pi/enrollment-package.json
/etc/veyviz-connector/cameras.json
```

For an x86_64 Linux machine, use the AMD64 archive instead:

```text
linux-amd64-0.1.0.tar.gz
```

The package archive should come from the current Linux connector bundle build,
not from an older manually patched directory. If the logs ever show this error,
the connector package is stale and must be replaced with a current bundle:

```text
NameError: name 'hd_ai_stats' is not defined
```

The enrollment package must be generated by the target Hub tenant. It contains
the device id, bootstrap endpoint, publish-ticket endpoint, MQTT URI, CA
material, and `mappedCameras`.

Check the enrollment package without requiring `jq`:

```bash
python3 - <<'PY'
import json
p='/home/pi/enrollment-package.json'
d=json.load(open(p))
print('deviceId:', d.get('deviceId'))
print('mqttUri:', d.get('mqttUri'))
print('bootstrapEndpoint:', d.get('bootstrapEndpoint'))
print('publishTicketEndpoint:', d.get('publishTicketEndpoint'))
print('mappedCameras:')
for c in d.get('mappedCameras', []):
    print(' ', c.get('agentId'), c.get('cameraId'))
PY
```

For KGF, the MQTT URI should be:

```text
mqtts://<hub-tailnet-host>:8883
```

#### 9.6.2 Match `cameras.json` To Hub-Mapped Cameras

Every `mappedCameras[]` entry in `enrollment-package.json` must exist in
`cameras.json` as the same `(agent_id, id)` pair.

Check the local camera file:

```bash
python3 - <<'PY'
import json
d=json.load(open('/etc/veyviz-connector/cameras.json'))
for c in d.get('cameras', []):
    print(c.get('agent_id'), c.get('id'), c.get('sd_url'), c.get('hd_url', ''))
PY
```

If the enrollment package contains:

```json
{
  "cameraId": "demo_feed_01",
  "agentId": "demo_agent_01"
}
```

but `cameras.json` contains:

```json
{
  "id": "Dubbing-cam",
  "agent_id": "full_screen_cinemas_ground"
}
```

validation will fail with:

```text
ValueError: Missing mapped camera entries: demo_feed_01/demo_agent_01
```

Fix either the Hub enrollment mapping or `/etc/veyviz-connector/cameras.json`.
Do not edit the device certificate files to work around this.

RTSP source port notes:

- Port `554` is the normal NVR/camera RTSP source port.
- Port `8554` is the Hub/MediaMTX RTSP publish/listen port.
- The connector camera `sd_url` and `hd_url` can use any reachable RTSP URL.
  Local test feeds such as `rtsp://localhost:8554/live/demo` are valid only if
  that local RTSP server is actually serving those paths.

#### 9.6.3 Clean A Previously Used Connector Machine

Use this when the RPi or Linux machine was enrolled to an older Hub, old tenant,
old Tailnet, or old connector build. This preserves only `cameras.json`.

Run on the connector machine:

```bash
set -e

test -f /home/pi/linux-arm64-0.1.0.tar.gz
test -f /home/pi/enrollment-package.json
test -f /etc/veyviz-connector/cameras.json

sudo mkdir -p /tmp/veyviz-preserve
sudo cp /etc/veyviz-connector/cameras.json /tmp/veyviz-preserve/cameras.json

sudo systemctl disable --now veyviz-connector-maintenance.timer || true
sudo systemctl stop veyviz-connector-maintenance.service || true
sudo systemctl disable --now veyviz-connector-enterprise.service || true

sudo rm -rf /opt/veyviz-connector
sudo rm -rf /var/lib/veyviz-connector
sudo rm -rf /var/log/veyviz-connector
sudo rm -rf /etc/veyviz-connector

sudo rm -f /etc/systemd/system/veyviz-connector-enterprise.service
sudo rm -f /etc/systemd/system/veyviz-connector-maintenance.service
sudo rm -f /etc/systemd/system/veyviz-connector-maintenance.timer

sudo deluser --system veyviz 2>/dev/null || true
sudo delgroup --system veyviz 2>/dev/null || true
sudo systemctl daemon-reload
```

If SSH disconnects during Tailscale reset or cleanup, reconnect by the current
Tailnet IP or by the LAN IP. Do not assume the old Tailnet DNS name still works
until `tailscale status` is healthy again.

#### 9.6.4 Install The Connector Package

Run on RPi ARM64:

```bash
set -e

rm -rf /tmp/veyviz-install
mkdir -p /tmp/veyviz-install

tar -xzf /home/pi/linux-arm64-0.1.0.tar.gz -C /tmp/veyviz-install

sudo mkdir -p /opt/veyviz-connector /etc/veyviz-connector

sudo rsync -a /tmp/veyviz-install/linux-arm64/opt/veyviz-connector/ /opt/veyviz-connector/
sudo rsync -a /tmp/veyviz-install/linux-arm64/etc/veyviz-connector/ /etc/veyviz-connector/

sudo cp /tmp/veyviz-preserve/cameras.json /etc/veyviz-connector/cameras.json
sudo cp /home/pi/enrollment-package.json /etc/veyviz-connector/enrollment-package.json
sudo cp /etc/veyviz-connector/server.env.example /etc/veyviz-connector/server.env
```

For AMD64, replace the archive and extracted directory names:

```bash
tar -xzf /home/pi/linux-amd64-0.1.0.tar.gz -C /tmp/veyviz-install
sudo rsync -a /tmp/veyviz-install/linux-amd64/opt/veyviz-connector/ /opt/veyviz-connector/
sudo rsync -a /tmp/veyviz-install/linux-amd64/etc/veyviz-connector/ /etc/veyviz-connector/
```

If this fails:

```text
cp: cannot stat '/home/pi/enrollment-package.json': No such file or directory
```

copy a real enrollment package to `/home/pi/enrollment-package.json` and rerun
the install copy block. Do not proceed with only
`enrollment-package.json.example`.

#### 9.6.5 Configure Connector Runtime

Edit `/etc/veyviz-connector/server.env`:

```bash
sudo nano /etc/veyviz-connector/server.env
```

Required KGF values:

```dotenv
MQTT_URI=mqtts://<hub-tailnet-host>:8883
MQTT_TLS_ENABLED=true
MQTT_TLS_INSECURE_SKIP_VERIFY=false
RTSP_TRANSPORT=tcp
SD_TRANSCODE=false
HD_TRANSCODE=false
CONNECTOR_FORWARDER_RESTART_JITTER_SEC=10
TS_AUTHKEY_FILE=/etc/veyviz-connector/secrets/tailscale-authkey
TS_EXTRA_ARGS=
TAILSCALE_HOSTNAME=<connector-hostname>
```

Important:

- `SD_TRANSCODE=false` is intentional for Pi 3 B+ class hardware. A Pi 3 B+
  should not transcode four or five SD streams in software. Use H.264 camera
  substreams when possible, or let the Hub/UI use JPEG preview fallback for
  browser-incompatible H.265 SD.
- Leave `TS_EXTRA_ARGS=` blank when using a tagged auth key. Passing
  `--advertise-tags=tag:veyviz-connector` can fail unless Tailnet ACL
  `tagOwners` explicitly permits the caller to advertise that tag.

Create the Tailscale auth key file:

```bash
sudo mkdir -p /etc/veyviz-connector/secrets
sudo nano /etc/veyviz-connector/secrets/tailscale-authkey
sudo chmod 600 /etc/veyviz-connector/secrets/tailscale-authkey
```

Paste only the auth key into that file. It should look like:

```text
tskey-auth-...
```

Do not paste quotes, comments, or spaces.

Verify the file without printing the secret:

```bash
sudo python3 - <<'PY'
from pathlib import Path
p=Path('/etc/veyviz-connector/secrets/tailscale-authkey')
s=p.read_text()
t=s.strip()
print('chars:', len(t))
print('starts_with_tskey_auth:', t.startswith('tskey-auth-'))
print('has_carriage_return:', '\r' in s)
print('line_count:', len(s.splitlines()))
PY
```

Expected:

```text
starts_with_tskey_auth: True
has_carriage_return: False
line_count: 1
```

#### 9.6.6 Join Tailscale

Prefer a tagged auth key created in the correct Tailnet with the exact tag:

```text
tag:veyviz-connector
```

Then join without `--advertise-tags`:

```bash
AUTHKEY="$(sudo tr -d '\r\n ' < /etc/veyviz-connector/secrets/tailscale-authkey)"
sudo tailscale up --reset \
  --auth-key="$AUTHKEY" \
  --hostname=<connector-hostname> \
  --accept-dns=true
```

Check Tailnet and MagicDNS:

```bash
tailscale status
tailscale ip -4
getent hosts <hub-tailnet-host>
tailscale ping <hub-tailnet-host>
```

If `tailscale status` says:

```text
Logged out.
```

the connector is not joined even if `tailscale ip -4` still prints an old
address. Recreate a fresh auth key in the correct Tailnet and rerun
`tailscale up`.

If this command fails:

```text
backend error: requested tags [tag:veyviz-connector] are invalid or not permitted
```

the problem is Tailnet tag permission, not the connector package. Use the
tagged auth key without `--advertise-tags`, or fix Tailnet ACL `tagOwners` so
the caller may advertise `tag:veyviz-connector`.

If DNS still fails and `/etc/resolv.conf` only has LAN DNS servers, for example:

```text
nameserver 192.168.1.1
```

then Tailscale DNS is not active. Re-run `tailscale up --reset ... --accept-dns=true`
and confirm `tailscale status` is no longer logged out.

#### 9.6.7 Enroll, Validate, And Start

Install dependencies and systemd units:

```bash
cd /opt/veyviz-connector
sudo bash ./install.sh
```

If the connector user or directories were recreated manually, repair ownership:

```bash
sudo chown -R veyviz:veyviz /etc/veyviz-connector
sudo chown -R veyviz:veyviz /var/lib/veyviz-connector
sudo chown -R veyviz:veyviz /var/log/veyviz-connector
```

The ownership repair fixes this startup failure:

```text
PermissionError: [Errno 13] Permission denied: '/var/lib/veyviz-connector/.tailscale-ready'
```

Enroll and validate:

```bash
sudo -u veyviz env \
  CONNECTOR_CONFIG_DIR=/etc/veyviz-connector \
  CONNECTOR_STATE_DIR=/var/lib/veyviz-connector \
  CONNECTOR_LOG_DIR=/var/log/veyviz-connector \
  /opt/veyviz-connector/.venv/bin/python /opt/veyviz-connector/main.py enroll

sudo bash /opt/veyviz-connector/validate.sh
```

Start services:

```bash
sudo systemctl enable --now veyviz-connector-enterprise.service
sudo systemctl enable --now veyviz-connector-maintenance.timer
sleep 15
sudo systemctl is-active veyviz-connector-enterprise.service
```

Expected:

```text
active
```

#### 9.6.8 Confirm Connector Health

Use `print-status`; it redacts operational details better than broad process
listing. Avoid pasting full RTSP URLs, tokens, device private keys, or bootstrap
tokens into tickets or chat.

```bash
sudo -u veyviz env \
  CONNECTOR_CONFIG_DIR=/etc/veyviz-connector \
  CONNECTOR_STATE_DIR=/var/lib/veyviz-connector \
  CONNECTOR_LOG_DIR=/var/log/veyviz-connector \
  /opt/veyviz-connector/.venv/bin/python /opt/veyviz-connector/main.py print-status > /tmp/veyviz-status.json

python3 - <<'PY'
import json
d=json.load(open('/tmp/veyviz-status.json'))
print('overallStatus:', d.get('overallStatus'))
print('tailscaleState:', d.get('tailscaleState'))
print('bootstrapState:', d.get('bootstrapState'))
print('mqttConnected:', d.get('mqttConnected'))
print('controlPlaneStatus:', d.get('controlPlaneStatus'))
print('publishTicketStatus:', d.get('publishTicketStatus'))
print('videoPublishingStatus:', d.get('videoPublishingStatus'))
print('streamingCount:', d.get('streamingCount'))
for c in d.get('cameras', []):
    r=c.get('streamRuntime', {})
    print(c.get('cameraId'), 'sd=', r.get('sdRunning'), 'hd_ai=', r.get('aiHdRunning'), 'viewer_hd=', r.get('viewerHdRunning'))
PY
```

Healthy control-plane and video output looks like:

```text
tailscaleState: joined
bootstrapState: completed
mqttConnected: True
controlPlaneStatus: connected
publishTicketStatus: granted
videoPublishingStatus: streaming
streamingCount: greater than 0
```

The status may be degraded while streams are still publishing. For example:

```text
overallStatus: degraded
mqttConnected: False
controlPlaneStatus: mqtt_disconnected
videoPublishingStatus: streaming
streamingCount: 5
```

This means SD video is reaching MediaMTX, but the connector cannot receive MQTT
control/policy messages. Viewer HD clicks will not reach the connector until
MQTT is connected.

Check focused logs:

```bash
sudo journalctl -u veyviz-connector-enterprise.service -n 300 --no-pager \
  | grep -E 'mqtt_connected|mqtt_disconnected|state_publish_success|publish_ticket_granted|publish_ticket_unavailable|publish_ticket_endpoint_error|forwarder_spawn|forwarder_error|codec_probe_complete'
```

Expected publish evidence:

```text
publish_ticket_granted ... variant sd
forwarder_spawn ... sd-<camera>
state_publish_success ...
```

If publish-ticket API is down, logs show:

```text
publish_ticket_endpoint_error ... statusCode 503
publish_ticket_unavailable
forwarder_error ... publish_ticket_unavailable
```

That is a Hub/API availability issue. The connector should keep retrying with
staggered jitter.

#### 9.6.9 Validate SD Codec And Browser Fallback Metadata

For H.265/HEVC SD streams, direct browser playback may not be possible. The
connector should report enough metadata for the Hub/UI to choose direct WHEP or
JPEG preview fallback.

Check one camera in status:

```bash
python3 - <<'PY'
import json
d=json.load(open('/tmp/veyviz-status.json'))
for c in d.get('cameras', []):
    sd=c.get('sd', {})
    print(c.get('cameraId'), sd.get('codec'), sd.get('browserPlayable'), sd.get('fallbackRecommended'), sd.get('codecLastError'))
PY
```

Expected for H.265 SD:

```text
hevc False mqtt_jpeg
```

A codec probe log looks like:

```text
codec_probe_complete ... "codec": "hevc", "browserPlayable": false, "fallbackRecommended": "mqtt_jpeg"
```

#### 9.6.10 Validate Viewer HD

In one SSH session, watch HD control logs:

```bash
sudo journalctl -u veyviz-connector-enterprise.service -f \
  | grep -E 'viewer_hd_control_received|viewer_hd_forwarder_spawn|viewer_hd_forwarder_stopped|publish_ticket_granted|forwarder_spawn|forwarder_error'
```

In the web app, click HD/live view for a camera.

Expected connector-side sequence:

```text
viewer_hd_control_received ... hdForward true
publish_ticket_granted ... variant hd_source
forwarder_spawn ... hd_source-<camera>
viewer_hd_forwarder_spawn ...
```

When the viewer closes or TTL expires, expected behavior is:

```text
viewer_hd_forwarder_stopped ... reason control_update
```

TTL expiry or viewer stop must stop only `hd_source`. It must not stop durable
`hd_ai`.

If the web app click does not produce `viewer_hd_control_received`, the issue is
MQTT delivery from Hub to connector, not ffmpeg HD publishing.

If `viewer_hd_control_received` and `hd_source` spawn successfully but the
browser still does not show HD, debug the Hub `hd_source -> hd_hevc -> WHEP`
path.

#### 9.6.11 MQTT Disconnected While SD Is Streaming

This was the main KGF connector failure mode after SD started publishing:

```text
videoPublishingStatus: streaming
streamingCount: 5
mqttConnected: False
controlPlaneStatus: mqtt_disconnected
```

Run these checks on the connector:

```bash
grep -E '^(MQTT_URI|MQTT_TLS_ENABLED|MQTT_TLS_INSECURE_SKIP_VERIFY|TS_EXTRA_ARGS|TAILSCALE_HOSTNAME)=' /etc/veyviz-connector/server.env

tailscale status
tailscale ip -4
getent hosts <hub-tailnet-host>

timeout 5 bash -c '</dev/tcp/<hub-tailnet-host>/8883' \
  && echo MQTT_TCP_OK \
  || echo MQTT_TCP_FAIL
```

Then check strict MQTT mTLS:

```bash
timeout 10 openssl s_client \
  -connect <hub-tailnet-host>:8883 \
  -servername <hub-tailnet-host> \
  -verify_hostname <hub-tailnet-host> \
  -CAfile /etc/veyviz-connector/device-ca.crt \
  -cert /etc/veyviz-connector/device.crt \
  -key /etc/veyviz-connector/device.key \
  -verify_return_error < /dev/null 2>&1 \
  | grep -E 'CONNECTED|Verification|Verify return code|subject=|issuer=|error|alert|Protocol|Cipher'
```

Interpretation:

- `MQTT_TCP_FAIL`: Tailnet, firewall, Tailscale serve, or Hub port issue.
- Hostname/certificate verification failure: Hub MQTT server certificate is
  missing `DNS:<hub-tailnet-host>`.
- `Verify return code: 0 (ok)` but connector remains disconnected: Hub MQTT
  broker/bridge is rejecting the client certificate or MQTT topic ACL.

Handoff to the Hub team in that last case:

```text
Connector is enrolled and publish-ticket grants are working.
SD RTSP streams are publishing to MediaMTX.
Problem is only MQTT control plane: connector reports mqttConnected=false, so viewer HD controls do not reach connector.

Please check mqtt-bridge/mqtt-bridge-tls/Vernemq logs for client-cert auth failure, client allowlist rejection, or topic ACL rejection.

agentId: full_screen_cinemas_ground
cameraIds:
- Dubbing-cam
- Reception-cam
- Refresh-area-cam
- Studio-entrance-cam
- Gate-cam-01

Connector needs:
publish: agents/full_screen_cinemas_ground/cameras/+/state
subscribe: agents/full_screen_cinemas_ground/cameras/+/control
subscribe: agents/full_screen_cinemas_ground/cameras/+/policy
publish: agents/full_screen_cinemas_ground/cameras/+/control/ack

MQTT endpoint:
mqtts://<hub-tailnet-host>:8883
TLS server cert must include DNS:<hub-tailnet-host>.
Connector uses device.crt/device.key mTLS.
```

## 10. Enable Operations Ledger For The Tenant

Operations Ledger needs both permissions and tenant settings.

Permissions come from `demo-access-bootstrap`. Tenant module settings are a DB
record. The current general docs miss this.

Run the repo-owned tenant enablement script through `mongosh` inside the Mongo
container:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime exec -T -e TENANT_ID=$TENANT_ID mongo mongosh --tls --tlsCAFile /run/internal-http-pki/internal-http-ca.crt veyviz --quiet < vm-setup/enable-operations-ledger.mongosh.js"
```

Optional environment:

```text
OPERATIONS_LEDGER_ENABLED=true
OPERATIONS_LEDGER_ENABLED_SITE_IDS=site-a,site-b
OPERATIONS_LEDGER_RULE_PACKS=petrol_pump_cash_office,studio_room_booking
OPERATIONS_LEDGER_IDENTITY_ENABLED=false
OPERATIONS_LEDGER_REPORTS_ENABLED=true
OPERATIONS_LEDGER_UPDATED_BY=tenant-bootstrap
```

Leaving `OPERATIONS_LEDGER_ENABLED_SITE_IDS` empty enables the ledger for every
site in that tenant. Leaving `OPERATIONS_LEDGER_RULE_PACKS` empty enables the
standard Veyviz rule packs.

## 11. Verify Edge And Auth

Runtime smoke:

```powershell
$env:RUNTIME_BASE_URL="https://$APP_HOST"
$env:RUNTIME_GATEWAY_HEALTH_URL="https://$APP_HOST/api/healthz"
$env:RUNTIME_LOGIN_URL="https://$APP_HOST/login"
node tools/quality/runtime-slo-security-check.mjs
```

Public OIDC:

```powershell
curl.exe -k -s -o NUL -w "%{http_code}" "https://$APP_HOST/keycloak/realms/$TENANT_ID/.well-known/openid-configuration"
```

Expected: `200`.

Public app must block Keycloak admin:

```powershell
curl.exe -k -s -o NUL -w "%{http_code}" "https://$APP_HOST/keycloak/admin/master/console/"
```

Expected: `403` or `404`.

Dedicated admin host outer gate:

```powershell
curl.exe -k -s -o NUL -w "%{http_code}" "https://$IDP_ADMIN_HOST/keycloak/admin/master/console/"
```

Expected: `401`.

With correct outer gate credentials:

```powershell
$GatePass = gcloud secrets versions access latest `
  --secret="$SECRET_PREFIX-idp-admin-basic-auth-password" `
  --project=$PROJECT_ID

curl.exe -k -s -o NUL -w "%{http_code}" `
  -u "<outer-gate-username>:$GatePass" `
  "https://$IDP_ADMIN_HOST/keycloak/admin/master/console/"
```

Expected: `200`.

## 12. Verify Product Login

Use the tenant admin username you configured:

```text
admin@<TENANT_ID>.local
```

Password comes from:

```powershell
gcloud secrets versions access latest `
  --secret="$SECRET_PREFIX-keycloak-demo-admin-password" `
  --project=$PROJECT_ID
```

Do not use `admin/admin123!`. That is not the product login.

If the login page says the username or password is invalid, check Keycloak logs
before rotating anything:

```powershell
gcloud compute ssh $VM_NAME `
  --project=$PROJECT_ID `
  --zone=$ZONE `
  --command "cd ~/veyviz-hub && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime logs --no-color --tail=200 keycloak | grep -Ei 'LOGIN_ERROR|user_not_found|invalid_user_credentials'"
```

Interpretation:

- `error="user_not_found"` for `admin@<TENANT_ID>.local` means section 8 did
  not create the user. Run both bootstrap jobs from section 8.
- `error="invalid_user_credentials"` means the user exists but the password you
  used does not match the Secret Manager value.
- A successful Keycloak login followed by an app access error usually means the
  Keycloak user exists but `demo-access-bootstrap` did not complete the Veyviz
  IAM grants.

Run Playwright with tenant-specific values:

```powershell
$env:E2E_WEB_NO_SERVER="1"
$env:E2E_WEB_BASE_URL="https://$APP_HOST"
$env:E2E_IGNORE_HTTPS_ERRORS="1"
$env:E2E_DEFAULT_TENANT=$TENANT_ID
$env:E2E_PROD_ADMIN_USERNAME="admin@$TENANT_ID.local"
$env:E2E_PROD_ADMIN_PASSWORD="<admin password from Secret Manager>"
$env:E2E_PROD_VIEWER_USERNAME="viewer@$TENANT_ID.local"
$env:E2E_PROD_VIEWER_PASSWORD="<viewer password from Secret Manager>"

pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-forensics.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-admin-product-matrix.spec.ts --project=chromium
```

## 13. Troubleshooting

TLS fails on first launch:

- Check DNS for `$APP_HOST` and `$IDP_ADMIN_HOST`.
- Check `ACME_EMAIL`.
- It must not be `example.com`.

Caddy admin login loops after Keycloak login:

- Caddy Basic Auth is intercepting Keycloak Bearer-token admin APIs.
- Browser entry paths may be Basic-protected.
- Admin API calls with `Authorization: Bearer ...` must pass through to
  Keycloak.

Product login fails:

- Confirm realm exists: `https://$APP_HOST/keycloak/realms/$TENANT_ID/.well-known/openid-configuration`
- Confirm section 8 ran. `start-stack.sh` alone is not enough for first tenant
  users.
- Confirm `KEYCLOAK_REALM`, `NEXT_PUBLIC_KEYCLOAK_REALM`,
  `NEXT_PUBLIC_DEFAULT_TENANT`, `KEYCLOAK_ISSUER`, and realm import file all use
  the same tenant id.
- Confirm product username is email-style.
- Check Keycloak logs:
  - `user_not_found` means the Keycloak user was not bootstrapped.
  - `invalid_user_credentials` means the user exists and the password is wrong.
- Check bootstrap logs. If they say `disabled`, rerun section 8 with
  `-e KEYCLOAK_BOOTSTRAP_DEMO_USERS=true`.

Operations Ledger tab missing:

- Admin role lacks `operations.ledger.read`, or IAM bootstrap did not run.

Operations Ledger API returns "not enabled":

- Tenant settings were not seeded in `operations_ledger_settings`.

Permission mutation disabled:

- Check `.env.vm.runtime` has:
  - `IAM_CATALOG_MUTATION_ENABLED=true`
  - `IAM_CATALOG_GOVERNANCE_TENANT=<TENANT_ID>`

Secret Manager values not used:

- Check `.env.vm` has correct `GCP_SECRET_*` names for your `$SECRET_PREFIX`.
- Check start output says the Keycloak admin basic-auth hash came from Secret
  Manager.
- Check auth Redis has its own secret mapping:
  `GCP_SECRET_AUTH_REDIS_PASSWORD=<SECRET_PREFIX>-auth-redis-password`.
- Check `.env.vm.runtime` points web sessions at `redis-auth`, not telemetry
  Redis:
  `AUTH_REDIS_URL=rediss://:<redacted>@redis-auth:6379/0`.
