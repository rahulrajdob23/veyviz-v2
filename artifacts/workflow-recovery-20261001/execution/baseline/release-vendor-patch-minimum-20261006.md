# Tailscale vendor patch minimum — 2026-10-06

## Finding

The release config still mirrors `tailscale/k8s-operator:v1.102.4` (`sha256:3c8958c42fb3c46068e8553e11b944f2133b4671d4f36c86adc11f206746bf34`) and `tailscale/tailscale:v1.102.4` (`sha256:2667499ed87ae29218f292556ba062918402dd5e92e93637af14867e4df12dd3`) by pull-and-tag only (`cloudbuild.external-images.yaml`). The signing policy records both images' Alpine `libcrypto3`/`libssl3` findings and says the package fix is `3.5.8-r0` or later (`cloudbuild.sign-image.yaml`). The checked-in `docs/security/sbom.cdx.json` has no Tailscale or OpenSSL package records, so it cannot prove the current selected image package inventory.

The read-only candidate result supplied for this diagnosis reports a proxy v1.102.5 amd64 digest (`sha256:08a1bc6c82fee62d1a135788fb67fefa9d22deea3830e8a45ebe1a3cb116e325`) and no usable operator v1.102.5 digest (404; stable/latest resolves to the old image). That leaves a narrow derived-image path worth evaluating for the two selected old images. The repo has a matching pattern: `docker/vernemq/Dockerfile` starts from a pinned vendor digest, updates Alpine packages, then restores its runtime UID; `cloudbuild.images.yaml` builds Dockerfiles. There is no Tailscale Dockerfile/build step today: its images are classified as mirrored support and are only pulled/tagged.

**Assessment:** feasible only if read-only inspection confirms both selected images contain `apk`, the exact patched package pair is available for their pinned Alpine release, and their runtime config can be inherited unchanged. An additive package layer can retain Entrypoint, Cmd, User, and WorkingDir by leaving those fields untouched; the resulting image necessarily gets a new digest. Existing repo facts do not establish those prerequisites, so this is not yet a build-ready change. The candidate result's v1.102.5 proxy digest alone does not establish package contents or operator compatibility.

## Evidence required before any build

- The selected release SBOM/package scan for each exact old digest, showing Alpine release, architecture, installed `libcrypto3` and `libssl3` versions, and finding-to-package mapping.
- Read-only image config and manifest inspection for each exact digest: OS/architecture, Entrypoint, Cmd, User, WorkingDir, and package-manager availability. Record config hashes before/after the derived build plan.
- Repository metadata or equivalent signed package-index evidence for the exact fixed package versions on that Alpine release; pin both matching OpenSSL packages explicitly. Do not infer a version from the signing-policy threshold.
- A pinned-source Dockerfile/build-config diff and a build result proving only the intended package layer changed, inherited runtime config is identical, and the new architecture-specific digests have fresh SBOM, scan, provenance, and signatures.
- Operator/proxy compatibility evidence for the paired output digests before replacing the existing digest references.

## Source pointers

- `cloudbuild.external-images.yaml` — current Tailscale pull/tag refs.
- `cloudbuild.sign-image.yaml` — package findings and existing fixed-version threshold.
- `docker/vernemq/Dockerfile`, `cloudbuild.images.yaml` — existing derived-vendor-image build pattern.
- `tools/deploy/generate-tailscale-image-values.mjs`, `tools/deploy/generate-image-signing-manifest.mjs` — immutable digest inputs and mirrored-support signing record flow.
