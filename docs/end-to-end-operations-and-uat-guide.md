# End-to-End Operations, UAT, and Customization Guide

> **Historical VM-era handover.** Preserve this document for product behavior
> and legacy/local validation context. Its VM deployment commands are not a
> production runbook; production uses `vevyiz-tenants` GKE through Cloud Build,
> Terraform, and Helm as documented in
> `docs/terraform-helm-product-deployment.md`.

Last updated: April 11, 2026

Use this document as the single handover for:

- what changed in the product during this rollout
- how Operations configures the platform end to end
- how a user or QA person runs UAT
- which variables must be customized for a different deployment or customer
- what each important setting actually does

This guide complements, not replaces, the more focused runbooks:

- `docs/deploy-vm.md`
- `docs/keycloak-admin-host-runbook.md`
- `docs/loki-promtail-zero-to-hero-runbook.md`
- `docs/ops-and-user-handover.md`
- Linux connector guides in the Linux connector repo:
  - `docs/INSTALL_RPI_ARM64.md`
  - `docs/INSTALL_LINUX_AMD64.md`

## 1) What changed across this whole rollout

This work changed the platform in seven important ways:

1. Browser HD no longer depends on connector-side heavy transcoding.
2. Viewer HD now uses `hd_source` internally, and hub-side `live-transcoder` produces browser-facing `hd_hevc`.
3. `hd_ai` remains separate for external RTSP readers such as VLC, OpenCV, or downstream AI services.
4. New device registration and mapping now has stronger runtime-config and ACL observability.
5. VM deployment now verifies service health instead of stopping at `docker compose up`.
6. Linux connector installation is documented separately for Raspberry Pi ARM64 and Linux AMD64.
7. The VM stack now includes newer services and operational plumbing:
   - `watchlist-service`
   - `forensics-service`
   - `loki`
   - `promtail`
   - Keycloak admin outer gate

## 2) End-to-end product architecture

### Live video paths

- `sd`
  - default live stream for normal browser playback and SD frame processing
- `hd_source`
  - internal connector-published viewer HD source
- `hd_hevc`
  - browser-facing HD output after hub-side conversion/remux
- `hd_ai`
  - raw/external HD RTSP path for non-browser consumers

### Current HD flow

1. User opens Live and clicks `HD`.
2. Hub requests viewer HD from the connector.
3. Connector publishes `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_source`.
4. `live-transcoder` watches `hd_source`.
5. If the source is already browser-safe H.264/yuv420p, it copies/remuxes.
6. If the source is HEVC or another incompatible format, it transcodes.
7. `live-transcoder` republishes the result to `tenants/{tenantId}/agents/{agentId}/{cameraId}/hd_hevc`.
8. Browser playback stays on `hd_hevc`.

### Why this matters

- weak edge devices stay lighter
- browser compatibility is centralized
- `hd_ai` is no longer supposed to be the browser fallback
- the connector bundle is reusable across Pi, Linux, and Windows while the hub owns browser-HD compatibility

## 3) What Operations configures end to end

Operations owns four layers:

1. Platform environment and secrets
2. VM deployment and service health
3. Device enrollment, mapping, and connector installs
4. Feature-specific runtime settings

### 3.1 Platform environment and secrets

Operations must configure:

- public hosts and DNS
- TLS issuance model
- Keycloak admin gate credentials
- Redis, TURN, MediaMTX, and internal service secrets
- optional processor/logging credentials

Base deployment files:

- `.env.vm`
- `vm-setup/initialize-secret-manager.ps1`
- `vm-setup/render-runtime-env.sh`
- `vm-setup/start-stack.sh`
- `vm-setup/deploy-code.ps1`

### 3.2 VM deployment

Recommended production sequence:

1. Transfer code to the VM.
2. Bootstrap or refresh managed secrets.
3. Render `.env.vm.runtime` from `.env.vm` plus Secret Manager.
4. Restart the stack through `start-stack.sh`.
5. Verify critical service health.

Use:

```powershell
pwsh -File vm-setup/deploy-code.ps1 -PROJECT_ID veyviz-phase-3
pwsh -File vm-setup/initialize-secret-manager.ps1 -ProjectId veyviz-phase-3 -SecretPrefix veyviz-prod
```

Then on the VM:

