# Veyviz Hub Ops And User Handover

> **Historical VM-era handover.** Preserve this document for product behavior
> and legacy/local validation context. Its VM operator commands are not a
> production runbook; production uses `vevyiz-tenants` GKE through Cloud Build,
> Terraform, and Helm as documented in
> `docs/terraform-helm-product-deployment.md`.

Last updated: April 11, 2026

## 1) What changed across this implementation

This rollout changed the system in five important ways:

1. Connector-to-hub HD flow was redesigned so browser-facing HD no longer depends on heavy edge-side transcoding.
2. Runtime ACL refresh and deployment verification were hardened so new devices and service restarts are more observable and less likely to drift silently.
3. Linux connector installation was hardened and split into separate Raspberry Pi and general Linux guides.
4. The VM stack now includes the newer application services such as `watchlist-service`, `forensics-service`, `loki`, `promtail`, and the Keycloak admin-gate path.
5. Deployment/bootstrap now uses managed secrets for the Keycloak admin gate and Loki basic-auth instead of leaving those as manual, error-prone runtime values.

## 2) Current live media architecture

There are now four important media variants:

- `sd`
  - baseline live stream used for normal browser playback and SD frame processing
- `hd_source`
  - internal raw/current HD stream published by the connector when a viewer asks for HD
- `hd_hevc`
  - final browser-facing HD stream path used by the live player
- `hd_ai`
  - separate raw RTSP path for external AI / VLC / OpenCV style readers

### Current HD flow

1. User opens the Live tab and clicks `HD`.
2. The hub requests viewer HD from the connector.
3. The connector publishes raw/current HD to `hd_source`.
4. `live-transcoder` detects `hd_source`.
5. If the input is already browser-safe H.264, it remuxes/copies.
6. If the input is HEVC or otherwise not browser-safe, it transcodes in the hub VM.
7. The final browser path is published as `hd_hevc`.
8. The Live player keeps consuming `hd_hevc`.

### Important separation

- `hd_ai` remains separate from viewer HD.
- `hd_ai` is not intended for the browser player.
- The browser player uses `sd` and `hd_hevc`.

## 3) Why this architecture was chosen

The original edge-heavy model put too much work on weak devices like Pis and small Windows PCs.

The new model keeps the connector responsible for:

- discovering cameras
- maintaining device identity
- publishing SD
- publishing raw/current HD
- publishing AI/raw HD when needed

The hub VM is responsible for:

- MediaMTX routing
- browser playback paths
- cloud-side HD conversion when required
- centralized auth
- watchlist and forensics services
- centralized logs and deployment control

This is the right stepping stone before any future Kubernetes move because:

- stream contracts are now cleaner
- the transcoder is already separated
- operators can manage the whole product in the current VM/Docker model first

## 4) What an operator is responsible for

An operator owns:

- VM environment and secrets
- DNS and TLS
- deployment and service health
- device enrollment and mapping
- connector installation and validation
- MediaMTX / TURN / Redis / Mongo / MQTT runtime health
- log access and incident response
- watchlist and forensics service configuration
- alert taxonomy configuration, including operational/suspicious categories, starter defaults, and backfill review

### Operator checklist for a healthy production VM

- `api-gateway-core` is healthy
- `topology-service` is healthy
- `runtime-config-refresher` is healthy
- `mqtt` is healthy
- `web` and `caddy` are up
- `watchlist-service` is healthy
- `forensics-service` is healthy
- `mediamtx` is up
- `live-transcoder` is up
- `loki` and `promtail` are up

## 5) What a normal user does

A normal user does not manage connectors or deployment.

Typical user workflows are:

- sign in through the web app
- open the Live tab
- watch `sd` by default
- click `HD` when they want higher quality
- use recordings / reports / watchlist / forensics features exposed in the UI according to their permissions

Important visibility rules:

- watchlist is tenant-shared, not private to the uploader
- if a user has watchlist read permission, they can see shared watchlist entries for that tenant
- forensics results are tighter than watchlist entries:
  - camera-scoped searches follow IAM plus camera scope
  - approved-URL / non-camera-scoped searches are effectively owner-only

What the user should notice:

- SD should come up quickly
- HD may take a few seconds while the cloud-side HD path becomes ready
- user-friendly player messages should appear instead of raw backend errors
- the dashboard camera-online count means fresh live-state updates are arriving; it is not the same thing as viewer-HD readiness or `hd_ai` being enabled

## 6) What we fixed in the deployment/runtime pipeline

### Device authorization and ACL refresh

The intended system is:

1. device is enrolled or mapped
2. topology changes are persisted
3. runtime config refresh is requested
4. MQTT ACL is regenerated
5. broker begins accepting the new device identity

This area was hardened so we can better detect when:

- the DB reflects the new device
- but runtime ACL/config has not caught up

There is now an additional self-heal path:

- `runtime-config-refresher` periodically re-renders broker/media runtime config even when no new refresh request is pending
- that means a missed ACL refresh trigger no longer leaves the broker permanently stale; the runtime files are reconciled again automatically
- topology/device mutations also wait for ACL application before returning, so add/remove/delete mapping actions do not complete optimistically against a stale broker state

### Deployment verification

`vm-setup/start-stack.sh` now does more than just `docker compose up`.

It now:

- renders runtime env from secrets
- checks disk headroom
- starts/recreates services
- verifies critical services are actually running/healthy
- checks gateway logs for broken dependency resolution such as `ENOTFOUND topology-service`

