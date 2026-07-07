# Artifact Registry Publish Command Plan

This Lane 4 plan is non-mutating.

No images are pushed by this lane.
No signing, SBOM upload, vulnerability scanner upload, digest capture, GKE bootstrap, IAM binding, DNS change, Secret Manager write, database action, bucket action, or deployment action is executed by this lane.

The command generator emits placeholder command text only:

```powershell
node tools/gke/generate-image-publish-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
```

`--mode execute` is refused in this lane.

## Command Categories

For each of the 15 buildable internal application images, the generator emits command templates for:

- package build
- Docker build
- local proof-image tag
- Docker push
- SBOM generation
- vulnerability scan
- image signing
- provenance attestation
- digest capture

The generator uses this output directory convention:

```text
artifacts/image-release/<timestamp>/
```

## Internal Image Scope

The internal publish command plan covers:

- `alerts-service`
- `analytics-service`
- `api-gateway`
- `cloud-processor`
- `forensics-service`
- `live-transcoder`
- `mqtt-bridge`
- `recordings-service`
- `reports-service`
- `runtime-config-controller`
- `signaling`
- `topology-service`
- `watchlist-service`
- `web`

The deferred `external-ingest-api` and `external-ingest-bootstrap` images are excluded because this repo still has no owned source package or Dockerfile for them.

## External Image Scope

External images are included only as mirror placeholders in plan text:

- `bluenviron/mediamtx:1.15.5`
- `coturn/coturn:4.5.2`
- `quay.io/keycloak/keycloak:24.0.4`
- `vernemq/vernemq:1.13.0`

External image mirroring remains blocked pending owner approval, scan evidence, license/security review, mirror evidence, signing policy, and immutable digest capture.

## Placeholder Safety

Generated image references use only:

```text
<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>:<GIT_SHA>
<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>@sha256:<DIGEST>
```

Real registry hosts, project IDs, service account emails, credential values, bucket names, DNS names, private keys, scanner tokens, signing keys, and image digests must remain outside Git.

## Validation

Run:

```powershell
node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node tools/gke/generate-image-publish-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node --test tools/gke/generate-image-publish-commands.test.mjs
node tools/k8s/validate-image-build-readiness.mjs
node tools/k8s/validate-image-release-policy.mjs
git diff --check
```

Then scan changed files for real project IDs, registry hosts, credentials, service-account keys, private keys, DNS names, bucket names, and secret values.

## Blocked Before Real Push

Real image push remains blocked until:

- an operator supplies approved input YAML outside Git
- Artifact Registry project, location, and repository are approved
- credentials are available outside Git
- external image mirror policy is approved
- SBOM, scan, signing, provenance, and digest capture tooling are approved
- a separate execute lane is explicitly approved
