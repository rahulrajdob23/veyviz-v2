# VM Deployment (Docker Compose)

> **Legacy/local validation only (not production).** This VM/Compose guide is
> retained for historical reference and isolated validation. The sole
> production path is `vevyiz-tenants` GKE through Cloud Build, Terraform, and
> Helm; use `docs/terraform-helm-product-deployment.md`.

This guide replaces the Kubernetes ingress with a single VM running all services
in Docker. A Caddy reverse proxy routes traffic by path so the public experience
matches the old ingress.

## 1) Prepare DNS + firewall

1. Use the existing MediaMTX/Redis VM public IP.
2. For the current production deployment in GCP project `veyviz-phase-3`, point `app.veyviz.com` to that IP (A record).
3. If you keep `hub.veyviz.com` as an internal or staging alias, do not use it as the public host for the live environment unless you intentionally want a separate profile.
4. Add `idp-admin.veyviz.com` as an A record pointing to the same IP as `app.veyviz.com`.
5. Open these ports on the VM firewall:
   - HTTP/HTTPS: `80`, `443`
   - MediaMTX playback only: `8888/tcp`, `8889/tcp`, `8000/udp`
   - TURN: `3478/tcp`, `3478/udp`, `49160-49200/udp`
   - Optional (if agents connect to MQTT directly): `1885/tcp`, `9001/tcp`
   - Do not open Redis publicly. Bind it to `127.0.0.1` and expose it only over Tailscale on `16379/tcp`.
6. Keep RTSP ingest `8554/tcp` private by default.
   - The committed VM Compose already binds MediaMTX to `127.0.0.1`.
   - If agents publish over Tailscale or site-to-site VPN, do not open `8554` publicly.
   - If AI services need direct RTSP reads, expose `8554` only over Tailscale or another private network path and set `MEDIA_MTX_RTSP_PUBLIC_BASE` to that private hostname.
   - Open `8554` publicly only for temporary direct-ingest testing.

Keycloak admin hostname note:

- Recommended production model: use a dedicated public hostname such as `idp-admin.veyviz.com` for Keycloak admin.
- Keep the admin host separate from `APP_HOST`.
- Caddy serves that host with normal public TLS and an outer basic-auth gate before the Keycloak login page.
- Keep `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false` for the current rollout.
- If you later have stable office or VPN egress IPs, set `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=true` and provide explicit CIDRs in `KEYCLOAK_ADMIN_ALLOWED_IPS`.

## 2) Configure environment

1. Copy `.env.vm.example` to `.env.vm`.
   - Treat `.env.vm` as an operator-local file.
   - Do not commit it to Git.
   - Keep long-lived secrets in Secret Manager instead of writing them into `.env.vm`.