## 7) What we fixed in Linux connector installation

The Linux bundle is now documented separately for:

- Raspberry Pi ARM64
- general Linux AMD64

The install path is more reliable because it now verifies:

- unit registration
- directory ownership
- runtime state/log writability
- validation before first start

The current Linux connector guidance for the VM architecture is:

- `HD_TRANSCODE=false`
- keep viewer HD publishing raw/current HD to the hub
- let hub-side `live-transcoder` produce browser-safe HD
- viewer-HD requests are lease-based and the browser renews them while the user keeps the HD session open

## 8) What we fixed in forensics

`forensics-service` was added to the VM stack and brought up successfully.

The important production notes are:

- it requires Redis
- it requires allowlisted source hosts
- it requires allowlisted processor base URLs
- it requires a callback base URL
- the bearer token is optional only if the external processor does not require auth
- result delivery is now websocket-first to the initiating browser session, with slower polling only as a fallback
- callback writes are accepted only from the configured machine client identity

The service also had a bind-host bug during rollout:

- it was incorrectly binding to `FORENSICS_SERVICE_HOST`
- that value is a service-discovery target, not a local listen address
- it now binds to `FORENSICS_HOST`, which lets the container healthcheck succeed

## 9) What we fixed in logging

`loki` and `promtail` are running as part of the VM stack.

We also converted Loki external auth into a managed-secret pattern:

- plaintext password secret for operators
- bcrypt hash secret for runtime

This removes the need to keep a hand-generated bcrypt hash embedded in deployment state.

## 10) Safe customization points for operators

Operators can safely customize these categories.

### Media and playback

- HD TTLs
- WHEP retry timing
- public RTSP base
- MediaMTX public/private exposure model
- TURN external IP and ports

### Connector behavior

- camera mappings in `cameras.json`
- SD/HD source URLs
- connector install mode on Windows, Linux, or Pi
- `HD_TRANSCODE` and `SD_TRANSCODE` behavior on edge hosts

### Identity and access

- Keycloak admin host
- Keycloak admin outer gate username/password
- whether admin IP allowlisting is enabled
- machine client secrets in Secret Manager

### Observability

- Loki auth credentials
- log retention and storage
- Promtail shipping config
- deployment health thresholds

### Forensics

- processor base URL
- processor callback base URL
- allowed source hosts
- allowed processor base URLs
- optional bearer token secret
- timeout and retry tuning

### Watchlist

- threshold values
- Redis stream settings
- storage/GCS behavior
- upload security policy

### Alert taxonomy

- which alert types belong under `Operational` versus `Suspicious`
- when to use `Load defaults` for missing starter templates
- when to run an explicit backfill so historical alerts and rollups reflect a new category split
- the special-case default that keeps `watchlist_match` under `Suspicious` unless an operator changes it

## 11) Things operators should not change casually

- stream variant names without updating both hub and connector
- MediaMTX auth contract
- device ID / camera ID / agent ID semantics
- internal service TLS / token model
- Redis DB slot assignments across services
- Keycloak admin host without DNS readiness

## 12) Known remaining external dependencies

These are not code bugs, but they still matter operationally:

- the forensics processor integration still needs a real processor endpoint and, if required, a real bearer token secret

## 13) Day-to-day operator commands

Typical commands:

```bash
./vm-setup/start-stack.sh
TARGET_SERVICES="web" ./vm-setup/start-stack.sh
TARGET_SERVICES="api-gateway-alerts,web" ./vm-setup/start-stack.sh
TARGET_SERVICES="forensics-service,watchlist-service" ./vm-setup/start-stack.sh
docker compose -f docker-compose.vm.yml --env-file .env.vm.runtime ps
docker ps
docker logs --tail 200 veyviz-hub-api-gateway-core-1
docker logs --tail 200 veyviz-hub-api-gateway-alerts-1
docker logs --tail 200 veyviz-hub-runtime-config-refresher-1
docker logs --tail 200 veyviz-hub-forensics-service-1
```

Secret bootstrap:

```powershell
pwsh -File vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
```

Retrieve admin gate password:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-idp-admin-basic-auth-password \
  --project=veyviz-phase-3
```

Retrieve Loki password:

```bash
gcloud secrets versions access latest \
  --secret=veyviz-prod-loki-basic-auth-password \
  --project=veyviz-phase-3
```

## 14) Related docs

- VM deployment guide: `docs/deploy-vm.md`
- Keycloak admin host runbook: `docs/keycloak-admin-host-runbook.md`
- Loki/Promtail runbook: `docs/loki-promtail-zero-to-hero-runbook.md`

Connector repo install guides:

- Raspberry Pi ARM64 install guide in the Linux connector repo
- Linux AMD64 install guide in the Linux connector repo

## 15) Recommended mental model

Use this as the simple picture:

- connectors publish camera streams
- topology decides who is allowed to do what
- `api-gateway-core` owns health, websocket tickets, `/ws/alerts`, live state, topology, recordings, watchlist, reports, analytics, and shared internal routes
- `api-gateway-alerts` owns alerts HTTP APIs, alert taxonomy CRUD, and heartbeat ingest
- runtime-config-refresher turns topology into live broker/media config
- MediaMTX routes media
- live-transcoder makes browser HD safe
- the web app reads `sd` / `hd_hevc`
- `hd_ai` remains external/raw
- watchlist and forensics add higher-level application workflows on top
- Loki/Promtail make incidents observable
