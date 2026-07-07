# GKE Image Build And Push Plan

This plan converts the Day 2 Kubernetes image inventory into a build/push readiness queue for the future GKE runtime lane. It is planning and validation only.

Original planning guardrail: No images were built or pushed for this plan.
Local no-push build and scan evidence has since been captured below.
No images were pushed by this lane.
No registry credentials are stored or referenced here.
Do not change live deployment manifests in this lane.

Use `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>:<GIT_SHA>` for future mutable tag build refs and pin approved overlays to an immutable digest after publish verification. The actual host, repository, project, and credentials remain operator-provided inputs outside Git.

## Summary

- Workload image entries under `deploy/k8s/**`: 32
- Application workload entries that can be built from the repo now: 21
- Unique application image names that can be built now: 17
- Workload entries blocked by missing source or Dockerfile: 2
- Unique blocked image names: 2
- External or test-only no-local-build entries: 9
- Real GKE deployment remains blocked while any `:phase-1-scaffold` image is present in a real workload manifest.

## Build And Push Rules

1. Build from the repo root so each Dockerfile sees the same monorepo context.
2. Run the package build command first when one is known, then run the container build with `docker build -f <Dockerfile> -t <ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>:<GIT_SHA> .`.
3. Do not push in Lane 1. Future push work must use operator-provided registry auth outside Git.
4. Do not add real registry hosts, project IDs, credentials, or secret values to docs, manifests, scripts, logs, or evidence.
5. Do not change live deployment manifests in this lane. Image replacement belongs to a later digest-pinning lane after build and publish evidence exists.
6. External upstream images require owner approval, vulnerability review, mirror/sign policy, and digest capture. They do not require local Dockerfile creation.
7. The synthetic RTSP image is a test-only media proof publisher. It must not be treated as a production application image.

## Lane 1B Local No-Push Builder

`tools/k8s/build-local-application-images.ps1` provides the local-only execution surface for the 16 unique buildable application images in this inventory.

Supported modes:

```powershell
powershell -File tools/k8s/build-local-application-images.ps1 -List
powershell -File tools/k8s/build-local-application-images.ps1 -Image runtime-config-controller
powershell -File tools/k8s/build-local-application-images.ps1 -All
```

The script only tags images as `veyviz-local/<IMAGE_NAME>:phase3-local-build`, writes logs under `artifacts/image-build/<timestamp>/`, and does not push to any registry. Registry publish, signing, scan evidence, and digest pinning remain later lanes.

The local builder prebuilds workspace libraries needed by package builds (`@veyviz/shared` and `@veyviz/runtime-config`) before image builds. Node images build from the repo root. Standalone Python images (`cloud-processor` and `live-transcoder`) use their service-local Docker build context so their existing Docker Compose Dockerfiles remain compatible.

Current Lane 1B validation on this workstation:

- Catalog list mode returned 15 approved local image targets before `device-identity-service` was added.
- Docker Desktop Linux engine was started locally and reported Docker daemon version `29.3.1`.
- `pnpm install --frozen-lockfile` exited 0 after the product merge-forward dependency updates.
- Full no-push local build matrix passed for the earlier 15 buildable image targets: 15 checked, 15 built, 0 failed, 0 blocked, 0 skipped.
- Full build evidence was written to `artifacts/image-build/20260514-042116/`.
- Follow-up targeted rebuild evidence was written after hardening `api-gateway`, `reports-service`, `cloud-processor`, and `live-transcoder`.
- SBOM generation and `grype --fail-on critical` scan evidence passed for those 15 local image tags at `artifacts/image-release-local/20260514-124053-current-critical-scan/`.
- `device-identity-service` is now the 16th buildable image target and still needs fresh no-push build, SBOM, scan, signing, push, digest, and rollout evidence before it can satisfy live deployment readiness.
- `operations-ledger-service` is now the 17th buildable image target and still needs fresh no-push build, SBOM, scan, signing, push, digest, private DB runtime ownership, and rollout evidence before it can satisfy live deployment readiness.
- No images were pushed in this lane.

## Workload Readiness Inventory

