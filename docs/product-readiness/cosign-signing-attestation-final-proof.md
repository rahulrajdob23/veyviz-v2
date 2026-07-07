# Cosign Signing Attestation Final Proof

Generated: 2026-07-05T16:20:00Z

Result: **PASSED**

The final Helm release images are pinned by digest and signed through the
reproducible Cloud Build + GCP KMS Cosign lane. This does not require Codex
OIDC, and Keycloak is not used for image signing.

Evidence:

- Machine artifact:
  `artifacts/product-readiness/cosign-signing-attestation-final-proof.json`
- Supply-chain proof:
  `artifacts/product-readiness/supply-chain-signing-attestation-final-proof.json`
- Signing config:
  `cloudbuild.sign-image.yaml`
- Policy-audit hash-lock signing refresh:
  `artifacts/product-readiness/cloudbuild-signing-policy-audit-service-hash-lock-20260705.describe.json`

For every signed image, Cloud Build ran Cosign signature verification plus
CycloneDX SBOM and SLSA provenance attestation verification.