```bash
./vm-setup/start-stack.sh
```

Important `deploy-code.ps1` behavior:

- by default it intentionally excludes `.env.vm`
- that is a safety feature so code pushes do not silently overwrite the VM's production environment file
- use `-IncludeEnvVm` only when you intentionally want to push `.env.vm` changes to the VM

This behavior is now surfaced more clearly:

- the script prints an explicit warning when `.env.vm` exists locally but is being excluded

### 3.3 Device onboarding and connector rollout

Operations must:

1. create or verify the device record
2. download a fresh `enrollment-package.json`
3. ensure device-to-agent and device-to-camera mappings are correct
4. install the correct bundle on the host
5. validate streaming and state publication

Bundle guides:

- Raspberry Pi ARM64:
  - `E:\Quadbridge\Veyviz\[LINUX]Veyviz_camera_connector_agent\docs\INSTALL_RPI_ARM64.md`
- Linux AMD64:
  - `E:\Quadbridge\Veyviz\[LINUX]Veyviz_camera_connector_agent\docs\INSTALL_LINUX_AMD64.md`

## 4) Feature-by-feature operator configuration

### 4.1 Public app and identity

Operations configures:

- `APP_HOST`
- `KEYCLOAK_PUBLIC_HOST`
- `KEYCLOAK_ADMIN_PUBLIC_HOST`
- `NEXT_PUBLIC_*` browser URLs
- Keycloak admin outer gate secret pair

What this controls:

- user login and logout
- browser routing
- admin host split between public app and admin console
- whether admins authenticate through the outer gate before seeing Keycloak admin

Current admin-host behavior:

- `http://idp-admin.veyviz.com/` redirects to HTTPS
- `https://idp-admin.veyviz.com/` redirects to `/keycloak/admin/master/console/`
- the outer Caddy gate protects the console entry path
- Keycloak's own internal admin API calls are not supposed to be blocked by that outer gate
- browsers may cache the outer Basic Auth credentials, so repeat visits may not always show the popup again

### 4.2 Live SD, HD, and `hd_ai`

Operations configures:

- MediaMTX bases and public exposure
- WHEP base
- HD TTLs and retry timings
- connector camera mappings and RTSP URLs
- live-transcoder timing knobs

What this controls:

- how quickly SD appears
- how HD is requested and how long it stays alive
- whether weak devices offload HD conversion to the hub
- whether external RTSP consumers use `hd_ai`

Current production notes:

- the browser keeps viewer-HD alive by renewing the request before TTL expiry
- `LIVE_HD_MAX_TTL_SEC` caps any requested viewer-HD lease
- `live-transcoder` is currently sized at `1536m` on the VM with the tuned
  `LIVE_TRANSCODER_*` values from `.env.vm.example`
- if the dashboard says cameras are online, that means fresh live-state updates
  are arriving; it does not mean viewer HD or `hd_ai` is active

### 4.3 Watchlist

Operations configures:

- Redis connectivity
- storage bucket behavior
- upload controls
- service health

What this controls:

- watchlist asset ingestion
- matching data availability
- how long data stays in working storage

Actual visibility model:

- watchlist is tenant-shared, not private to the uploader
- if a user has `watchlist.people.read`, they can see watchlist entries and face images for that tenant
- write/delete visibility still depends on IAM permissions

### 4.4 Forensics

Operations configures:

- `FORENSICS_ALLOWED_SOURCE_HOSTS`
- `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`
- `FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS`
- `FORENSICS_PROCESSOR_BASE_URL`
- `FORENSICS_PROCESSOR_CALLBACK_BASE_URL`
- `FORENSICS_CALLBACK_CLIENT_ID`
- `FORENSICS_PROCESSOR_TIMEOUT_MS`
- `FORENSICS_PROCESSOR_RETRIES`
- optional `FORENSICS_PROCESSOR_BEARER_TOKEN`

What this controls:

- which evidence sources are allowed
- which external processor endpoints are trusted
- whether the outbound processor allowlist is enforced or bypassed
- where the forensics service sends jobs
- where the external processor calls back
- timeout and retry behavior
- whether the processor call includes bearer auth

Actual visibility and callback model:

- the initiating user can read their own searches
- camera-scoped searches may also be readable by other same-tenant users who both:
  - have `forensics.searches.read`
  - and already have access to that camera scope
