# Veyviz Hub Dashboard - Google Cloud Deployment Guide

> **Legacy/local validation only (not production).** This VM/Compose guide is
> retained for historical reference and isolated validation. The sole
> production path is `vevyiz-tenants` GKE through Cloud Build, Terraform, and
> Helm; use `docs/terraform-helm-product-deployment.md`.

This guide records the former process for deploying Veyviz Hub to a Google
Cloud VM. It includes infrastructure provisioning, environment configuration,
application deployment, and troubleshooting for that legacy profile.

## 1. Prerequisites (Local Machine)

Ensure you have the following tools installed and configured:

1.  **Google Cloud SDK**:
    - Install: [https://cloud.google.com/sdk/docs/install](https://cloud.google.com/sdk/docs/install)
    - Auth: Run `gcloud auth login` and `gcloud config set project <PROJECT_ID>`.
2.  **PowerShell**: Required for running the provided automation scripts.
3.  **Domain Name**: You need a domain (e.g., `hub.veyviz.com`) to point to the VM.

## 2. Infrastructure Provisioning

We use a PowerShell script to automate the creation of the Static IP, Firewall Rules, and the Compute Engine VM.

1.  **Open PowerShell** in the project root:
    ```powershell
    cd d:\AcumenBridge\Repo\Veyviz-app\hub_dashboard
    ```
2.  **Run the Provisioning Script**:

    ```powershell
    ./vm-setup/provision.ps1
    ```

    - _Note_: This script creates a VM named `veyviz-hub-vm` in `asia-south1-a` (default).
    - **Cost Defaults**: The script is tuned for lower baseline cost (`e2-standard-2`, `30GB` disk) and applies billing labels for cost attribution.
    - **Spot Option**: For non-production, set `$ENABLE_SPOT = $true` in `vm-setup/provision.ps1` to reduce compute cost further.
    - **Important**: Note down the **External IP** output by the script.

3.  **Configure DNS**:
    - Go to your DNS provider (e.g., GoDaddy, Cloudflare).
    - Create an **A Record** for the app host (for example `hub`) pointing to the **External IP**.
    - Create an **A Record** for the admin host (for example `idp-admin`) pointing to the same **External IP**.
    - Keep the admin host distinct from the app host.

## 3. Environment Configuration

1.  **Create Production Env File**:
    - Copy `.env.vm.example` to `.env.vm`.

    ```powershell
    cp .env.vm.example .env.vm
    ```

2.  **Edit `.env.vm`**:
    - **`APP_HOST`**: Set to your domain (e.g., `hub.veyviz.com`).
    - **`KEYCLOAK_PUBLIC_HOST`**: Set this to the same value as `APP_HOST` so public browser auth remains on the product host.
    - **`KEYCLOAK_ADMIN_PUBLIC_HOST`**: Set `idp-admin.veyviz.com` and keep it distinct from `APP_HOST`.
    - **`VV_TENANT_MENU_CONFIG_JSON`**: Optional. Use this to enable or hide top-level navigation items and Site Topology tabs per tenant during deployment. Keep the value as valid one-line JSON matching the ids in `.env.vm.example`.
    - **Menu config validation**: Invalid JSON or unknown menu ids in `VV_TENANT_MENU_CONFIG_JSON` are a hard startup failure for `apps/web`, so validate the value before rollout.
    - **`KEYCLOAK_ADMIN_BASIC_AUTH_USER`**: Set the username for the outer Caddy admin gate.
    - **`KEYCLOAK_ADMIN_BASIC_AUTH_HASH`**: Set the bcrypt hash for the outer gate password.
    - **`KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST`**: Set `false` for the current rollout.
    - **`TURN_EXTERNAL_IP`**: Set to the **External IP** from Step 2.
    - **`PROCESSOR_CAMERAS_FILE`**: Leave this at `/run/runtime-config/processor-cameras.json`; `runtime-config-refresher` now generates the primary processor manifest from the camera registry.
    - **`PROCESSOR_CAMERAS_JSON`**: Fallback only. Keep it valid if you need to bypass the generated manifest during debugging.
    - **`INGEST_API_BASE`**: Set this to `https://<app-host>/ingest-api`.
    - **`INGEST_BOOTSTRAP_BASE`**: Set this to `https://<app-host>/ingest-bootstrap`.
    - **`API_BASE_CORE`**: Keep this at `https://api-gateway-core:3443`.
    - **`API_BASE_ALERTS`**: Set this to `https://api-gateway-alerts:3443`.
    - **`API_GATEWAY_BASE`**: Keep this at `https://api-gateway-core:3443`.
    - **`API_GATEWAY_BASE_HEARTBEAT`**: Set this to `https://api-gateway-alerts:3443`.
    - **Split note**: alerts HTTP APIs and heartbeat ingest use `api-gateway-alerts`, while `/ws/alerts` and the rest of core platform traffic stay on `api-gateway-core`.
    - **Important**: do not leave `API_BASE_ALERTS` blank or repoint it at core in a split deployment. The web app now routes alerts traffic to the alerts gateway explicitly so bad config fails fast instead of silently masking the problem.
    - **`SERVICE_CLIENT_CA_COMMON_NAME`**: Leave the default unless you intentionally need a different issuer name.
    - **`SERVICE_CLIENT_CERT_VALIDITY_DAYS`**: Default is `365`.
    - **`SERVICE_CLIENT_BOOTSTRAP_TOKEN_TTL_MINUTES`**: Default is `10`.
    - **`SERVICE_CLIENT_CA_CERT_PEM` / `SERVICE_CLIENT_CA_KEY_PEM`**: Optional override only. In the standard VM profile, `mqtt-pki-init` generates `service-client-ca.crt`, `service-client-ca.key`, and `client-ca-bundle.crt` automatically inside the shared PKI volume.
    - **`WATCHLIST_CHANGE_STREAM`**: Keep the default `watchlist:change:stream` unless you intentionally need a different Redis stream name for watchlist snapshot/delta sync.
    - **`WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS`**: Comma-separated HTTPS base URLs that Hub is allowed to call for signed watchlist webhook push.
    - **`WATCHLIST_SYNC_WEBHOOK_TIMEOUT_MS`**: Default is `5000`.
    - **`FORENSICS_ALLOWED_SOURCE_HOSTS`**: Comma-separated trusted HTTPS hosts allowed for approved URL searches.
    - **`NEXT_PUBLIC_FORENSICS_ALLOWED_SOURCE_HOSTS`**: Optional UI help-text value. Leave blank to inherit from `FORENSICS_ALLOWED_SOURCE_HOSTS` at runtime render time.
    - **`GCS_PROJECT_ID`**: You can leave this blank. `vm-setup/render-runtime-env.sh` now defaults it to `GCP_PROJECT_ID`.
    - **`GCS_*_BUCKET`**: You can leave these blank if you use the standard bucket convention. The runtime renderer defaults them to:
      - `veyviz-hub-<project-id>-alerts`
      - `veyviz-hub-<project-id>-watchlist`
      - `veyviz-hub-<project-id>-recordings`
      - `veyviz-hub-<project-id>-reports`
    - **Secrets**: keep long-lived production secrets in GCP Secret Manager instead of `.env.vm`.
    - **Secret Manager defaults**: keep `GCP_PROJECT_ID=veyviz-phase-3`, `GCP_SECRET_PREFIX=veyviz-prod`, and `TRUSTED_PROXY_DOCKER_CIDR=172.30.0.0/24` unless you intentionally need custom names.

3.  **Create the storage buckets**:
    - `vm-setup/provision.ps1` now calls `vm-setup/create-buckets.ps1` automatically unless you pass `-SKIP_BUCKET_PROVISIONING`.
    - If you need to run bucket creation separately:

    ```powershell
    ./vm-setup/create-buckets.ps1 -PROJECT_ID veyviz-phase-3 -REGION asia-south1
    ```

    This creates or reconciles:
    - `GCS_ALERTS_BUCKET`
    - `GCS_WATCHLIST_BUCKET`
    - `GCS_RECORDINGS_BUCKET`
    - `GCS_REPORTS_BUCKET`

    Each bucket is created with uniform bucket-level access and public access prevention enabled.
    The bucket script also enables `storage.googleapis.com` and `iamcredentials.googleapis.com`, which are required for uploads plus ADC-backed signed URL generation from the VM service account.

4.  **Enable VM access to Secret Manager**:

    ```powershell
    ./vm-setup/configure-secret-manager-access.ps1 -ProjectId veyviz-phase-3 -Zone asia-south1-a -VmName veyviz-hub-vm
    ./vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
    ```

    This provisions the managed production gate secrets for:
    - `INTERNAL_SERVICE_TOKEN`
    - `METRICS_INTERNAL_TOKEN`
    - `KEYCLOAK_ADMIN_PASSWORD`
    - `KEYCLOAK_ADMIN_BASIC_AUTH_HASH`
    - `MEDIA_MTX_PUBLISH_PASS`
    - `MEDIA_MTX_READ_PASS`

## 4. Application Deployment

1.  **Transfer Code to VM**:
    - Run the deployment script to zip, upload, and extract the code.

    ```powershell
    ./vm-setup/deploy-code.ps1
    ```

2.  **Initialize VM (Remote)**:
    - SSH into the VM:

    ```powershell
    gcloud compute ssh veyviz-hub-vm --zone=asia-south1-a
    ```

    - Run the setup script to install Docker and system tools:

    ```bash
    cd ~/veyviz-hub
    chmod +x vm-setup/setup.sh
    ./vm-setup/setup.sh
    ```

    - **CRITICAL**: Type `exit` to logout, then SSH back in. This applies the Docker group membership.

## 5. Final Configuration & Launch

1.  **Pre-flight local validation (recommended before any VM deploy):**

    ```bash
    docker compose -f docker-compose.vm.yml --env-file .env.local.vm up -d --build
    ```

    Use `docs/architecture-refactor-phase-execution.md` for phase smoke checks and then bring down local services before VM work.
    If this rollout needs tenant-specific navigation, set `VV_TENANT_MENU_CONFIG_JSON` in the env file before running the stack.

2.  **Fix Permissions**:
    - Inside the VM, ensure you own the files:

    ```bash
    sudo chown -R $USER:$USER ~/veyviz-hub
    ```

3.  **Launch the Stack**:

    ```bash
    cd ~/veyviz-hub
    ./vm-setup/start-stack.sh
    ```

    This baseline launch includes Loki and Promtail. Centralized logging is part
    of the production profile, not an optional add-on.

    After the stack is up, complete the alert taxonomy rollout for each tenant:
    - run `load-defaults` once for a new tenant to seed missing starter types
    - run the explicit backfill workflow for existing tenants when historical alerts and rollups must split into `Operational` and `Suspicious`
    - review unresolved alert types before applying the backfill so custom taxonomy rows are not changed accidentally

    `start-stack.sh` now performs a low-disk preflight before Docker Compose
    runs. If free space is below `MIN_FREE_MB` (default `4096`), it will run
    `docker builder prune -af` and `docker image prune -af` unless
    `PRUNE_ON_LOW_DISK=0` is set.

    For narrow production rollouts, target only the service you changed:

    ```bash
    cd ~/veyviz-hub
    TARGET_SERVICES="web" ./vm-setup/start-stack.sh
    ```

    The script automatically includes these TLS sidecars when their parent
    service is targeted, which avoids stale `network_mode: service:*` sidecars:
    `web-tls`, `api-gateway-core-tls`, `api-gateway-alerts-tls`,
    `mqtt-bridge-tls`, and `signaling-tls`.
    Targeted runs default to `--no-deps --force-recreate`.

    The current production-sized `live-transcoder` envelope is:
    - memory limit `1536m`
    - `LIVE_TRANSCODER_PRESET=ultrafast`
    - `LIVE_TRANSCODER_THREADS=2`
    - `LIVE_TRANSCODER_CRF=28`
    - `LIVE_TRANSCODER_MAXRATE_KBPS=6000`
    - `LIVE_TRANSCODER_BUFSIZE_KBPS=12000`

    This is the validated setting for multi-camera viewer-HD subsets on the VM.

    The same VM rollout now also provisions the service-client ingest PKI:
    - `/run/device-ca/service-client-ca.crt`
    - `/run/device-ca/service-client-ca.key`
    - `/run/device-ca/client-ca-bundle.crt`

    Caddy trusts `client-ca-bundle.crt` for external machine mTLS, while topology uses `service-client-ca.crt` and `service-client-ca.key` to issue external service-client certificates.

4.  **Keycloak Configuration Fix (Important)**:
    - The default `realm-demo.json` may miss standard OIDC definitions.
    - **Fix**: If you see "invalid_scope" errors, ensure `clientScopes` in `keycloak/realm-demo.json` includes full definitions for `openid`, `profile`, `email`, and `roles`.
    - **Apply Fix**: Update the file locally, run `deploy-code.ps1`, then on the VM:
      ```bash
      # Wipe DB to force re-import
      docker compose -f docker-compose.vm.yml down
      docker volume rm veyviz-hub_keycloak_pg_data
      docker compose -f docker-compose.vm.yml up -d
      ```

## 6. Alert Taxonomy Verification

Before release signoff, verify that alert taxonomy state matches the rollout intent:

1. Open Settings and confirm the taxonomy switcher exposes `Operational` and `Suspicious`.
2. Confirm new types can be added under the selected category and moved between categories deliberately.
3. Confirm the dashboard sidebar and alerts banner both reflect the active category instead of assuming a permanent operational-only set.
4. Confirm audit/log review shows category mutations, `load-defaults`, and backfill activity with tenant and actor context.

## 7. Verification

### Transport and Edge Security Checks

Run these checks from a shell with `APP_HOST` set (for example `hub.veyviz.com`):

```bash
# User-facing route: redirect is expected
curl -sSI "http://$APP_HOST/" | head -n 5

# Machine endpoints: no transparent HTTP->HTTPS redirect
curl -sSI "http://$APP_HOST/web-api/iam/roles" | head -n 5
curl -sSI "http://$APP_HOST/api/healthz" | head -n 5
curl -sSI "http://$APP_HOST/ingest-api/api/media/alerts" | head -n 5
curl -sSI "http://$APP_HOST/ingest-bootstrap/api/service-clients/bootstrap-cert" | head -n 5

# Public Keycloak auth remains on the app host
curl -sSI "https://$APP_HOST/keycloak/realms/demo/.well-known/openid-configuration" | head -n 8

# Public app host must block admin console
curl -sSI "https://$APP_HOST/keycloak/admin/master/console/" | head -n 8

# Dedicated admin host must serve admin console only for allowlisted IPs
curl -sSI "https://$KEYCLOAK_ADMIN_PUBLIC_HOST/" | head -n 8

# TE+CL ambiguity should be rejected
curl -isk "https://$APP_HOST/api/healthz" \
  -H "Transfer-Encoding: chunked" \
  -H "Content-Length: 4" \
  --data-binary "0\r\n\r\n" | head -n 5

# Centralized log services present
docker compose -f docker-compose.vm.yml ps loki promtail

# Split gateway services present
docker compose -f docker-compose.vm.yml ps \
  api-gateway-core api-gateway-core-tls \
  api-gateway-alerts api-gateway-alerts-tls

# V17 media transport proof
node tools/security/asvs/v17-media-transport-proof.mjs \
  --json \
  --out=docs/security/asvs/v5.0.0-L2/evidence/v17-media-transport-proof.json
```

Expected results:

- `/` returns `308` to HTTPS.
- `/web-api/*` and `/api/*` on HTTP return `400` without redirect.
- `/ingest-api/*` and `/ingest-bootstrap/*` on HTTP return `400` without redirect.
- `https://$APP_HOST/keycloak/realms/demo/.well-known/openid-configuration` returns `200`.
- `https://$APP_HOST/keycloak/admin/master/console/` returns `403` or `404`.
- `http://$KEYCLOAK_ADMIN_PUBLIC_HOST/` redirects to HTTPS.
- `https://$KEYCLOAK_ADMIN_PUBLIC_HOST/` redirects to `/keycloak/admin/master/console/`.
- `https://$KEYCLOAK_ADMIN_PUBLIC_HOST/keycloak/admin/master/console/` returns `401` before outer-gate auth and then reaches the Keycloak admin login flow after that gate succeeds.
- TE+CL check returns `400`.
- `loki` and `promtail` are running.
- V17 proof command completes with all implemented checks passing; unresolved SRTP harness blockers are printed for `V17.2.2/2.3/2.4`.

### External validation scripts

Run the production black-box validation from your workstation only, never from the VM:

- extract the validated bundle anywhere and treat its root as `<rahul_tests_dir>`
- Core ingest:
  - `python <rahul_tests_dir>\service_client_bootstrap.py ...`
  - `python <rahul_tests_dir>\service_ingest_e2e.py ...`
  - `python <rahul_tests_dir>\service_ingest_negative.py ...`
- Watchlist:
  - `python <rahul_tests_dir>\watchlist_sync_snapshot_test.py ...`
  - `python <rahul_tests_dir>\watchlist_sync_delta_test.py ...`
  - `python <rahul_tests_dir>\watchlist_webhook_e2e.py ...`
  - `python <rahul_tests_dir>\watchlist_match_ingest_e2e.py ...`
- Product UI:
  - `python <rahul_tests_dir>\external_ingest_ui_verify.py ...`
  - `python <rahul_tests_dir>\forensics_realtime_playwright_test.py ...`
  - `python <rahul_tests_dir>\access_control_catalog_playwright_test.py ...`
  - `python <rahul_tests_dir>\watchlist_access_control_playwright_test.py ...`

Use [external-service-ingest-guide.md](./external-service-ingest-guide.md) as the external-team runbook and [external-service-ingest-spec.md](./external-service-ingest-spec.md) for the machine contract.

### Remaining Infra ASVS Blockers

The controls below remain open until the following architecture changes are
implemented:

1. `V3.5.4`:

- Keep public OIDC endpoints on `APP_HOST`.
- Move only Keycloak admin to `KEYCLOAK_ADMIN_PUBLIC_HOST`.
- Block `/keycloak/admin/*` on `APP_HOST`.
- Keep the outer basic-auth gate on `KEYCLOAK_ADMIN_PUBLIC_HOST`.
- Optionally restrict `KEYCLOAK_ADMIN_PUBLIC_HOST` further with `KEYCLOAK_ADMIN_ALLOWED_IPS`.

2. `V12.3.1` and `V12.3.3`:

- Enable encrypted transport for every cross-container HTTP path (service TLS listeners or mTLS sidecars/service mesh).
- Replace internal `http://` service URLs with `https://` plus CA validation.
- Keep plaintext only for strict in-container loopback health probes (`127.0.0.1`) where no network hop exists.

### Browser

1.  Navigate to `https://hub.veyviz.com`.
2.  The Veyviz login page should load directly over HTTPS (served behind Caddy).
3.  Sign in on that page with your Keycloak-backed credentials configured during deployment (do not use hardcoded defaults).
4.  Check "Live" tab for camera feeds.

### MQTT Connectivity

To verify external devices can connect:

1.  **Firewall Rule**: Ensure GCP firewall allows port 1885 and 9001.

    ```bash
    gcloud compute firewall-rules create allow-mqtt --allow "tcp:1885,tcp:9001" --source-ranges=0.0.0.0/0 --description="Allow MQTT"
    ```

2.  **Test Script**:
    - Run `python check_mqtt_connectivity.py` locally.
    - It should connect to the Broker IP and list topics.

## Troubleshooting

### External service ingest verification

Run these checks after rollout and before onboarding an external publisher:

```bash
# On the VM: confirm the generated service-client CA files exist.
docker compose -f docker-compose.vm.yml exec -T topology-service sh -lc "ls -l /run/device-ca/service-client-ca.crt /run/device-ca/service-client-ca.key /run/device-ca/client-ca-bundle.crt"

# On the VM: confirm Caddy is using the updated config.
docker compose -f docker-compose.vm.yml exec -T caddy sh -lc "grep -n 'ingest-api' /etc/caddy/Caddyfile && grep -n 'client-ca-bundle.crt' /etc/caddy/Caddyfile"
```

For external validation from a laptop, use the Python scripts in the extracted `Rahul_tests` bundle root, referred to below as `<rahul_tests_dir>`:

- `service_client_bootstrap.py`
- `service_ingest_e2e.py`
- `service_ingest_negative.py`

Those scripts are the supported black-box verification path. Do not originate functional ingest traffic from inside the VM or a container.

### Rollback

If this rollout needs to be reverted quickly:

1. Re-deploy the previous repo revision.
2. Restart `caddy`, `api-gateway-core`, `api-gateway-core-tls`, `api-gateway-alerts`, `api-gateway-alerts-tls`, and `topology-service`.
3. Leave the generated service-client CA files in place unless you are intentionally rotating trust. They are inert if the old Caddy and gateway config no longer reference the `ingest-*` routes.

- **Logs**: Check generic logs:
  ```bash
  docker compose -f docker-compose.vm.yml logs -f --tail 100
  ```
- **Specific Service**:
  ```bash
  docker compose -f docker-compose.vm.yml logs -f web
  ```
- **WHEP/WebRTC Errors**:
  - Check `mediamtx` logs for RTSP publisher connection.
  - Check `cloud-processor` logs to see if it's pulling RTSP streams.
  - Ensure `NEXT_PUBLIC_MEDIA_MTX_WHEP_BASE` in `.env.vm` is correct.
