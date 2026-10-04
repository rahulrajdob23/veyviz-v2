# Exact OpenSSL package build repair

Actual local serial Alerts image build failed because the exact `3.5.8-r0` crypto/TLS package pair was absent from its configured signed Alpine index. The unchanged immutable Node base `sha256:c610fcdfb1d5b4740dd70c284ed3cb16bb857e0f7166196e36a5501df7a3aa32` was inspected: Alpine3.24.1, official v3.24 main/community repositories.

Astra medium checked the [official branch listing](https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/), which publishes both3.5.9-r0 packages. Root verified an actual disposable container using that unchanged base and official signed index upgraded both packages from3.5.7 to3.5.9. Exact output: `alpine-patch-resolution.log`.

Only the existing matching package pins changed in23 Dockerfiles,46 replacements; base digests, repositories and removal of package-manager tooling are unchanged. The existing validator now admits exactly the reviewed matching3.5.8 or3.5.9 pair, and rejects older, mismatched, unreviewed, missing, builder-only or duplicate patch blocks. Actual15 validator checks pass in `openssl-image-gate.log`. No security floor downgrade, edge repository or branch mixing occurred.

The next actual build passed package resolution but exposed an independent shared-library compile issue: camera-calibration used a lazy CommonJS value import without a local type declaration, relying on host Node types absent from the clean filtered package build. A static import attempt exposed the existing camera/measurement/criteria dependency cycle and was discarded. The minimal correction keeps lazy loading and declares only that exact module import locally, with inferred Zod input/output types. Shared build and37 contract checks pass; clean Docker build is still required. No deployment or external messages.