- approved-URL / non-camera-scoped searches are effectively owner-only
- callback writes are accepted only from the configured machine client in `FORENSICS_CALLBACK_CLIENT_ID`
- current live value is `veyviz-processor`

Important clarification:

- `FORENSICS_PROCESSOR_BEARER_TOKEN` is not automatically a Keycloak JWT token
- by default it should be treated as an optional service-to-service bearer secret for the external processor API
- leave it blank if the processor does not require bearer authentication
- if the processor uses OIDC, then a separate token-acquisition design must be implemented explicitly; this variable is not doing that automatically

Current UI behavior:

- forensics is now websocket-first for result/status updates
- the processor callback updates backend state
- the hub pushes that update to the initiating browser session
- slower polling remains only as a fallback if websocket is unavailable

### 4.5 Logging and observability

Operations configures:

- `LOKI_BASIC_AUTH_USER`
- `LOKI_BASIC_AUTH_HASH`
- log retention/storage policy in Loki config
- Grafana datasource onboarding outside this compose stack

What this controls:

- whether external users can query `/logs`
- how Grafana or other readers authenticate
- how much logging history is retained on the VM

Audience:

- operators, SREs, and auditors use Loki/Promtail
- normal end users do not directly use these services

### 4.6 TLS issuer behavior

Operations configures:

- `CADDY_TLS_ISSUER_DIRECTIVE`

What this controls:

- whether Caddy uses a custom issuer directive
- blank means "use the default public ACME flow"

For the current deployment:

- leaving it blank is valid
- it is no longer an unresolved runtime gap

## 5) Variables that must be customized for a new customer or environment

These are the high-signal settings that normally change per deployment.

| Category     | Variable                                        | What to set                     | What it affects                                                                                          |
| ------------ | ----------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Public hosts | `APP_HOST`                                      | public app hostname             | browser routing, API routing, TLS                                                                        |
| Public hosts | `KEYCLOAK_PUBLIC_HOST`                          | public Keycloak base host       | browser auth URLs                                                                                        |
| Public hosts | `KEYCLOAK_ADMIN_PUBLIC_HOST`                    | dedicated admin hostname        | Keycloak admin split-host access                                                                         |
| Public hosts | `NEXT_PUBLIC_*` URLs                            | customer-facing public URLs     | browser clients                                                                                          |
| Admin gate   | `KEYCLOAK_ADMIN_BASIC_AUTH_USER`                | outer gate username             | admin-host first credential prompt                                                                       |
| Admin gate   | `KEYCLOAK_ADMIN_BASIC_AUTH_HASH`                | bcrypt hash from Secret Manager | outer admin gate validation                                                                              |
| TURN         | `TURN_EXTERNAL_IP`                              | VM public IP                    | WebRTC/TURN connectivity                                                                                 |
| Media        | `MEDIA_MTX_WEBRTC_EXTERNAL_HOST`                | public playback host            | browser media negotiation                                                                                |
| Media        | `MEDIA_MTX_RTSP_PUBLIC_BASE`                    | private/public RTSP base        | RTSP consumer access                                                                                     |
| Media        | `NEXT_PUBLIC_HD_TTL_SEC`                        | HD lease time                   | viewer HD lifetime                                                                                       |
| Media        | `LIVE_TRANSCODER_*`                             | timing knobs                    | HD readiness, debounce, probe behavior                                                                   |
| Redis        | `REDIS_PASSWORD`                                | Secret Manager-managed value    | all Redis-backed services                                                                                |
| Forensics    | `FORENSICS_ALLOWED_SOURCE_HOSTS`                | allowlisted sources             | which evidence sources may be processed                                                                  |
| Forensics    | `FORENSICS_ALLOWED_PROCESSOR_BASE_URLS`         | allowed processor bases         | outbound processor allowlist                                                                             |
| Forensics    | `FORENSICS_ENFORCE_ALLOWED_PROCESSOR_BASE_URLS` | `true` or `false`               | whether strict processor allowlist matching is enforced; keep `true` for production/ASVS-aligned posture |
| Forensics    | `FORENSICS_PROCESSOR_BASE_URL`                  | actual processor API base       | real processor integration                                                                               |
| Forensics    | `FORENSICS_PROCESSOR_CALLBACK_BASE_URL`         | public callback base            | processor-to-hub callbacks                                                                               |
| Forensics    | `FORENSICS_PROCESSOR_BEARER_TOKEN`              | optional service bearer secret  | auth for processor API                                                                                   |
| Forensics    | `FORENSICS_CALLBACK_CLIENT_ID`                  | dedicated machine client id     | which callback client identity is trusted to post results                                                |
| Logging      | `LOKI_BASIC_AUTH_USER`                          | log-reader username             | external Loki auth                                                                                       |
| Logging      | `LOKI_BASIC_AUTH_HASH`                          | log-reader bcrypt hash          | external Loki auth                                                                                       |
| TLS          | `CADDY_TLS_ISSUER_DIRECTIVE`                    | optional issuer override        | certificate issuance policy                                                                              |
| Deployment   | `GCP_PROJECT_ID`                                | production GCP project          | secret fetch/render                                                                                      |
| Deployment   | `GCP_SECRET_PREFIX`                             | secret prefix                   | runtime secret lookup                                                                                    |

