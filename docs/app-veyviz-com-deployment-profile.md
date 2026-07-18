# app.veyviz.com Deployment Profile

> **Legacy/local validation only (not production).** This document preserves a
> former VM host profile. Current `app.veyviz.com` production is the
> `vevyiz-tenants` GKE release managed through Cloud Build, Terraform, and Helm;
> use `docs/terraform-helm-product-deployment.md`.

This repo's committed VM profile currently targets `hub.veyviz.com`. If you need a separate deployment for `app.veyviz.com`, use `.env.vm.example` as the base for a new env file such as `.env.app.vm` and replace the host-bound values below.

Do not start from the current `.env.vm` blindly. It contains duplicate keys such as `KEYCLOAK_BASE_URL`, and `vm-setup/render-runtime-env.sh` keeps the first occurrence it sees. Starting from `.env.vm.example` is safer for a clean `app.veyviz.com` deployment.

## Required host-bound values

```env
APP_HOST=app.veyviz.com
APP_DOMAIN=app.veyviz.com
KEYCLOAK_PUBLIC_HOST=app.veyviz.com
# Dedicated public admin hostname for Keycloak admin.
KEYCLOAK_ADMIN_PUBLIC_HOST=idp-admin.veyviz.com
# Optional extra restriction layer. Keep broad while admin access is still
# intentionally internet-reachable behind the basic-auth outer gate, then
# tighten this to office/VPN CIDRs when ready.
KEYCLOAK_ADMIN_ALLOWED_IPS=0.0.0.0/0 ::/0
CONNECTOR_API_HOST=connector.app.veyviz.internal

NEXT_PUBLIC_API_BASE=https://app.veyviz.com
NEXT_PUBLIC_ALERTS_WS=wss://app.veyviz.com/ws/alerts
NEXT_PUBLIC_OCCUPANCY_WS=wss://app.veyviz.com/ws/alerts
NEXT_PUBLIC_BRIDGE_HTTP_BASE=https://app.veyviz.com
NEXT_PUBLIC_SD_WS_BASE=wss://app.veyviz.com
NEXT_PUBLIC_SIGNALING_BASE=https://app.veyviz.com
NEXT_PUBLIC_SIGNALING_WS=wss://app.veyviz.com/signaling/events
NEXT_PUBLIC_MEDIA_MTX_WHEP_BASE=https://app.veyviz.com
NEXT_PUBLIC_KEYCLOAK_BASE_URL=https://app.veyviz.com/keycloak

CORS_ALLOWED_ORIGINS=https://app.veyviz.com
ALERT_SNAPSHOT_ALLOWED_HOSTS=app.veyviz.com,media-gateway.veyviz.com

ICE_TURNS=turn:app.veyviz.com:3478?transport=udp,turn:app.veyviz.com:3478?transport=tcp

MEDIA_MTX_WHEP_PUBLIC_BASE=https://app.veyviz.com/whep
MEDIA_MTX_WEBRTC_EXTERNAL_HOST=app.veyviz.com
# RTSP publish stays private. Use the Hub tailnet/VPN RTSP host, not app.veyviz.com public DNS.
RTSP_PUBLISH_BASE=rtsp://hub-prod.tailnet-name.ts.net:8554
RTSP_PUBLISH_PUBLIC_BASE=rtsp://hub-prod.tailnet-name.ts.net:8554

KEYCLOAK_BASE_URL=https://app.veyviz.com/keycloak
KEYCLOAK_PUBLIC_BASE_URL=https://app.veyviz.com/keycloak
KEYCLOAK_ISSUER=https://app.veyviz.com/keycloak/realms/demo
KEYCLOAK_JWKS_URL=https://app.veyviz.com/keycloak/realms/demo/protocol/openid-connect/certs
NEXTAUTH_URL=https://app.veyviz.com
```

If this deployment needs tenant-specific navigation, also set `VV_TENANT_MENU_CONFIG_JSON` in `.env.app.vm` using the same JSON shape shown in `.env.vm.example`. Invalid JSON or unknown menu ids are a hard startup failure for `apps/web`, so validate the value before rollout.

## Optional connector path values

If this deployment also serves connector bootstrap and connector API traffic on the same public host, set:

```env
CONNECTOR_BOOTSTRAP_BASE=https://app.veyviz.com/connector-bootstrap
CONNECTOR_API_BASE=https://app.veyviz.com/connector-api
```

If connectors terminate elsewhere, keep those values pointed at that other deployment instead.

## Keycloak admin host split