| Workload                             | Manifest                                                                    | Current Image                                        | Source Path                                             | Dockerfile                                      | Build Command                                                  | Can Build Now | Blocker                                                                                   |
| ------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------- |
| Deployment/alerts-service            | `deploy/k8s/base/alerts/alerts-service/deployment.yaml`                     | `alerts-service:phase-1-scaffold`                    | `services/alerts`                                       | `services/alerts/Dockerfile`                    | `pnpm --filter @veyviz/alerts run build`                       | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/api-gateway-alerts        | `deploy/k8s/base/alerts/api-gateway-alerts/deployment.yaml`                 | `api-gateway:phase-1-scaffold`                       | `services/api-gateway`                                  | `services/api-gateway/Dockerfile`               | `pnpm --filter @veyviz/api-gateway run build`                  | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/analytics-service         | `deploy/k8s/base/analytics/analytics-service/deployment.yaml`               | `analytics-service:phase-1-scaffold`                 | `services/analytics`                                    | `services/analytics/Dockerfile`                 | `pnpm --filter @veyviz/analytics run build`                    | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/ingest-api                | `deploy/k8s/base/external-ingest/ingest-api/deployment.yaml`                | `external-ingest-api:phase-1-scaffold`               | `missing service: external-ingest-api`                  | `missing`                                       | `unknown`                                                      | no            | missing source package or Dockerfile                                                      |
| Deployment/ingest-bootstrap          | `deploy/k8s/base/external-ingest/ingest-bootstrap/deployment.yaml`          | `external-ingest-bootstrap:phase-1-scaffold`         | `missing service: external-ingest-bootstrap`            | `missing`                                       | `unknown`                                                      | no            | missing source package or Dockerfile                                                      |
| Deployment/forensics-service         | `deploy/k8s/base/forensics/forensics-service/deployment.yaml`               | `forensics-service:phase-1-scaffold`                 | `services/forensics`                                    | `services/forensics/Dockerfile`                 | `pnpm --filter @veyviz/forensics run build`                    | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Job/forensics-migrate                | `deploy/k8s/base/forensics/forensics-migrate-job.yaml`                      | `forensics-service:phase-1-scaffold`                 | `services/forensics`                                    | `services/forensics/Dockerfile`                 | `pnpm --filter @veyviz/forensics run build`                    | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/integration-dispatcher    | `deploy/k8s/base/integrations/integration-dispatcher/deployment.yaml`       | `integration-dispatcher:phase-1-scaffold`            | `services/integration-dispatcher`                       | `services/integration-dispatcher/Dockerfile`    | `docker build -f services/integration-dispatcher/Dockerfile .` | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/cloud-processor           | `deploy/k8s/base/live-video/cloud-processor/workload.yaml`                  | `cloud-processor:phase-1-scaffold`                   | `services/cloud-processor`                              | `services/cloud-processor/Dockerfile`           | `docker build -f services/cloud-processor/Dockerfile .`        | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/live-transcoder           | `deploy/k8s/base/live-video/live-transcoder/workload.yaml`                  | `live-transcoder:phase-1-scaffold`                   | `services/live-transcoder`                              | `services/live-transcoder/Dockerfile`           | `docker build -f services/live-transcoder/Dockerfile .`        | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/mediamtx                  | `deploy/k8s/base/live-video/mediamtx/workload.yaml`                         | `bluenviron/mediamtx:1.15.5`                         | `external: bluenviron/mediamtx`                         | `n/a`                                           | `n/a`                                                          | no            | no local build required; approve upstream image, mirror policy, and digest before GKE use |
| Deployment/mqtt-bridge               | `deploy/k8s/base/live-video/mqtt-bridge/workload.yaml`                      | `mqtt-bridge:phase-1-scaffold`                       | `services/mqtt-bridge`                                  | `services/mqtt-bridge/Dockerfile`               | `pnpm --filter @veyviz/mqtt-bridge run build`                  | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/signaling                 | `deploy/k8s/base/live-video/signaling/workload.yaml`                        | `signaling:phase-1-scaffold`                         | `services/signaling`                                    | `services/signaling/Dockerfile`                 | `pnpm --filter @veyviz/signaling run build`                    | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/turn                      | `deploy/k8s/base/live-video/turn/workload.yaml`                             | `coturn/coturn:4.5.2`                                | `external: coturn/coturn`                               | `n/a`                                           | `n/a`                                                          | no            | no local build required; approve upstream image, mirror policy, and digest before GKE use |
| StatefulSet/vernemq                  | `deploy/k8s/base/live-video/vernemq/workload.yaml`                          | `vernemq/vernemq:1.13.0`                             | `external: vernemq/vernemq`                             | `n/a`                                           | `n/a`                                                          | no            | no local build required; approve upstream image, mirror policy, and digest before GKE use |
| Deployment/cloud-processor           | `deploy/k8s/base/media/runtime-config-consumers.yaml`                       | `cloud-processor:phase-1-scaffold`                   | `services/cloud-processor`                              | `services/cloud-processor/Dockerfile`           | `docker build -f services/cloud-processor/Dockerfile .`        | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/live-transcoder           | `deploy/k8s/base/media/runtime-config-consumers.yaml`                       | `live-transcoder:phase-1-scaffold`                   | `services/live-transcoder`                              | `services/live-transcoder/Dockerfile`           | `docker build -f services/live-transcoder/Dockerfile .`        | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| StatefulSet/vernemq                  | `deploy/k8s/base/media/runtime-config-consumers.yaml`                       | `vernemq/vernemq:1.13.0`                             | `external: vernemq/vernemq`                             | `n/a`                                           | `n/a`                                                          | no            | no local build required; approve upstream image, mirror policy, and digest before GKE use |
| Deployment/api-gateway-core          | `deploy/k8s/base/platform-core/api-gateway-core/deployment.yaml`            | `api-gateway:phase-1-scaffold`                       | `services/api-gateway`                                  | `services/api-gateway/Dockerfile`               | `pnpm --filter @veyviz/api-gateway run build`                  | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/device-identity-service   | `deploy/k8s/base/platform-core/device-identity/deployment.yaml`             | `device-identity-service:phase-1-scaffold`           | `services/device-identity`                              | `services/device-identity/Dockerfile`           | `pnpm --filter @veyviz/device-identity run build`              | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/keycloak                  | `deploy/k8s/base/platform-core/keycloak/deployment.yaml`                    | `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3` | `external: gcr.io/cloud-sql-connectors/cloud-sql-proxy` | `n/a`                                           | `n/a`                                                          | no            | no local build required; approve upstream image, mirror policy, and digest before GKE use |
| Deployment/keycloak                  | `deploy/k8s/base/platform-core/keycloak/deployment.yaml`                    | `quay.io/keycloak/keycloak:24.0.4`                   | `external: quay.io/keycloak/keycloak`                   | `n/a`                                           | `n/a`                                                          | no            | no local build required; approve upstream image, mirror policy, and digest before GKE use |
| Deployment/operations-ledger-service | `deploy/k8s/base/platform-core/operations-ledger/deployment.yaml`           | `operations-ledger-service:phase-1-scaffold`         | `services/operations-ledger`                            | `services/operations-ledger/Dockerfile`         | `pnpm --filter @veyviz/operations-ledger run build`            | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/topology-service          | `deploy/k8s/base/platform-core/topology-service/deployment.yaml`            | `topology-service:phase-1-scaffold`                  | `services/topology`                                     | `services/topology/Dockerfile`                  | `pnpm --filter @veyviz/topology run build`                     | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/web                       | `deploy/k8s/base/platform-core/web/deployment.yaml`                         | `web:phase-1-scaffold`                               | `apps/web`                                              | `apps/web/Dockerfile`                           | `pnpm --filter @veyviz/web run build`                          | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/recordings-service        | `deploy/k8s/base/recordings/recordings-service/deployment.yaml`             | `recordings-service:phase-1-scaffold`                | `services/recordings`                                   | `services/recordings/Dockerfile`                | `pnpm --filter @veyviz/recordings run build`                   | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/clamav                    | `deploy/k8s/base/reports/clamav.yaml`                                       | `clamav/clamav:stable`                               | `external: clamav/clamav`                               | `n/a`                                           | `n/a`                                                          | no            | no local build required; approve upstream image, mirror policy, and digest before GKE use |
| Deployment/reports-service           | `deploy/k8s/base/reports/reports-service/deployment.yaml`                   | `reports-service:phase-1-scaffold`                   | `services/reports`                                      | `services/reports/Dockerfile`                   | `pnpm --filter @veyviz/reports run build`                      | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/runtime-config-controller | `deploy/k8s/base/runtime-config-controller/deployment.yaml`                 | `runtime-config-controller:phase-1-scaffold`         | `services/runtime-config-controller`                    | `services/runtime-config-controller/Dockerfile` | `pnpm --filter @veyviz/runtime-config-controller run build`    | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/watchlist-service         | `deploy/k8s/base/watchlist/watchlist-service/deployment.yaml`               | `watchlist-service:phase-1-scaffold`                 | `services/watchlist`                                    | `services/watchlist/Dockerfile`                 | `pnpm --filter @veyviz/watchlist run build`                    | yes           | image still uses scaffold tag; build and push immutable image before GKE use              |
| Deployment/synthetic-rtsp-source     | `deploy/k8s/overlays/media-proof/synthetic-rtsp/synthetic-rtsp-source.yaml` | `ghcr.io/linuxserver/ffmpeg:7.1.1`                   | `test-only: ghcr.io/linuxserver/ffmpeg`                 | `missing`                                       | `unknown`                                                      | no            | synthetic media proof image only; not a production application image                      |

