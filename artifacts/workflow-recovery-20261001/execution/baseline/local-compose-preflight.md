# Local Compose preflight (sanitized)

Captured 2026-10-02 against HEAD `b275164d7d41117ce8c6681eca31cb682ec16dee`. This is configuration-only evidence. No build or service startup was run. The existing Mongo helper remains owned by the parent task.

## Inputs and engine

- Compose used `docker-compose.vm.yml`, `docker-compose.vm.local-override.yml`, and `compose.safe.override.yml`.
- The operator-provided env file was read at `E:\Quadbridge\Veyviz\Veyviz_mobile_app\veyviz-mobile-app-v1\.env.local.vm`. Resolved configuration values and credentials were not saved. Only allowlisted sender-state classifications below were emitted.
- Docker Desktop Linux engine is available (Docker 29.3.1, confirmed by parent). The only running container observed was the unrelated `veyviz-desktop-ai-rtsp` container.
- The resolved Compose model has 43 services. It does not contain `iam-service`.

## Sender controls

Effective Compose state was checked after both local overlays:

- `alerts-service`: WhatsApp provider `disabled`; Twilio and email flags `false`; AiSensy dry-run `true`; direct and `_FILE` provider credentials blank; SMTP host/user/password/from direct and `_FILE` settings blank.
- `reports-service`: report email flag `false`; SMTP host/user/password/from direct and `_FILE` settings blank. Alert and provider flags are also disabled and provider credentials blank.

These controls cover the Compose alerts and reports services only. The Compose profile omits the IAM service, whose source owns tenant-invitation and Keycloak SMTP setup. `keycloak/realm-demo.json` has a configured `smtpServer` object (host, user, password, sender, and auth fields present). To contain that imported configuration without copying its values into an artifact, the safe overlay marks the entire Compose `hub_net` as `internal: true`; this permits container-to-container traffic but removes the network's external route. Compose config validation confirmed `hub_net.internal=true`. The entire local runtime will therefore lack external egress, including GCS and other third-party APIs; external integrations cannot be accepted from this profile. No Keycloak or IAM-related container was started.

## Ports and bind paths

Local override publishes gateway ports 3001/3002 and topology 7001; the base file also publishes Caddy 80/443, admin proxy 9443, MediaMTX 8554/8888/8889, MQTT 8883, Redis 16379, TURN 3478/5349 and its UDP relay range. The checked host listeners for 80, 443, 9443, 3001, 3002, 7001, 8554, 8888, 8889, 8883, 16379, 3478, 5349, 3100, and 19554 were absent at capture time. Docker reports the unrelated RTSP container mapped to loopback port 19554.

The Compose model has five bind sources that do not currently exist:

- `caddy`: `/var/run/tailscale/tailscaled.sock`
- `forensics-mock-processor`: `E:\vw\veyviz-mobile-app-v2\runtime\forensics-mock-processor`
- `promtail`: `/var/lib/docker/containers` and `/var/run/docker.sock`
- `runtime-config-refresher`: `/var/run/docker.sock`

All other resolved bind sources checked during this preflight existed. The missing Tailscale and Docker socket mounts and absent forensic mock output directory must be resolved or explicitly excluded before full Compose startup.

## Actual Docker bind probe

Docker Desktop 29.3.1/Linux accepted a short-lived container on `network=none`, read-only root filesystem, and no added capabilities, mounting `docker-bind-probe.yml` read-only. The existing local MediaMTX image started with the mounted config and no exposed ports; its task-owned container was stopped and removed. The unrelated `veyviz-desktop-ai-rtsp` container was not changed.

## Canonical verifier feasibility

`pnpm run release:docker:verify` calls `tools/release/deploy-verify.ps1`. That script runs `docker compose up -d --build` for the entire selected Compose set before waiting on HTTPS login/health/token-rejection/root-redirect checks, running the runtime SLO/security check, and launching the Web release-signoff Playwright suite. It writes release evidence under `artifacts/releases`. With the default compose argument it does not include the task-owned safe overlay or local port override. It was not run: a full build/start is beyond a bind probe, the required safe overlay must be passed explicitly, five bind paths are unresolved, and the source tree is still being edited. A later invocation would need `-EnvFile` set to the operator-provided v1 file and `-ComposeFiles` containing the base, local override, and safe overlay files.