2. Update:
   - For the live `veyviz-hub-vm-b` rollout, set `APP_HOST=app.veyviz.com`.
   - `KEYCLOAK_PUBLIC_HOST=<same as APP_HOST>`.
   - `KEYCLOAK_ADMIN_PUBLIC_HOST=idp-admin.veyviz.com` (must be different from `APP_HOST`).
   - `KEYCLOAK_ADMIN_BASIC_AUTH_USER=<gate username>`.
   - `KEYCLOAK_ADMIN_BASIC_AUTH_HASH=<bcrypt hash for the outer gate password>`.
   - `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false`.
   - `TURN_EXTERNAL_IP` with the VM public IP.
   - Non-secret config only.
   - Keep `GCP_PROJECT_ID=veyviz-phase-3`, `GCP_SECRET_PREFIX=veyviz-prod`, and
     `TRUSTED_PROXY_DOCKER_CIDR=172.30.0.0/24` unless you intentionally need
     different production names or network ranges.
   - Optional: set `VV_TENANT_MENU_CONFIG_JSON` to a one-line JSON string when a deployment needs tenant-specific top-level menu or Site Topology tab visibility.
   - If you need custom secret names, set the corresponding `GCP_SECRET_*`
     variables in `.env.vm`.
     - Example: `GCP_SECRET_FORENSICS_PROCESSOR_BEARER_TOKEN=<your-secret-name>`
       when the external forensics processor requires bearer auth.
   - `NEXT_PUBLIC_*` URLs to `https://app.veyviz.com`.
   - Keep the split gateway envs aligned with the VM compose aliases:
     - `API_BASE_CORE=https://api-gateway-core:3443`
     - `API_BASE_ALERTS=https://api-gateway-alerts:3443`
     - `API_GATEWAY_BASE=https://api-gateway-core:3443`
     - `API_GATEWAY_BASE_HEARTBEAT=https://api-gateway-alerts:3443`
   - Alerts HTTP APIs are split to `api-gateway-alerts`, but realtime `/ws/alerts` still stays on `api-gateway-core`.
   - Do not point `API_BASE_ALERTS` at core as a shortcut. The web BFF now treats alerts as a dedicated upstream and should fail clearly if the alerts gateway env is wrong instead of silently proxying alerts traffic through core.
   - For external AI occupancy publishers over Tailscale, keep `REDIS_TAILNET_BIND_PORT=16379`, `REDIS_STREAM_MAXLEN=20000`, `REDIS_STREAM_TRIM_EVERY=250`, `OCCUPANCY_PERSIST_RAW_EVENTS=false`, and set `REDIS_OCCUPANCY_WRITER_USERNAME` plus `REDIS_OCCUPANCY_WRITER_PASSWORD` unless you intentionally need a different rollout profile.
   - Baseline Redis sizing: keep telemetry Redis at `REDIS_MAXMEMORY=512mb` with container `mem_limit: 768m`. This is a ballpark for five documented telemetry streams (`img:stream`, `analytics:perimeter`, `analytics:footfall`, `analytics:lnpr`, `analytics:stream`) at `MAXLEN ~ 20000`, assuming roughly 2 KiB per entry after Redis stream overhead, plus headroom for bursts, fragmentation, and optional `detections:*` streams. Keep auth Redis separate at `AUTH_REDIS_MAXMEMORY=128mb` with container `mem_limit: 192m`.
   - For watchlist sync and signed webhook delivery, set:
     - `WATCHLIST_CHANGE_STREAM=watchlist:change:stream`
     - `WATCHLIST_CHANGE_STREAM_MAXLEN=20000`
     - `INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS=<comma-separated HTTPS base URLs>`
     - `WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS=<comma-separated HTTPS base URLs>`
     - `TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS=<comma-separated HTTPS base URLs>`
   - For topology sync and the integration dispatcher, set:
     - `MONGO_REPLICA_SET_NAME=rs0`
     - `MONGO_URI=mongodb://mongo:27017/veyviz?tls=true&replicaSet=rs0`
     - `INTEGRATION_DISPATCHER_POLL_MS=1000`
     - `INTEGRATION_DISPATCHER_REQUEST_TIMEOUT_MS=5000`
     - `INTEGRATION_DISPATCHER_HTTP_PORT=4012`
     - `INTEGRATION_DISPATCHER_MAX_RETRY_AGE_MS=86400000`
     - `INTEGRATION_DISPATCHER_MAX_ATTEMPTS=20`
   - For forensics approved-source UX, set:
     - `FORENSICS_ALLOWED_SOURCE_HOSTS=<comma-separated trusted HTTPS hosts>`
     - `NEXT_PUBLIC_FORENSICS_ALLOWED_SOURCE_HOSTS=<same list or leave blank to inherit at render time>`
   - For the dedicated forensics DB service, keep these aligned:
     - `FORENSICS_DB_HOST=forensics-db`
     - `FORENSICS_DB_PORT=5432`
     - `FORENSICS_DB_NAME=forensics`
     - `FORENSICS_DB_USER=forensics`
     - `FORENSICS_DB_SSLMODE=verify-full`
     - `GCP_SECRET_FORENSICS_DB_PASSWORD=<secret-name>` or an operator-local `FORENSICS_DB_PASSWORD`
   - Keep `FORENSICS_DB_PASSWORD` out of `.env.vm`.
   - Leave `GCS_PROJECT_ID` blank unless you intentionally need a different storage project. `vm-setup/render-runtime-env.sh` will default it to `GCP_PROJECT_ID`.
   - Leave `GCS_ALERTS_BUCKET`, `GCS_WATCHLIST_BUCKET`, `GCS_RECORDINGS_BUCKET`, and `GCS_REPORTS_BUCKET` blank if you want the standard convention. The runtime renderer will default them to `veyviz-hub-<project-id>-<suffix>`.
