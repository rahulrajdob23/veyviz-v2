# Kubernetes Image Build Inventory

Scope: every `Deployment`, `StatefulSet`, `DaemonSet`, `Job`, and `CronJob` with a container image under `deploy/k8s/**`.

No images were built or pushed for this inventory.

## Summary

- Workload image entries: 32
- Real image gaps: 22 workload entries, 18 unique scaffold image names
- Local smoke fake image: `registry.k8s.io/e2e-test-images/agnhost:2.53`
- Local smoke fake coverage: `web`, `api-gateway-core`, `topology-service`, `keycloak`, and `runtime-config-controller`
- Synthetic/test media proof image: `ghcr.io/linuxserver/ffmpeg:7.1.1` publishes generated lavfi media only; it is not a production workload image
- Unwired duplicate media manifests: `deploy/k8s/base/media/runtime-config-consumers.yaml` repeats `vernemq`, `cloud-processor`, and `live-transcoder`; `deploy/k8s/base/kustomization.yaml` currently wires `live-video`, not `media`

## Inventory

| Workload                             | Package / Service                                        | Dockerfile                                      | Build Command                                                  | Manifest                                                                    | Image                                                | Local Smoke Fake | Real Image Missing |
| ------------------------------------ | -------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------- | ------------------ |
| Deployment/alerts-service            | `@veyviz/alerts`                                         | `services/alerts/Dockerfile`                    | `pnpm --filter @veyviz/alerts run build`                       | `deploy/k8s/base/alerts/alerts-service/deployment.yaml`                     | `alerts-service:phase-1-scaffold`                    | no               | yes                |
| Deployment/api-gateway-alerts        | `@veyviz/api-gateway`                                    | `services/api-gateway/Dockerfile`               | `pnpm --filter @veyviz/api-gateway run build`                  | `deploy/k8s/base/alerts/api-gateway-alerts/deployment.yaml`                 | `api-gateway:phase-1-scaffold`                       | no               | yes                |
| Deployment/analytics-service         | `@veyviz/analytics`                                      | `services/analytics/Dockerfile`                 | `pnpm --filter @veyviz/analytics run build`                    | `deploy/k8s/base/analytics/analytics-service/deployment.yaml`               | `analytics-service:phase-1-scaffold`                 | no               | yes                |
| Deployment/ingest-api                | `missing service: external-ingest-api`                   | `missing`                                       | `unknown`                                                      | `deploy/k8s/base/external-ingest/ingest-api/deployment.yaml`                | `external-ingest-api:phase-1-scaffold`               | no               | yes                |
| Deployment/ingest-bootstrap          | `missing service: external-ingest-bootstrap`             | `missing`                                       | `unknown`                                                      | `deploy/k8s/base/external-ingest/ingest-bootstrap/deployment.yaml`          | `external-ingest-bootstrap:phase-1-scaffold`         | no               | yes                |
| Deployment/forensics-service         | `@veyviz/forensics`                                      | `services/forensics/Dockerfile`                 | `pnpm --filter @veyviz/forensics run build`                    | `deploy/k8s/base/forensics/forensics-service/deployment.yaml`               | `forensics-service:phase-1-scaffold`                 | no               | yes                |
| Job/forensics-migrate                | `@veyviz/forensics`                                      | `services/forensics/Dockerfile`                 | `pnpm --filter @veyviz/forensics run build`                    | `deploy/k8s/base/forensics/forensics-migrate-job.yaml`                      | `forensics-service:phase-1-scaffold`                 | no               | yes                |
| Deployment/integration-dispatcher    | `@veyviz/integration-dispatcher`                         | `services/integration-dispatcher/Dockerfile`    | `docker build -f services/integration-dispatcher/Dockerfile .` | `deploy/k8s/base/integrations/integration-dispatcher/deployment.yaml`       | `integration-dispatcher:phase-1-scaffold`            | no               | yes                |
| Deployment/cloud-processor           | `services/cloud-processor`                               | `services/cloud-processor/Dockerfile`           | `docker build -f services/cloud-processor/Dockerfile .`        | `deploy/k8s/base/live-video/cloud-processor/workload.yaml`                  | `cloud-processor:phase-1-scaffold`                   | no               | yes                |
| Deployment/live-transcoder           | `services/live-transcoder`                               | `services/live-transcoder/Dockerfile`           | `docker build -f services/live-transcoder/Dockerfile .`        | `deploy/k8s/base/live-video/live-transcoder/workload.yaml`                  | `live-transcoder:phase-1-scaffold`                   | no               | yes                |
| Deployment/mediamtx                  | `external: bluenviron/mediamtx`                          | `n/a`                                           | `n/a`                                                          | `deploy/k8s/base/live-video/mediamtx/workload.yaml`                         | `bluenviron/mediamtx:1.15.5`                         | no               | no                 |
| Deployment/mqtt-bridge               | `@veyviz/mqtt-bridge`                                    | `services/mqtt-bridge/Dockerfile`               | `pnpm --filter @veyviz/mqtt-bridge run build`                  | `deploy/k8s/base/live-video/mqtt-bridge/workload.yaml`                      | `mqtt-bridge:phase-1-scaffold`                       | no               | yes                |
| Deployment/signaling                 | `@veyviz/signaling`                                      | `services/signaling/Dockerfile`                 | `pnpm --filter @veyviz/signaling run build`                    | `deploy/k8s/base/live-video/signaling/workload.yaml`                        | `signaling:phase-1-scaffold`                         | no               | yes                |
| Deployment/turn                      | `external: coturn/coturn`                                | `n/a`                                           | `n/a`                                                          | `deploy/k8s/base/live-video/turn/workload.yaml`                             | `coturn/coturn:4.5.2`                                | no               | no                 |
| StatefulSet/vernemq                  | `external: vernemq/vernemq`                              | `n/a`                                           | `n/a`                                                          | `deploy/k8s/base/live-video/vernemq/workload.yaml`                          | `vernemq/vernemq:1.13.0`                             | no               | no                 |
| Deployment/cloud-processor           | `services/cloud-processor`                               | `services/cloud-processor/Dockerfile`           | `docker build -f services/cloud-processor/Dockerfile .`        | `deploy/k8s/base/media/runtime-config-consumers.yaml`                       | `cloud-processor:phase-1-scaffold`                   | no               | yes                |
| Deployment/live-transcoder           | `services/live-transcoder`                               | `services/live-transcoder/Dockerfile`           | `docker build -f services/live-transcoder/Dockerfile .`        | `deploy/k8s/base/media/runtime-config-consumers.yaml`                       | `live-transcoder:phase-1-scaffold`                   | no               | yes                |
| StatefulSet/vernemq                  | `external: vernemq/vernemq`                              | `n/a`                                           | `n/a`                                                          | `deploy/k8s/base/media/runtime-config-consumers.yaml`                       | `vernemq/vernemq:1.13.0`                             | no               | no                 |
| Deployment/api-gateway-core          | `@veyviz/api-gateway`                                    | `services/api-gateway/Dockerfile`               | `pnpm --filter @veyviz/api-gateway run build`                  | `deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml`            | `api-gateway:phase-1-scaffold`                       | yes              | yes                |
| Deployment/device-identity-service   | `@veyviz/device-identity`                                | `services/device-identity/Dockerfile`           | `pnpm --filter @veyviz/device-identity run build`              | `deploy/k8s/base/platform-core/device-identity/deployment.yaml`             | `device-identity-service:phase-1-scaffold`           | no               | yes                |
| Deployment/keycloak                  | `external: gcr.io/cloud-sql-connectors/cloud-sql-proxy`  | `n/a`                                           | `n/a`                                                          | `deploy/k8s/base/platform-core/keycloak/deployment.yaml`                    | `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3` | yes              | no                 |
| Deployment/keycloak                  | `external: quay.io/keycloak/keycloak`                    | `n/a`                                           | `n/a`                                                          | `deploy/k8s/base/platform-core/keycloak/deployment.yaml`                    | `quay.io/keycloak/keycloak:24.0.4`                   | yes              | no                 |
| Deployment/operations-ledger-service | `@veyviz/operations-ledger`                              | `services/operations-ledger/Dockerfile`         | `pnpm --filter @veyviz/operations-ledger run build`            | `deploy/k8s/base/platform-core/operations-ledger/deployment.yaml`           | `operations-ledger-service:phase-1-scaffold`         | no               | yes                |
| Deployment/tenancy-service           | `@veyviz/tenancy`                                        | `services/tenancy/Dockerfile`                   | `pnpm --filter @veyviz/tenancy run build`                      | `deploy/k8s/base/platform-core/tenancy/deployment.yaml`                     | `tenancy-service:phase-1-scaffold`                   | no               | yes                |
| Deployment/topology-service          | `@veyviz/topology`                                       | `services/topology/Dockerfile`                  | `pnpm --filter @veyviz/topology run build`                     | `deploy/k8s/base/platform-core/topology-service/deployment.yaml`            | `topology-service:phase-1-scaffold`                  | yes              | yes                |
| Deployment/web                       | `@veyviz/web`                                            | `apps/web/Dockerfile`                           | `pnpm --filter @veyviz/web run build`                          | `deploy/k8s/base/platform-core/web/deployment.yaml`                         | `web:phase-1-scaffold`                               | yes              | yes                |
| Deployment/recordings-service        | `@veyviz/recordings`                                     | `services/recordings/Dockerfile`                | `pnpm --filter @veyviz/recordings run build`                   | `deploy/k8s/base/recordings/recordings-service/deployment.yaml`             | `recordings-service:phase-1-scaffold`                | no               | yes                |
| Deployment/clamav                    | `external: clamav/clamav`                                | `n/a`                                           | `n/a`                                                          | `deploy/k8s/base/reports/clamav.yaml`                                       | `clamav/clamav:stable`                               | no               | no                 |
| Deployment/reports-service           | `@veyviz/reports`                                        | `services/reports/Dockerfile`                   | `pnpm --filter @veyviz/reports run build`                      | `deploy/k8s/base/reports/reports-service/deployment.yaml`                   | `reports-service:phase-1-scaffold`                   | no               | yes                |
| Deployment/runtime-config-controller | `@veyviz/runtime-config-controller`                      | `services/runtime-config-controller/Dockerfile` | `pnpm --filter @veyviz/runtime-config-controller run build`    | `deploy/k8s/base/runtime-config-controller/deployment.yaml`                 | `runtime-config-controller:phase-1-scaffold`         | yes              | yes                |
| Deployment/watchlist-service         | `@veyviz/watchlist`                                      | `services/watchlist/Dockerfile`                 | `pnpm --filter @veyviz/watchlist run build`                    | `deploy/k8s/base/watchlist/watchlist-service/deployment.yaml`               | `watchlist-service:phase-1-scaffold`                 | no               | yes                |
| Deployment/synthetic-rtsp-source     | `synthetic test media proof: ghcr.io/linuxserver/ffmpeg` | `n/a`                                           | `n/a`                                                          | `deploy/k8s/overlays/media-proof/synthetic-rtsp/synthetic-rtsp-source.yaml` | `ghcr.io/linuxserver/ffmpeg:7.1.1`                   | no               | no                 |

