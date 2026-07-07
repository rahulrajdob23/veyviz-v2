# Image Digest Evidence Placeholders

This directory defines the placeholder file format for future image digest evidence.

Files here are not production release evidence unless an approved release lane replaces the invalid placeholders with reviewed immutable SHA256 digests and links the matching SBOM, provenance, signing, and vulnerability scan evidence.

Rules:

- `productionValid` must remain `false` for placeholder files.
- Placeholder digest values must remain `<INVALID_SHA256_DIGEST_PENDING>`.
- Real registry hosts, project IDs, credentials, service account JSON, scanner tokens, private keys, and secret values must not be committed here.
- Deferred images must not appear as buildable internal digest targets.
- External images must be handled by the external image approval and mirroring policy before any production overlay pinning.

The Lane 2 validator is:

```powershell
node tools/k8s/validate-image-release-policy.mjs
```