## 6) Settings that are already handled for the current VM

These items are already solved in the current code/deploy flow and do not require emergency manual fixes every time.

### Loki basic auth

Now handled by:

- `vm-setup/initialize-secret-manager.ps1`
- `vm-setup/render-runtime-env.sh`

Current intended behavior:

- plaintext password lives in Secret Manager as `${prefix}-loki-basic-auth-password`
- bcrypt hash lives in Secret Manager as `${prefix}-loki-basic-auth-hash`
- runtime consumes the hash
- operators retrieve the plaintext password only when onboarding Grafana or another log reader

### Caddy TLS issuer directive

Now handled by:

- explicit rendering of `CADDY_TLS_ISSUER_DIRECTIVE`

Current intended behavior:

- blank is acceptable
- blank means default Caddy public ACME flow
- no immediate action is required unless you want a custom issuer

### `.env.vm` transfer behavior

Now handled by:

- `vm-setup/deploy-code.ps1`

Current intended behavior:

- `.env.vm` stays excluded by default for safety
- operators must opt in with `-IncludeEnvVm` when pushing environment-file changes is intentional
- the script now warns clearly about this default

## 7) UAT: what a user or QA person does

### 7.1 Login and identity UAT

1. Open the public app host.
2. Confirm login page loads.
3. Sign in with a normal user.
4. Confirm tenant, menu visibility, and role-based access are correct.

Expected:

- public app login works
- Keycloak realm metadata remains reachable on the public host
- Keycloak admin console is not exposed on the public host
- `idp-admin.veyviz.com` redirects to the admin console path and challenges for the outer gate on the console entry path

### 7.2 Live SD UAT

1. Open the Live page.
2. Choose a camera.
3. Verify SD starts quickly.

Expected:

- player connects
- no raw backend error text is shown
- user-friendly messages appear if playback is delayed or interrupted

### 7.3 Live HD UAT

1. From Live, click `HD`.
2. Keep the player open for at least 10 to 15 seconds.
3. Confirm HD becomes available.
4. Switch back to SD and then back to HD again.

Expected:

- connector publishes `hd_source`
- `live-transcoder` produces `hd_hevc`
- browser consumes `hd_hevc`
- player shows user-friendly preparation/interruption messages, not backend exception text

### 7.4 External `hd_ai` UAT

1. Use VLC, ffprobe, or OpenCV against the `hd_ai` path.
2. Trigger Live HD in the browser.
3. Confirm the external `hd_ai` path still remains available.

Expected:

- `hd_ai` is for external RTSP readers
- browser HD is independent of `hd_ai`

### 7.5 Watchlist UAT

1. Open the Watchlist UI.
2. Upload a valid watchlist item or image as supported by the UI.
3. Confirm it appears in the system.
4. Sign in as another same-tenant user who has watchlist read permission.
5. Confirm that second user can also see the shared watchlist entry.
6. Confirm service health and persistence behavior if the feature is enabled for the tenant.

Expected:

- uploads succeed
- the service is healthy
- watchlist visibility is tenant-shared for users with read permission
- no backend 5xx or Redis/storage failures surface to the user

### 7.6 Forensics UAT