## Image Gaps

Missing real image refs:

- `alerts-service:phase-1-scaffold`
- `api-gateway:phase-1-scaffold`
- `analytics-service:phase-1-scaffold`
- `device-identity-service:phase-1-scaffold`
- `external-ingest-api:phase-1-scaffold`
- `external-ingest-bootstrap:phase-1-scaffold`
- `forensics-service:phase-1-scaffold`
- `integration-dispatcher:phase-1-scaffold`
- `cloud-processor:phase-1-scaffold`
- `live-transcoder:phase-1-scaffold`
- `mqtt-bridge:phase-1-scaffold`
- `operations-ledger-service:phase-1-scaffold`
- `signaling:phase-1-scaffold`
- `topology-service:phase-1-scaffold`
- `web:phase-1-scaffold`
- `recordings-service:phase-1-scaffold`
- `reports-service:phase-1-scaffold`
- `runtime-config-controller:phase-1-scaffold`
- `watchlist-service:phase-1-scaffold`

Build source gaps:

- `Deployment/ingest-api`: no `apps/*` or `services/*` package, no Dockerfile found.
- `Deployment/ingest-bootstrap`: no `apps/*` or `services/*` package, no Dockerfile found.

External upstream images with real tags:

- `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3`
- `quay.io/keycloak/keycloak:24.0.4`
- `bluenviron/mediamtx:1.15.5`
- `clamav/clamav:stable`
- `coturn/coturn:4.5.2`
- `vernemq/vernemq:1.13.0`

Synthetic/test media proof images:

- `ghcr.io/linuxserver/ffmpeg:7.1.1`: synthetic RTSP publisher for generated lavfi media only; not a production workload image.

## Validation

Run:

```powershell
node tools/k8s/validate-image-inventory.mjs
```

The validator rescans `deploy/k8s/**`, maps workload images to workspace packages and Dockerfiles, and requires this document to contain a matching row for every workload image entry.
