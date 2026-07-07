# GKE External Image Approval And Mirroring

This Lane 1E policy is planning and validation only.

No external images were pulled, pushed, mirrored, scanned, signed, or pinned by this lane.
No registry credentials are stored or referenced here.
Do not change live deployment manifests in this lane.

Use `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>@sha256:<DIGEST>` only after owner approval, vulnerability review, mirror verification, and digest capture exist outside Git. The actual host, repository, project, scanner outputs, and credentials remain operator-provided inputs outside Git.

## Summary

- Production external image targets: 6
- Test-only external image targets: 1
- Current approval state: blocked pending owner approval, vulnerability scan evidence, license/security review, mirror decision, and immutable digest capture for production images.
- Synthetic RTSP proof image remains test-only and must not become a production workload image.

## Policy Rules

1. Production external images require named owner role approval before GKE workload use.
2. Production external images require vulnerability scanning and documented exception handling before mirror or deployment.
3. Production external images must be mirrored into an operator-approved registry before production use unless the owner grants a written exception.
4. Production deployment overlays must use immutable `@sha256:<DIGEST>` refs after mirror or approved upstream digest capture.
5. Base manifests stay on the current source image refs until a later digest-pinning lane patches approved overlays.
6. Test-only images are allowed only in explicitly scoped proof overlays and must not be promoted to production workloads.
7. Do not commit real registry hosts, project IDs, credentials, scanner tokens, customer values, or cloud resource identifiers.

## External Image Policy Table

| Image                                                | Classification | Source Registry | Owner                       | Approval Status        | Scan Requirement                              | Mirror Requirement                                                                                | Digest Pin Requirement                                                     | License/Security Review Status | Allowed Usage Scope                                                                  | Remaining Blocker                                                            |
| ---------------------------------------------------- | -------------- | --------------- | --------------------------- | ---------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `bluenviron/mediamtx:1.15.5`                         | production     | docker.io       | media-platform-owner        | pending-owner-approval | required before production workload use       | required before production using `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/mediamtx`        | required before deployment using `<MIRRORED_IMAGE>@sha256:<DIGEST>`        | pending-license-and-CVE-review | live-video private media plane only; no raw public RTSP                              | owner approval, scan report, mirror digest, overlay pin                      |
| `coturn/coturn:4.5.2`                                | production     | docker.io       | media-platform-owner        | pending-owner-approval | required before production workload use       | required before production using `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/coturn`          | required before deployment using `<MIRRORED_IMAGE>@sha256:<DIGEST>`        | pending-license-and-CVE-review | TURN edge only after exposure, relay range, and rate policy approval                 | owner approval, scan report, mirror digest, overlay pin                      |
| `haproxy:2.9-alpine`                                 | production     | docker.io       | connectivity-platform-owner | pending-owner-approval | required before production workload use       | required before production using `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/haproxy`         | required before deployment using `<MIRRORED_IMAGE>@sha256:<DIGEST>`        | pending-license-and-CVE-review | private Tailscale machine-ingress TCP gateway for RTSP and MQTT only                 | owner approval, scan report, mirror digest, overlay pin                      |
| `vernemq/vernemq:1.13.0`                             | production     | docker.io       | media-platform-owner        | pending-owner-approval | required before production workload use       | required before production using `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/vernemq`         | required before deployment using `<MIRRORED_IMAGE>@sha256:<DIGEST>`        | pending-license-and-CVE-review | live-video private MQTT mTLS only; no public raw MQTT                                | owner approval, license/EULA review, scan report, mirror digest, overlay pin |
| `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3` | production     | gcr.io          | data-platform-owner         | pending-owner-approval | required before production workload use       | required before production using `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/cloud-sql-proxy` | required before deployment using `<MIRRORED_IMAGE>@sha256:<DIGEST>`        | pending-license-and-CVE-review | Cloud SQL Auth Proxy sidecar for private database access only                        | owner approval, scan report, mirror digest, overlay pin                      |
| `quay.io/keycloak/keycloak:24.0.4`                   | production     | quay.io         | identity-platform-owner     | pending-owner-approval | required before production workload use       | required before production using `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/keycloak`        | required before deployment using `<MIRRORED_IMAGE>@sha256:<DIGEST>`        | pending-license-and-CVE-review | platform-core identity only                                                          | owner approval, scan report, mirror digest, overlay pin                      |
| `clamav/clamav:stable`                               | production     | docker.io       | security-platform-owner     | pending-owner-approval | required before production workload use       | required before production using `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/clamav`          | required before deployment using `<MIRRORED_IMAGE>@sha256:<DIGEST>`        | pending-license-and-CVE-review | reports/watchlist/forensics upload malware scanning only; internal ClusterIP service | owner approval, scan report, mirror digest, overlay pin                      |
| `ghcr.io/linuxserver/ffmpeg:7.1.1`                   | test-only      | ghcr.io         | media-proof-owner           | test-only-allowed      | required before shared live proof if mirrored | optional for local synthetic proof; required before shared live proof                             | required before shared live proof using `<MIRRORED_IMAGE>@sha256:<DIGEST>` | test-only-review-required      | test-only media-proof synthetic RTSP overlay; not production                         | not allowed as a production workload image                                   |

