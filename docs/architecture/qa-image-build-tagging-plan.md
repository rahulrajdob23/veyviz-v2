# QA Image Build And Tagging Plan

Phase 3K-L-PLAN defines the future QA image inventory, naming, tagging, digest, SBOM, scanning, and rollback policy for reports DB opt-in validation.

This phase is plan-only. No Docker image was built. No Docker image was tagged. No Docker image was pushed. No Docker registry login or configure-docker command was run. No Artifact Registry IAM binding changed. No Container Scanning API enablement occurred. No deploy/apply occurred.

## Status

| Field                                        | Value                                                             |
| -------------------------------------------- | ----------------------------------------------------------------- |
| Phase                                        | 3K-L-PLAN                                                         |
| Project ID                                   | `veyviz-qa`                                                       |
| Expected account                             | `quadbridgeltd@gmail.com`                                         |
| Registry base                                | `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa`                  |
| Repository                                   | `projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa` |
| Repository location                          | `asia-south1`                                                     |
| Initial images                               | `reports`, `api-gateway`                                          |
| Plan only                                    | true                                                              |
| Image build executed                         | false                                                             |
| Docker push executed                         | false                                                             |
| Artifact Registry IAM changed                | false                                                             |
| Container Scanning API enabled by this phase | false                                                             |
| Deployment performed                         | false                                                             |
| Production config changed                    | false                                                             |
| Service source changed                       | false                                                             |

## Initial QA Images

The initial reports DB opt-in validation image set is intentionally narrow:

| Image         | Dockerfile                        | Build context | Future URI pattern                                                        |
| ------------- | --------------------------------- | ------------- | ------------------------------------------------------------------------- |
| `reports`     | `services/reports/Dockerfile`     | `.`           | `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/reports:qa-<git-sha>`     |
| `api-gateway` | `services/api-gateway/Dockerfile` | `.`           | `asia-south1-docker.pkg.dev/veyviz-qa/veyviz-qa/api-gateway:qa-<git-sha>` |

The build order is `reports` first, then `api-gateway`. The reports image validates the service-side DB opt-in surface; the gateway image validates the route surface that reaches it.

## Discovered Dockerfiles

The repo-level Dockerfile inventory found 20 Dockerfiles:

| Dockerfile                                      | Initial reports validation |
| ----------------------------------------------- | -------------------------- |
| `tools/redis/Dockerfile`                        | no                         |
| `tools/mock-camera-publisher/Dockerfile`        | no                         |
| `services/mqtt-bridge/Dockerfile`               | no                         |
| `services/live-transcoder/Dockerfile`           | no                         |
| `services/watchlist/Dockerfile`                 | no                         |
| `docker/keycloak/Dockerfile`                    | no                         |
| `docker/internal-tls-proxy/Dockerfile`          | no                         |
| `services/integration-dispatcher/Dockerfile`    | no                         |
| `services/analytics/Dockerfile`                 | no                         |
| `services/alerts/Dockerfile`                    | no                         |
| `services/forensics/Dockerfile`                 | no                         |
| `services/cloud-processor/Dockerfile`           | no                         |
| `services/topology/Dockerfile`                  | no                         |
| `services/signaling/Dockerfile`                 | no                         |
| `services/runtime-config-refresher/Dockerfile`  | no                         |
| `services/runtime-config-controller/Dockerfile` | no                         |
| `apps/web/Dockerfile`                           | no                         |
| `services/api-gateway/Dockerfile`               | yes                        |
| `services/reports/Dockerfile`                   | yes                        |
| `services/recordings/Dockerfile`                | no                         |

Additional images stay out of the initial validation scope unless a later approved phase expands the plan.

## Tag And Digest Policy

Primary tag: `qa-<git-sha>`.

Optional future tags: `qa-<yyyyMMdd-HHmm>` and `qa-phase3k-validation`.

The latest tag is not allowed for deployment. Future deployment manifests must reject `latest` and must use either an immutable QA SHA tag or an image digest. Image digests are required after future push and must be recorded with the registry URI and tag before deployment approval.

## SBOM And Scanning

SBOM is required before deployment approval.

Vulnerability scan status is required after any future push. The repository currently reports scanning disabled because `containerscanning.googleapis.com` is not enabled. Enabling that API requires a separate approved phase. Phase 3K-L does not satisfy any scan gate.

## Future Image Builder IAM

Future image build automation must not push until this precondition is separately approved:

| Field                 | Value                                                             |
| --------------------- | ----------------------------------------------------------------- |
| Principal             | `veyviz-qa-image-builder@veyviz-qa.iam.gserviceaccount.com`       |
| Role                  | `roles/artifactregistry.writer`                                   |
| Scope                 | `projects/veyviz-qa/locations/asia-south1/repositories/veyviz-qa` |
| Granted in this phase | false                                                             |

## Rollback Policy

Before future deployment, the previous QA image digest must be retained and recorded. After future push, the new digest must be recorded. Rollback uses the previous digest or tag, not a rebuild during an incident. Rollback images must not be deleted during the validation window.

## Not Executed

- NOT EXECUTED: docker build
- NOT EXECUTED: docker tag
- NOT EXECUTED: docker push
- NOT EXECUTED: docker login
- NOT EXECUTED: gcloud auth configure-docker
- NOT EXECUTED: gcloud artifacts repositories add-iam-policy-binding
- NOT EXECUTED: gcloud projects add-iam-policy-binding
- NOT EXECUTED: gcloud services enable containerscanning.googleapis.com
- NOT EXECUTED: kubectl apply
- NOT EXECUTED: helm upgrade
- NOT EXECUTED: terraform apply

## Boundary

No external AI/service-client/mTLS/Redis contract change occurred. Tenant semantics remain unchanged. No NATS or service mesh was added. This phase does not change runtime DB configuration, service source, Dockerfiles, Kubernetes manifests, Helm, Terraform, production config, public routes, secrets, database resources, or tenant authorization.