## Buildable Now

These workload entries have source and Dockerfile coverage and can move to a no-push local image build lane:

- `alerts-service`
- `api-gateway-alerts` and `api-gateway-core` through the shared `api-gateway` image
- `analytics-service`
- `device-identity-service`
- `forensics-service` and `forensics-migrate` through the shared `forensics-service` image
- `integration-dispatcher`
- `cloud-processor`
- `live-transcoder`
- `mqtt-bridge`
- `operations-ledger-service`
- `signaling`
- `topology-service`
- `web`
- `recordings-service`
- `reports-service`
- `runtime-config-controller`
- `watchlist-service`

The buildable count is 21 workload entries because `api-gateway`, `cloud-processor`, `live-transcoder`, and `forensics-service` appear in more than one manifest path. The unique buildable image count is 17.

## Blocked Workloads

The following workloads cannot be built from the current repo:

| Workload                    | Manifest                                                           | Current Image                                | Missing Inputs                                                 | Required Decision                                          |
| --------------------------- | ------------------------------------------------------------------ | -------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------- |
| Deployment/ingest-api       | `deploy/k8s/base/external-ingest/ingest-api/deployment.yaml`       | `external-ingest-api:phase-1-scaffold`       | No matching `apps/*` or `services/*` package and no Dockerfile | deferred; see `docs/gke-external-ingest-image-decision.md` |
| Deployment/ingest-bootstrap | `deploy/k8s/base/external-ingest/ingest-bootstrap/deployment.yaml` | `external-ingest-bootstrap:phase-1-scaffold` | No matching `apps/*` or `services/*` package and no Dockerfile | deferred; see `docs/gke-external-ingest-image-decision.md` |