3. If you use GCS, use workload identity or mount credentials via
   `GOOGLE_APPLICATION_CREDENTIALS` at runtime.
4. Keep `hub.veyviz.com` only for VM profiles or staging aliases and do not use it for local Docker.
5. If the VM is on Tailscale, continue using it only for approved private TCP forwards such as MQTT or RTSP. Keycloak admin no longer depends on Tailscale HTTPS.
   - For AI occupancy publishing, also forward `tcp://<tailnet-host>:16379 -> 127.0.0.1:16379`.

## 3) Configure Secret Manager access

Run these locally before first production launch and any time you have pulled
new VM/bootstrap changes that affect managed secrets:

```powershell
pwsh -File vm-setup/configure-secret-manager-access.ps1 -ProjectId veyviz-phase-3 -Zone asia-south1-b -VmName veyviz-hub-vm-b
pwsh -File vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
```

This enables Secret Manager, grants the VM service account runtime read access,
and creates the managed production gate secrets for:

- `INTERNAL_SERVICE_TOKEN`
- `METRICS_INTERNAL_TOKEN`
- `KEYCLOAK_ADMIN_PASSWORD`
- `FORENSICS_DB_PASSWORD`
- `REDIS_PASSWORD`
- `REDIS_OCCUPANCY_WRITER_PASSWORD`
- `TURN_PASS`
- `TURN_CLI_PASSWORD`
- `MEDIA_MTX_PUBLISH_PASS`
- `MEDIA_MTX_READ_PASS`
- `KEYCLOAK_ADMIN_BASIC_AUTH_HASH`
- `LOKI_BASIC_AUTH_HASH`

`initialize-secret-manager.ps1` now provisions both:

- `veyviz-prod-idp-admin-basic-auth-password`
- `veyviz-prod-idp-admin-basic-auth-hash`
- `veyviz-prod-loki-basic-auth-password`
- `veyviz-prod-loki-basic-auth-hash`

Retrieve the plaintext outer-gate password and store it outside the repo, for example in your password manager as `KC_ADMIN_GATE_PASS`:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-idp-admin-basic-auth-password \
  --project=veyviz-phase-3
```

The runtime only needs the bcrypt hash in `KEYCLOAK_ADMIN_BASIC_AUTH_HASH`.

Retrieve the Loki basic-auth password when you need to onboard Grafana or another log reader:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-loki-basic-auth-password \
  --project=veyviz-phase-3
```

The runtime only needs the bcrypt hash in `LOKI_BASIC_AUTH_HASH`.

Store long-lived machine-client secrets there as well.
For the current AI reader deployment, the machine client secret is stored as:

- `veyviz-prod-ai-live-reader-client-secret`
- `veyviz-prod-redis-occupancy-writer-password` for external AI occupancy publishers over Tailscale
- `veyviz-prod-auth-redis-password` for the web session Redis instance

During migration, if `GCP_SECRET_AUTH_REDIS_PASSWORD` is not present in the
deployed env file, the runtime renderer falls back to `REDIS_PASSWORD` while
still pointing web sessions at the separate `redis-auth` container. Add the
dedicated auth Redis secret before the next normal secret rotation.