## Workload Coverage

| Image                                                | Current Workloads                                                               | Manifest Scope                                                                                            |
| ---------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `bluenviron/mediamtx:1.15.5`                         | `Deployment/mediamtx`                                                           | `deploy/k8s/base/live-video/mediamtx/workload.yaml`                                                       |
| `coturn/coturn:4.5.2`                                | `Deployment/turn`                                                               | `deploy/k8s/base/live-video/turn/workload.yaml`                                                           |
| `haproxy:2.9-alpine`                                 | `Deployment/machine-ingress-tcp-gateway`                                        | `deploy/helm/veyviz-hub/templates/machine-ingress-tailscale.yaml`                                         |
| `vernemq/vernemq:1.13.0`                             | `StatefulSet/vernemq` in wired live-video and unwired duplicate media manifests | `deploy/k8s/base/live-video/vernemq/workload.yaml`, `deploy/k8s/base/media/runtime-config-consumers.yaml` |
| `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3` | `Deployment/keycloak` Cloud SQL Auth Proxy sidecar                              | `deploy/k8s/base/platform-core/keycloak/deployment.yaml`                                                  |
| `quay.io/keycloak/keycloak:24.0.4`                   | `Deployment/keycloak`                                                           | `deploy/k8s/base/platform-core/keycloak/deployment.yaml`                                                  |
| `clamav/clamav:stable`                               | `Deployment/clamav`                                                             | `deploy/k8s/base/reports/clamav.yaml`                                                                     |
| `ghcr.io/linuxserver/ffmpeg:7.1.1`                   | `Deployment/synthetic-rtsp-source`                                              | `deploy/k8s/overlays/media-proof/synthetic-rtsp/synthetic-rtsp-source.yaml`                               |

## Remaining Approval Blockers

- `bluenviron/mediamtx:1.15.5`: media owner approval, scan report, license/security review, mirror digest, and overlay pin are missing.
- `coturn/coturn:4.5.2`: media owner approval, scan report, exposure review, relay range review, mirror digest, and overlay pin are missing.
- `haproxy:2.9-alpine`: connectivity owner approval and scan report are still required; production deployment must pass the generated mirrored digest overlay for `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/haproxy`.
- `vernemq/vernemq:1.13.0`: media owner approval, license/EULA review, scan report, mirror digest, and overlay pin are missing.
- `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3`: data owner approval, scan report, license/security review, mirror digest, and overlay pin are missing.
- `quay.io/keycloak/keycloak:24.0.4`: identity owner approval, scan report, license/security review, mirror digest, and overlay pin are missing.
- `clamav/clamav:stable`: security owner approval, scan report, license/security review, mirror digest, and overlay pin are missing.
- `ghcr.io/linuxserver/ffmpeg:7.1.1`: production use is blocked; shared live proof use still needs scan and digest evidence if mirrored.

## Validation

Run:

```powershell
node tools/k8s/validate-external-image-policy.mjs
node tools/k8s/validate-image-inventory.mjs
git diff --check
```

Then scan changed files for real project IDs, private registry hosts, credential-bearing URIs, key material, and secret values. External upstream image names listed here are existing manifest values and do not represent a new private registry target.