## External And Test-Only Images

- `bluenviron/mediamtx:1.15.5`: external upstream media server image; require approval, scan, and digest capture.
- `coturn/coturn:4.5.2`: external upstream TURN image; require approval, scan, and digest capture.
- `vernemq/vernemq:1.13.0`: external upstream MQTT broker image; appears in both wired `live-video` and unwired duplicate `media` manifests.
- `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3`: external upstream Cloud SQL Auth Proxy sidecar; require approval, scan, and digest capture.
- `quay.io/keycloak/keycloak:24.0.4`: external upstream identity image; require approval, scan, and digest capture.
- `clamav/clamav:stable`: external upstream malware scanning image; require approval, scan, and digest capture.
- `ghcr.io/linuxserver/ffmpeg:7.1.1`: synthetic media proof image only; not a production application image.

Lane 1E external image approval, mirror, and digest policy is tracked in `docs/gke-external-image-approval-and-mirroring.md` and validated by `tools/k8s/validate-external-image-policy.mjs`. It does not modify manifests to mirrored image names.

Application image build bases also require release review. The Python media images now build from a digest-pinned Chainguard Python base to remove critical scanner findings in local evidence; that base image must be approved or mirrored before production image release.

## Next Image Lanes

1. Lane 1A: resolve `external-ingest-api` and `external-ingest-bootstrap`. Add or identify source packages and Dockerfiles, or explicitly defer/remove the workloads from GKE scope.
2. Lane 1B: rerun the no-push local container build matrix after future image-affecting changes and keep SBOM/critical-scan evidence current.
3. Lane 1C: after signing identity, registry credentials, and external/base-image approvals exist, publish buildable images to the operator-provided registry host, capture digests, SBOM/provenance, and scan evidence. Do not commit credentials.
4. Lane 1D: patch only approved GKE overlays to immutable digest refs after image publish evidence exists. Keep base manifests scaffolded until the overlay policy is reviewed.
5. Lane 1E: approve or mirror external upstream images and capture immutable digests before GKE bootstrap.

Do not start GKE bootstrap, WIF, data-plane, platform-core, or media runtime lanes until Lane 1A/1B returns enough image evidence to decide whether the cluster can run real application workloads.

## Validation

Run:

```powershell
powershell -File tools/k8s/build-local-application-images.ps1 -List
powershell -File tools/k8s/build-local-application-images.ps1 -Image runtime-config-controller
node tools/k8s/validate-image-inventory.mjs
node tools/k8s/validate-image-build-readiness.mjs
node tools/k8s/validate-external-image-policy.mjs
git diff --check
```

Then scan changed files for live project IDs, private registry hosts, credential-bearing URIs, key material, and secret values. External upstream image names listed above are existing manifest values and do not represent a new private registry target.