## 3A) Provision the storage buckets

Run this locally before the first rollout, or let `vm-setup/provision.ps1` do it automatically:

```powershell
pwsh -File vm-setup/create-buckets.ps1 -PROJECT_ID veyviz-phase-3 -REGION asia-south1
```

This reconciles the four production buckets used by the product:

- alerts
- watchlist
- recordings
- reports

The script creates them with uniform bucket-level access and public access prevention enabled, enables `storage.googleapis.com` plus `iamcredentials.googleapis.com`, applies lifecycle policies and CORS for `https://app.veyviz.com`, grants the VM compute service account `roles/storage.objectAdmin` on each bucket, grants it `roles/iam.serviceAccountTokenCreator` for ADC-backed signed URLs, and then prints the exact `GCS_*` env values the runtime will use.

## 4) Update MediaMTX config

Edit `mediamtx.yml` and set:

```yaml
webrtcAdditionalHosts:
  - 'YOUR_VM_PUBLIC_IP_OR_DOMAIN'
```

This must be the same public IP the browser uses.

MediaMTX ingest remains local-only in the committed VM compose:

```yaml
ports:
  - '127.0.0.1:8554:8554/tcp'
```

That is intentional. It keeps RTSP publish off the public internet unless you deliberately change the host exposure model.

## 5) Stop existing containers (if any)

If MediaMTX/Redis are already running on the VM, stop them so ports are free:

```bash
docker ps --format "table {{.Names}}\t{{.Ports}}"
docker stop mediamtx redis || true
```

## 6) Start the stack

Recommended production sequence:

```powershell
pwsh -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3
pwsh -File vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
```

Then on the VM:

```bash
./vm-setup/start-stack.sh
```

This starts the full product stack including Loki and Promtail. Centralized
logging is part of the baseline VM profile and is no longer treated as optional.

`start-stack.sh` now performs:

1. runtime env rendering from Secret Manager values
2. low-disk preflight and prune when required
3. `docker compose up -d`
4. post-start verification that critical services are actually `running` / `healthy`
5. a log check that `api-gateway-core` is no longer reporting `ENOTFOUND topology-service`

Forensics DB rollout note:

- The enterprise forensics runtime now includes a dedicated `forensics-db` Postgres service with its own persisted `forensics_pg_data` volume.
- Keep `FORENSICS_DB_PASSWORD` out of git. Set it in operator-local environment or map it from Secret Manager with `GCP_SECRET_FORENSICS_DB_PASSWORD`.
- `forensics-migrate` is the canonical one-shot schema runner. It uses the same service image and internal CA bundle as `forensics-service`, so operators are not maintaining a second deployment path.
- Treat `forensics-db` and `forensics-service` as the narrow restart pair for normal forensics runtime changes.
- Use `RUN_FORENSICS_MIGRATIONS=1 TARGET_SERVICES="forensics-db forensics-service" ./vm-setup/start-stack.sh` for the combined rollout. This first brings up `forensics-db`, waits for health, runs `forensics-migrate`, then recreates only the targeted pair.
- Use `TARGET_SERVICES="forensics-db" ./vm-setup/start-stack.sh` only when you are rotating the DB TLS material or validating the storage layer in isolation.
- Use `docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime run --rm --no-deps forensics-migrate` when you need an explicit repeatable migration run without restarting `forensics-service`.
- For rollback, stop `forensics-service` first, then `forensics-db`, leave `forensics_pg_data` intact, and redeploy the previous compose/runtime files before bringing the pair back up.
- Do not delete `forensics_pg_data` unless you intentionally want to reinitialize the forensics database.

### Enterprise Forensics rollout commands

Local verification:

```powershell
pnpm --filter @veyviz/forensics test -- --runInBand src/persistence/forensics-migrations.spec.ts
pnpm run release:docker:verify
```