This profile keeps public login/OIDC traffic on `app.veyviz.com/keycloak` and
moves the Keycloak admin console to a separate public admin hostname.

Example:

```text
app.veyviz.com -> 34.100.173.12
idp-admin.veyviz.com -> 34.100.173.12
```

The admin host must also be restricted with `KEYCLOAK_ADMIN_ALLOWED_IPS`, which
is optional in the current rollout.

Current production-style posture:

- outer Caddy basic-auth gate is always on
- public admin DNS is split from the app host
- IP allowlisting can be added later with `KEYCLOAK_ADMIN_ENFORCE_IP_ALLOWLIST=true`
- if you enable IP allowlisting, use explicit office/VPN CIDRs plus loopback

Do not configure `tailscale serve` HTTPS for this host. The public `caddy`
listener serves this hostname directly. Keep Tailscale only for approved private
TCP forwards such as MQTT or RTSP.

## Files these values drive

- `APP_HOST` feeds the single Caddy site block in `docker/caddy/Caddyfile`.
- `KEYCLOAK_PUBLIC_HOST` feeds the public Keycloak hostname used by the Keycloak container.
- `KEYCLOAK_ADMIN_PUBLIC_HOST` feeds the dedicated admin-only hostname.
- `APP_HOST` and the `NEXT_PUBLIC_*` values are passed through `docker-compose.vm.yml`.
- `NEXT_PUBLIC_*` values are baked into the Next.js bundle at image build time by `apps/web/Dockerfile`.
- `KEYCLOAK_*` and `NEXTAUTH_URL` control browser auth redirects and issuer validation.
- `CORS_ALLOWED_ORIGINS` controls both HTTP CORS and websocket origin checks.

## Deployment flow

1. Copy `.env.vm.example` to `.env.app.vm`.
2. Apply the host-bound values above to `.env.app.vm`.
3. Add `VV_TENANT_MENU_CONFIG_JSON` if this app deployment needs tenant-specific menu visibility.
4. Keep the non-host secrets and service settings appropriate for the app deployment.
5. Refresh managed secrets before rollout:

```powershell
pwsh -File vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
```

6. Retrieve the outer admin-gate password and store it securely as `KC_ADMIN_GATE_PASS`:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-idp-admin-basic-auth-password \
  --project=veyviz-phase-3
```

7. Launch with:

```bash
ENV_FILE=/path/to/.env.app.vm ./vm-setup/start-stack.sh
```

`start-stack.sh` now verifies that the critical runtime services come up healthy
instead of treating a partial Compose run as success.

## Post-deploy checks

Run these on the target VM after the stack starts:

```bash
grep -E '^(APP_HOST|NEXT_PUBLIC_API_BASE|NEXT_PUBLIC_ALERTS_WS|NEXT_PUBLIC_BRIDGE_HTTP_BASE|NEXT_PUBLIC_SIGNALING_BASE|NEXT_PUBLIC_SIGNALING_WS|NEXT_PUBLIC_MEDIA_MTX_WHEP_BASE|NEXT_PUBLIC_KEYCLOAK_BASE_URL|CORS_ALLOWED_ORIGINS|ICE_TURNS|MEDIA_MTX_WHEP_PUBLIC_BASE|MEDIA_MTX_WEBRTC_EXTERNAL_HOST|RTSP_PUBLISH_BASE|RTSP_PUBLISH_PUBLIC_BASE|KEYCLOAK_BASE_URL|KEYCLOAK_PUBLIC_BASE_URL|KEYCLOAK_ISSUER|KEYCLOAK_JWKS_URL|NEXTAUTH_URL)=' .env.app.vm
curl -I http://idp-admin.veyviz.com/
curl -I https://app.veyviz.com
curl -I https://app.veyviz.com/login
curl -I https://app.veyviz.com/keycloak/admin/master/console/
curl -I https://idp-admin.veyviz.com/
curl -I https://idp-admin.veyviz.com/keycloak/admin/master/console/
```

Expected result:

- `https://app.veyviz.com` should respond rather than time out.
- The root path should redirect to `/login` when unauthenticated.
- `https://app.veyviz.com/keycloak/admin/master/console/` should return `403` or `404`.
- `http://idp-admin.veyviz.com/` should redirect to HTTPS.
- `https://idp-admin.veyviz.com/` should redirect to `/keycloak/admin/master/console/`.
- `https://idp-admin.veyviz.com/keycloak/admin/master/console/` should return `401` before auth and then reach the Keycloak admin surface after the outer gate credentials are provided.
