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
2. Point `hub.veyviz.com` to that IP (A record).
3. Keep public app DNS on `app.veyviz.com`.
4. Add `idp-admin.veyviz.com` as an A record pointing to the same IP as `app.veyviz.com`.
5. Open these ports on the VM firewall:
   - HTTP/HTTPS: `80`, `443`
   - MediaMTX playback only: `8888/tcp`, `8889/tcp`, `8000/udp`
   - TURN: `3478/tcp`, `3478/udp`, `49160-49200/udp`
   - Redis: `6739/tcp`
   - Optional (if agents connect to MQTT directly): `1885/tcp`, `9001/tcp`
6. Keep RTSP ingest `8554/tcp` private by default.
   - The committed VM Compose already binds MediaMTX to `127.0.0.1`.
   - If agents publish over Tailscale or site-to-site VPN, do not open `8554` publicly.
   - Open `8554` publicly only for temporary direct-ingest testing.

Keycloak admin hostname note:

- Recommended production model: use a dedicated public hostname such as `idp-admin.veyviz.com` for Keycloak admin.
- Keep the admin host separate from `APP_HOST`.
- Caddy serves that host with normal public TLS and an outer basic-auth gate before the Keycloak login page.
- Keep `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=false` for the current rollout.
- If you later have stable office or VPN egress IPs, set `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=true` and provide explicit CIDRs in `KEYCLOAK_ADMIN_ALLOWED_IPS`.

## 2) Configure environment

1. Copy `.env.vm.example` to `.env.vm`.
2. Update:
   - `APP_HOST=hub.veyviz.com`.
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
   - Occupancy flush tuning for the current hardening phase:
     - `OCCUPANCY_FLUSH_INTERVAL_MS` controls the single shared occupancy flush timer used for both live snapshot publishing and Mongo rollup writes.
     - `OCCUPANCY_ROLLUP_FLUSH_BATCH_SIZE` caps each Mongo `bulkWrite()` chunk.
     - `OCCUPANCY_MAX_PENDING_CAMERAS` triggers an immediate flush when the pending distinct-camera buffer reaches the threshold.
     - `OCCUPANCY_OVERWRITE_OLDER_PENDING_BY_TS=true` preserves newest-timestamp-wins behavior within a flush window. Set it to `false` only if you intentionally want first-write-in-window behavior.
     - `OCCUPANCY_METRICS_ENABLED=true` turns on flush metrics logging for events received, coalesces, pending size, durations, and websocket publish counts.
   - If you need custom secret names, set the corresponding `GCP_SECRET_*`
     variables in `.env.vm`.
   - `NEXT_PUBLIC_*` URLs to `https://hub.veyviz.com`.
3. If you use GCS, use workload identity or mount credentials via
   `GOOGLE_APPLICATION_CREDENTIALS` at runtime.
4. Keep `hub.veyviz.com` only for VM profiles and do not use it for local Docker.
5. Store the plaintext outer gate password outside the repo, for example in your password manager under a human label such as `KC_ADMIN_GATE_PASS`. The runtime only needs the bcrypt hash in `KEYCLOAK_ADMIN_BASIC_AUTH_HASH`.

Tenant menu example:

```json
{
  "default": {
    "topLevel": {
      "analytics": false
    },
    "inventoryTabs": {
      "analyticsData": false
    }
  },
  "tenant-a": {
    "topLevel": {
      "dashboard": false,
      "recordings": false
    },
    "inventoryTabs": {
      "sites": false,
      "agents": false
    }
  }
}
```

Use that JSON verbatim as the value of `VV_TENANT_MENU_CONFIG_JSON` in `.env.vm` or `.env.local.vm`. The variable is server-only and is read by `apps/web` at runtime, so it must be present in the deployed `web` container environment. Do not place it behind a `NEXT_PUBLIC_*` prefix.

## 3) Configure Secret Manager access

Run these locally before first production launch:

```powershell
pwsh -File vm-setup/configure-secret-manager-access.ps1 -ProjectId veyviz-phase-3 -Zone asia-south1-a -VmName veyviz-hub-vm
pwsh -File vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
```

This enables Secret Manager, grants the VM service account runtime read access,
and creates the managed production gate secrets for:

- `INTERNAL_SERVICE_TOKEN`
- `METRICS_INTERNAL_TOKEN`
- `KEYCLOAK_ADMIN_PASSWORD`
- `REDIS_PASSWORD`
- `TURN_PASS`
- `TURN_CLI_PASSWORD`
- `MEDIA_MTX_PUBLISH_PASS`
- `MEDIA_MTX_READ_PASS`
- `KEYCLOAK_ADMIN_BASIC_AUTH_HASH`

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

```bash
./vm-setup/start-stack.sh
```

This starts the full product stack including Loki and Promtail. Centralized
logging is part of the baseline VM profile and is no longer treated as optional.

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
```

Expected from an allowlisted admin IP: `308` to `/keycloak/admin/master/console/` or `200/302`.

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

## 7B) Remaining Infra Blockers (ASVS)

The following controls remain intentionally open until architecture changes are
implemented:

1. `V3.5.4` (separate hostnames for separate applications)

- Current production position:
  - public login and OIDC endpoints remain on `APP_HOST`
  - Keycloak admin console is moved to `KEYCLOAK_ADMIN_PUBLIC_HOST`
  - `/keycloak/admin/*` is blocked on `APP_HOST`
  - `KEYCLOAK_ADMIN_PUBLIC_HOST` is protected by an explicit IP allowlist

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

The VM reverse proxy matches the old ingress:

- `/` -> `web`
- `/api` -> `api-gateway`
- `/api/auth` -> `web` (NextAuth)
- `/ws/alerts` -> `api-gateway`
- `/ws/sd`, `/ws/state` -> `mqtt-bridge`
- `/bridge` -> `mqtt-bridge`
- `/signaling` -> `signaling`
- `/keycloak` -> `keycloak`
- `/whep` -> `mediamtx`