Local migration run:

```powershell
docker compose -f docker-compose.vm.yml --env-file .env.local.vm up -d internal-http-pki-init forensics-db
docker compose -f docker-compose.vm.yml --env-file .env.local.vm run --rm --no-deps forensics-migrate
```

Code transfer to the VM:

```powershell
powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b
```

Targeted start or restart on the VM:

```powershell
cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && RUN_FORENSICS_MIGRATIONS=1 TARGET_SERVICES='forensics-db forensics-service' ./vm-setup/start-stack.sh"
```

Explicit migration run on the VM without restarting the web tier:

```powershell
cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && ./vm-setup/render-runtime-env.sh .env.vm .env.vm.runtime && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime up -d forensics-db && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime run --rm --no-deps forensics-migrate"
```

Post-deploy verification:

```powershell
cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && docker ps --format '{{.Names}}|{{.Status}}' | grep 'forensics-'"
cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime logs --tail 100 forensics-migrate forensics-service"
cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && COMPOSE_ENV_FILE=.env.vm.runtime docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime exec -T forensics-db psql -U forensics -d forensics -c 'select version, applied_at from schema_migrations order by applied_at desc;'"
$env:E2E_WEB_NO_SERVER='1'
$env:E2E_WEB_BASE_URL='https://app.veyviz.com'
$env:E2E_IGNORE_HTTPS_ERRORS='1'
$env:E2E_DEFAULT_TENANT='demo'
$env:RUNTIME_BASE_URL='https://app.veyviz.com'
$env:RUNTIME_GATEWAY_HEALTH_URL='https://app.veyviz.com/api/healthz'
$env:RUNTIME_LOGIN_URL='https://app.veyviz.com/login'
node tools/quality/runtime-slo-security-check.mjs
pnpm --filter @veyviz/web exec playwright test tests/e2e/auth-entry.spec.ts --project=chromium
pnpm --filter @veyviz/web exec playwright test tests/e2e/prod-matrix.spec.ts --project=chromium
```

Rollback:

```powershell
# 1. Move your local workspace back to the last known good commit or branch.
# 2. Re-transfer that repo state.
powershell -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -ZONE asia-south1-b -VM_NAME veyviz-hub-vm-b

# 3. Recreate only the forensics pair without deleting the persisted volume.
cmd /c tmp\ssh-vm.cmd "cd ~/veyviz-hub && TARGET_SERVICES='forensics-db forensics-service' ./vm-setup/start-stack.sh"
```

Rollback note:

- The current enterprise forensics migration is additive and idempotent. Practical rollback means redeploying the previous app/runtime code while preserving `forensics_pg_data`.
- Do not run `docker volume rm` on `forensics_pg_data` as part of a normal rollback.

`runtime-config-refresher` now has two protection modes:

- normal event-driven refresh when topology/device changes request ACL or manifest regeneration
- periodic full reconciliation (default every 5 minutes) so stale MQTT ACL or media-manifest files self-heal even if an earlier refresh trigger was missed

Current production defaults for that self-heal loop:

- `RUNTIME_CONFIG_REFRESH_FULL_RECONCILE_MS=300000`
- topology/device mutations now wait for ACL application before returning, so admin actions do not report success before the broker/runtime files have caught up

Watchlist sync rollout notes:

- External watchlist readers use the mTLS endpoints:
  - `GET /ingest-api/api/watchlist/snapshot`
  - `GET /ingest-api/api/watchlist/changes`
- Watchlist change reads can return `410 Gone` when a caller's saved cursor is older than retained Redis stream history; external consumers must recover with a fresh snapshot.

Topology sync rollout notes:

- External topology readers use the mTLS endpoints:
  - `GET /ingest-api/api/topology/snapshot`
  - `GET /ingest-api/api/topology/changes`
