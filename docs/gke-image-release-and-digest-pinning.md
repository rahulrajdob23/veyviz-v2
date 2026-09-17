# GKE Image Release And Digest Pinning

This Lane 2 policy is planning and validation only.

No images are pushed by this lane.
No registry credentials are stored or referenced here.
Do not change live workload manifests to real images in this lane.

Use `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>:<GIT_SHA>` only as the future pre-push tag shape. Use `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>@sha256:<DIGEST>` only after publish, SBOM, provenance, signing, scan evidence, and immutable digest capture exist outside Git. The actual host, repository, project, signing identity, scanner outputs, and credentials remain operator-provided inputs outside Git.

## Summary

- Buildable internal application images: 17
- Deferred internal image names: 2
- Production external image names: 6
- Test-only external image names: 1
- Current release status: blocked before image push until operator registry inputs, signing policy, scan policy, and approval evidence exist.
- Current deployment status: blocked before GKE bootstrap until approved overlays are pinned to immutable digests.
- Local no-push evidence: the earlier 15 buildable internal images have local build evidence and pass `grype --fail-on critical` in `artifacts/image-release-local/20260514-124053-current-critical-scan/`; `device-identity-service` and `operations-ledger-service` were added after that evidence and still need fresh local build, SBOM, scan, signing, push, digest, and rollout evidence.

## Future Release Flow

1. Build locally from the repo and reproduce the Lane 1B no-push build matrix.
2. Tag each buildable internal image as `<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>:<GIT_SHA>`.
3. Generate an SBOM for every image before push evidence is accepted.
4. Generate provenance or attestation evidence tied to the commit SHA and image tag.
5. Run vulnerability scanning and record pass, exception, or block status outside Git.
6. Sign each image using the operator-approved signing identity.
7. Push only after registry inputs and credentials are provided outside Git.
8. Capture the immutable digest for each pushed image.
9. Update only approved GKE overlays to digest refs after release evidence is reviewed.
10. Keep base manifests scaffolded until the overlay pinning policy is reviewed.

## Release Policy Table

| Image                                                | Classification      | Build                                                              | SBOM                                         | Scan                                     | Signing                                  | Digest Pin                                                         |
| ---------------------------------------------------- | ------------------- | ------------------------------------------------------------------ | -------------------------------------------- | ---------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------ |
| `alerts-service`                                     | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `analytics-service`                                  | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `api-gateway`                                        | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `cloud-processor`                                    | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `device-identity-service`                            | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `forensics-service`                                  | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `integration-dispatcher`                             | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `live-transcoder`                                    | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `mqtt-bridge`                                        | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `operations-ledger-service`                          | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `recordings-service`                                 | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `reports-service`                                    | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `tenancy-service`                                    | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `runtime-config-controller`                          | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `signaling`                                          | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `topology-service`                                   | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `watchlist-service`                                  | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `web`                                                | buildable-internal  | required local build proof before push                             | required before push acceptance              | required before push acceptance          | required before production use           | required immutable digest before approved overlay use              |
| `external-ingest-api`                                | deferred            | blocked until source package and Dockerfile ownership are resolved | blocked until image ownership exists         | blocked until image ownership exists     | blocked until image ownership exists     | blocked until source package and Dockerfile ownership are resolved |
| `external-ingest-bootstrap`                          | deferred            | blocked until source package and Dockerfile ownership are resolved | blocked until image ownership exists         | blocked until image ownership exists     | blocked until image ownership exists     | blocked until source package and Dockerfile ownership are resolved |
| `bluenviron/mediamtx:1.15.5`                         | external-production | not-applicable local build; mirror approved upstream image only    | required-before-production mirror acceptance | required-before-production workload use  | required-before-production mirror use    | required-before-production approved overlay use                    |
| `clamav/clamav:stable`                               | external-production | not-applicable local build; mirror approved upstream image only    | required-before-production mirror acceptance | required-before-production workload use  | required-before-production mirror use    | required-before-production approved overlay use                    |
| `coturn/coturn:4.5.2`                                | external-production | not-applicable local build; mirror approved upstream image only    | required-before-production mirror acceptance | required-before-production workload use  | required-before-production mirror use    | required-before-production approved overlay use                    |
| `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3` | external-production | not-applicable local build; mirror approved upstream image only    | required-before-production mirror acceptance | required-before-production workload use  | required-before-production mirror use    | required-before-production approved overlay use                    |
| `quay.io/keycloak/keycloak:24.0.4`                   | external-production | not-applicable local build; mirror approved upstream image only    | required-before-production mirror acceptance | required-before-production workload use  | required-before-production mirror use    | required-before-production approved overlay use                    |
| `vernemq/vernemq:1.13.0`                             | external-production | not-applicable local build; mirror approved upstream image only    | required-before-production mirror acceptance | required-before-production workload use  | required-before-production mirror use    | required-before-production approved overlay use                    |
| `ghcr.io/linuxserver/ffmpeg:7.1.1`                   | test-only           | not-applicable local application build                             | required-before-shared-proof if mirrored     | required-before-shared-proof if mirrored | required-before-shared-proof if mirrored | not-production; required only before shared proof overlay use      |

## Digest Placeholder Files

Digest placeholders live under `deploy/k8s/image-digests/`.

- `README.md` documents the file contract.
- `phase3-placeholder-digests.yaml` lists the 17 buildable internal image names.
- The placeholder digest value is `<INVALID_SHA256_DIGEST_PENDING>`.
- The placeholder file is invalid for production and cannot be used as deployment evidence.

The release validator fails if a real `sha256:` digest appears in the placeholder file. Real digest evidence belongs in operator-controlled release evidence first, then an approved overlay pinning change.

## Overlay Pinning Policy

Approved GKE overlays must use immutable digest refs only after release evidence exists:

```text
<ARTIFACT_REGISTRY_HOST>/<ARTIFACT_REPOSITORY>/<IMAGE_NAME>@sha256:<DIGEST>
```

Mutable tags such as `:latest` are not allowed in production overlays. The Lane 2 validator checks overlay YAML for mutable `:latest` image refs.

## Remaining Blockers Before Image Push

- Operator registry host and repository inputs are missing by design.
- Registry credentials must be provided outside Git.
- Signing identity and verification policy are not yet provided.
- SBOM and provenance tool selection is not yet approved.
- Vulnerability scanner and severity exception workflow are not yet approved.
- External production images still need owner approval, mirror evidence, scan evidence, signing policy, and digest capture.
- The digest-pinned Chainguard Python base used by `cloud-processor` and `live-transcoder` must be approved or mirrored as part of the image release supply-chain review.
- Deferred external-ingest images still lack owned source packages and Dockerfiles.

## Validation

Run:

```powershell
node tools/k8s/validate-image-inventory.mjs
node tools/k8s/validate-image-build-readiness.mjs
node tools/k8s/validate-external-image-policy.mjs
node tools/k8s/validate-image-release-policy.mjs
git diff --check
```

Then scan changed files for real registry hosts, project IDs, credential-bearing URIs, private keys, service account JSON, private tokens, and secret values. Guardrail language is allowed; actual values are not.