1. Open the Forensics UI.
2. Submit a supported query or evidence request.
3. Confirm the request is accepted.
4. If a real external processor is configured, confirm a callback arrives and the active browser session receives the updated result without manual refresh.

Expected:

- the service is reachable and healthy
- requests only succeed for allowlisted source hosts and processor bases
- callback identity must match `FORENSICS_CALLBACK_CLIENT_ID`
- search state is pushed back to the initiating browser session over websocket, with slower polling only as fallback
- camera-scoped searches are readable only by the owner or another properly authorized camera-scoped user
- approved-URL / non-camera-scoped searches are effectively owner-only
- placeholder/example processor URLs are not enough for real job execution

### 7.7 Logging UAT

1. Generate a known app request such as `/api/healthz`.
2. Search for the corresponding logs in Grafana Explore through Loki.

Expected:

- logs appear through the configured Loki datasource
- the `service` label is available

## 8) Operator acceptance checklist

Before calling a release complete, Operations should verify:

- `api-gateway-core` healthy
- `topology-service` healthy
- `runtime-config-refresher` healthy
- `watchlist-service` healthy
- `forensics-service` healthy
- `mqtt`, `mqtt-bridge`, and `signaling` healthy
- `mediamtx` and `live-transcoder` running
- `loki` and `promtail` running
- login works on public host
- bare admin host redirects to the console path
- unauthenticated console path returns `401`
- a normal user can play `sd`
- `HD` produces `hd_hevc`
- external `hd_ai` can be consumed by an RTSP client

## 9) Current known external dependency gaps

These are not code bugs in the repo, but they still matter in production:

- forensics still needs a real external processor endpoint if real processor-backed jobs are required
- if you want the public admin host to be IP-restricted in addition to the outer basic-auth gate, you still need to tune `KEYCLOAK_ADMIN_ALLOWED_IPS` to your real office or VPN CIDRs

## 10) Direct answers to the questions that came up during rollout

### "Was `deploy-code.ps1` updated so `.env.vm` does not surprise us again?"

Yes.

What changed:

- `.env.vm` is still excluded by default on purpose
- `-IncludeEnvVm` exists for intentional env-file pushes
- the script now prints a warning when `.env.vm` exists locally but is being excluded

So the default behavior is still safe, but it is now more explicit.

### "Didn't you set the forensics processor values?"

Yes, placeholder values were set so the service could start cleanly and the end-to-end VM stack could come up.

Those values are not the same as a real production processor integration.

`FORENSICS_ALLOWED_PROCESSOR_BASE_URLS` and `FORENSICS_PROCESSOR_BASE_URL` must be changed to the real processor API base when that external processor exists.

### "Is `FORENSICS_PROCESSOR_BEARER_TOKEN` a Keycloak JWT token?"

No, not by default.

It should be treated as an optional service-to-service bearer secret for the external processor API. If the processor later adopts OIDC, that is a separate design and should not be assumed from this variable name alone.

### "Are watchlist uploads private to the uploader?"

No.

Watchlist is a tenant-shared registry. If another user in the same tenant has watchlist read permission, they can also see the uploaded person and face images.

Forensics results are tighter than watchlist entries:

- camera-scoped searches follow IAM plus camera scope
- approved-URL / non-camera-scoped searches are effectively owner-only

### "What do I need to do for `LOKI_BASIC_AUTH_USER`, `LOKI_BASIC_AUTH_HASH`, and `CADDY_TLS_ISSUER_DIRECTIVE`?"

For the current VM:

- `LOKI_BASIC_AUTH_USER`
  - already handled
  - default runtime user is `logsadmin`
- `LOKI_BASIC_AUTH_HASH`
  - already handled through Secret Manager bootstrap and runtime rendering
- `CADDY_TLS_ISSUER_DIRECTIVE`
  - already handled
  - blank is valid and means default public ACME behavior

So the normal operator action is:

- do nothing for those unless you intentionally want a different log-reader username, a rotated Loki password, or a custom Caddy issuer

## 11) Recommended reading order

1. this guide
2. `docs/deploy-vm.md`
3. `docs/keycloak-admin-host-runbook.md`
4. `docs/loki-promtail-zero-to-hero-runbook.md`
5. `docs/ops-and-user-handover.md`
6. Linux connector install guide for the target host type