- Mongo must run as a single-node replica set (`rs0`) so topology mutations and outbox inserts stay in the same transaction.
- The shared `integration-dispatcher` container delivers both watchlist and topology webhooks asynchronously after domain commits succeed.
- Canonical per-client sync configuration routes are:
  - `GET /web-api/integrations/<clientId>/watchlist`
  - `PUT /web-api/integrations/<clientId>/watchlist`
  - `GET /web-api/integrations/<clientId>/topology`
  - `PUT /web-api/integrations/<clientId>/topology`
- Compatibility aliases remain available at:
  - `GET|PUT /web-api/service-clients/<clientId>/watchlist-sync`
  - `GET|PUT /web-api/service-clients/<clientId>/topology-sync`
- Webhook destinations must use HTTPS and must match the shared or domain-specific allowlists:
  - `INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS`
  - `WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS`
  - `TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS`
- For AI watchlist sync, grant the AI service account read access to the `GCS_WATCHLIST_BUCKET`; AI should use the Hub-owned `attachment.storage.provider=gcs` bucket/object reference instead of relying on expiring signed URLs.
- Store the webhook signing value in Secret Manager, map it with `GCP_SECRET_AI_SYNC_SIGNING_SECRET=<secret-name>`, and configure the AI subscription with `signingSecretRef=env:AI_SYNC_SIGNING_SECRET`.

`start-stack.sh` now performs a low-disk preflight before Docker Compose runs.
If free space on the VM is below `MIN_FREE_MB` (default `4096`), it
automatically runs `docker builder prune -af` and `docker image prune -af`
unless you explicitly disable that with `PRUNE_ON_LOW_DISK=0`.

Alert taxonomy rollout note:

- After deploying the feature, run the alert taxonomy bootstrap/backfill workflow tenant by tenant.
- Use a dry run first to confirm the operational versus suspicious mapping and to surface unresolved alert types.
- For a fresh tenant, `load-defaults` should seed only the missing starter templates before any manual edits.
- For an existing tenant, use the explicit backfill path if you want historical alerts and rollups to reflect the new split.

For narrow deploys, use `TARGET_SERVICES` so Compose recreates only the intended
service pair instead of cascading through unrelated dependencies:

```bash
TARGET_SERVICES="web" ./vm-setup/start-stack.sh
```

`deploy-code.ps1` intentionally excludes `.env.vm` by default so code deploys do not silently overwrite the VM's production env file.

If you intentionally changed `.env.vm` and want to push it too, use:

```powershell
pwsh -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3 -IncludeEnvVm
```

The script automatically expands these `network_mode: service:*` TLS pairs:

- `web` <-> `web-tls`
- `api-gateway-core` <-> `api-gateway-core-tls`
- `api-gateway-alerts` <-> `api-gateway-alerts-tls`
- `mqtt-bridge` <-> `mqtt-bridge-tls`
- `signaling` <-> `signaling-tls`

Targeted runs default to `--no-deps --force-recreate` so the sidecar follows the
parent container cleanly without rebuilding the rest of the stack. Override
those defaults with `TARGET_USE_NO_DEPS=0` or `TARGET_FORCE_RECREATE=0` if you
intentionally need broader Compose behavior.

### Live HD sizing note

The validated production envelope for `live-transcoder` is now larger than the
older baseline:

- container memory limit: `1536m`
- `LIVE_TRANSCODER_PRESET=ultrafast`
- `LIVE_TRANSCODER_THREADS=2`
- `LIVE_TRANSCODER_CRF=28`
- `LIVE_TRANSCODER_MAXRATE_KBPS=6000`
- `LIVE_TRANSCODER_BUFSIZE_KBPS=12000`
- `LIVE_TRANSCODER_FFMPEG_LOGLEVEL=error`

This change was required because multi-camera viewer-HD subsets could exhaust
the previous `512m` limit and cause worker exits under load.

## 7) Local Docker Desktop (same compose file)

Use `.env.local.vm` for local smoke tests and tweak these values in `.env.local.vm`:

```
APP_HOST=:80
APP_HTTP_PORT=8080
APP_HTTPS_PORT=8443
KC_HOSTNAME_STRICT_HTTPS=false
NEXTAUTH_URL=http://localhost:8080
NEXT_PUBLIC_API_BASE=http://localhost:8080
NEXT_PUBLIC_ALERTS_WS=ws://localhost:8080/ws/alerts
NEXT_PUBLIC_OCCUPANCY_WS=ws://localhost:8080/ws/alerts
NEXT_PUBLIC_BRIDGE_HTTP_BASE=http://localhost:8080
NEXT_PUBLIC_SD_WS_BASE=ws://localhost:8080/ws/sd
NEXT_PUBLIC_SIGNALING_BASE=http://localhost:8080
NEXT_PUBLIC_SIGNALING_WS=ws://localhost:8080/signaling/events
NEXT_PUBLIC_MEDIA_MTX_WHEP_BASE=http://localhost:8080/whep
MEDIA_MTX_WHEP_PUBLIC_BASE=http://localhost:8080/whep
MEDIA_MTX_WEBRTC_EXTERNAL_HOST=localhost
NEXT_PUBLIC_KEYCLOAK_BASE_URL=http://localhost:8080/keycloak
KEYCLOAK_BASE_URL=http://localhost:8080/keycloak
KEYCLOAK_PUBLIC_BASE_URL=http://localhost:8080/keycloak
KEYCLOAK_ISSUER=http://localhost:8080/keycloak/realms/demo
KEYCLOAK_JWKS_URL=http://localhost:8080/keycloak/realms/demo/protocol/openid-connect/certs
VV_TENANT_MENU_CONFIG_JSON={"default":{"topLevel":{"analytics":false},"inventoryTabs":{"analyticsData":false}}}
```

Local `hub.localtest.me` browser runs now skip automatic service worker
registration by default so self-signed certs do not spam the console.
If you intentionally want install/update behavior in a local browser session,
set:

```bash
NEXT_PUBLIC_PWA_REGISTER_ON_LOCAL=true
```

Then run:

```bash
docker compose -f docker-compose.vm.yml --env-file .env.local.vm up -d --build
```

## 7A) Security Verification Commands (ASVS)

Run these checks after deployment to validate transport and edge controls.

1. Browser-facing route redirects HTTP to HTTPS:

```bash
curl -sSI "http://$APP_HOST/" | head -n 5
```

Expected: `308` redirect to `https://$APP_HOST/...`.

2. Machine endpoints do not transparently redirect from HTTP:

```bash
curl -sSI "http://$APP_HOST/web-api/iam/roles" | head -n 5
curl -sSI "http://$APP_HOST/api/healthz" | head -n 5
```

Expected: `400` and no redirect `Location` header.

2A. Public app host blocks Keycloak admin while keeping public auth endpoints reachable:

```bash
curl -sSI "https://$APP_HOST/keycloak/realms/demo/.well-known/openid-configuration" | head -n 8
curl -sSI "https://$APP_HOST/keycloak/admin/master/console/" | head -n 8
```

Expected: first call `200`; second call `403` or `404`.

2B. Dedicated admin host reaches Keycloak only for allowlisted source IPs:

```bash
curl -sSI "https://$KEYCLOAK_ADMIN_PUBLIC_HOST/" | head -n 8
curl -sSI "https://$KEYCLOAK_ADMIN_PUBLIC_HOST/keycloak/admin/master/console/" | head -n 8
```

Expected:

- bare admin host returns `308` to `/keycloak/admin/master/console/`
- console entry path returns `401` before outer gate auth
- after the outer gate, Keycloak renders the real admin login flow

3. Request-smuggling guard rejects TE+CL ambiguity:

```bash
curl -isk "https://$APP_HOST/api/healthz" \
  -H "Transfer-Encoding: chunked" \
  -H "Content-Length: 4" \
  --data-binary "0\r\n\r\n" | head -n 5
```

Expected: `400 Bad Request`.

4. Centralized logging services are running:

```bash
docker compose -f docker-compose.vm.yml ps loki promtail
```

Expected: both services `running` in steady state.

5. V17 media transport runtime proof:

```bash
node tools/security/asvs/v17-media-transport-proof.mjs \
  --json \
  --out=docs/security/asvs/v5.0.0-L2/evidence/v17-media-transport-proof.json
```

Expected: all implemented checks pass; unresolved blockers for `V17.2.2`, `V17.2.3`, `V17.2.4` are explicitly listed until packet-level SRTP harnesses are added.

6. Alert taxonomy state is correct:

- Settings show both `Operational` and `Suspicious`.
- Category-switching and `Load defaults` work without overwriting custom rows.
- Any category mutation or backfill activity is visible in the audit trail.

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

## 7B) Remaining Infra Blockers (ASVS)

The following controls remain intentionally open until architecture changes are
implemented:

1. `V3.5.4` (separate hostnames for separate applications)

- Current production position:
  - public login and OIDC endpoints remain on `APP_HOST`
  - Keycloak admin console is moved to `KEYCLOAK_ADMIN_PUBLIC_HOST`
  - `/keycloak/admin/*` is blocked on `APP_HOST`
  - `KEYCLOAK_ADMIN_PUBLIC_HOST` is protected by the outer basic-auth gate
  - IP allowlisting is optional and can be enabled later with `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=true`

2. `V12.3.1` and `V12.3.3` (encrypted transport for all inbound/outbound and internal HTTP service links)

- Current blocker: plaintext internal HTTP URLs still exist in runtime/bootstrap paths.
- Minimum remediation:
  - Enable TLS for internal HTTP services (at minimum Keycloak, MediaMTX control API, API gateway internal HTTP consumers) or place them behind mTLS sidecars/service mesh.
  - Replace internal `http://` service URLs with `https://` and enforce CA validation.
  - Keep `http://127.0.0.1` loopback health checks only when traffic is strictly in-container; all cross-container HTTP links must be encrypted.

### One-command local deploy + verification + evidence

To deploy the local VM stack, wait for runtime readiness, run runtime checks,
run web Playwright release signoff against Docker, and capture release evidence:

```powershell
powershell -File tools/release/deploy-verify.ps1 `
  -EnvFile .env.local.vm `
  -ComposeFiles "docker-compose.vm.yml" `
  -EvidenceRoot artifacts/releases `
  -BaseUrl https://hub.localtest.me `
  -GatewayHealthUrl http://localhost:3001/api/healthz `
  -DefaultTenant demo
```

Shortcut:

```bash
pnpm run release:docker:verify
```

Evidence is written to `artifacts/releases/<utc-run-id>/release-verdict.json`
plus Docker/runtime/Playwright artifacts.

Run phase smoke checks from:

- `docs/architecture-refactor-phase-execution.md`

## 8) Path routing map (VM)

The VM reverse proxy is now split by responsibility:

- `/` -> `web`
- browser `/web-api/alerts*` and `/web-api/alert-types*` -> `web` BFF -> `api-gateway-alerts`
- `/api/health*`, `/connector-api*`, `/connector-bootstrap*`, `/ingest-bootstrap*`, generic `/ingest-api/*` -> `api-gateway-core`
- `/ingest-api/api/media/alerts*` -> `api-gateway-alerts`
- `/api/auth` -> `web` (NextAuth)
- `/ws/alerts` -> `api-gateway-core`
- `/ws/sd`, `/ws/state` -> `mqtt-bridge`
- `/bridge` -> `mqtt-bridge`
- `/signaling` -> `signaling`
- `/keycloak` -> `keycloak`
- `/whep` -> `mediamtx`
