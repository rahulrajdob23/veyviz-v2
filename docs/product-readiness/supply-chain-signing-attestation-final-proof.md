# Supply-Chain Signing Attestation Final Proof

Generated: 2026-07-05T16:20:00Z

Result: `PASSED`

The release signing lane is now proven through `GCP_KMS_COSIGN`. It does not
depend on Codex OIDC, and Keycloak is not used for image signing.

## What Is Proven

- Terraform provisioned the release signing KMS keyring and asymmetric signing
  key in `vevyiz-tenants`.
- Terraform grants the actual Cloud Build execution identity:
  - `roles/cloudkms.signerVerifier`
  - `roles/cloudkms.viewer`
- `cloudbuild.sign-image.yaml` signs one immutable `image@sha256:...` ref per
  run.
- Each signing run creates:
  - Cosign signature
  - CycloneDX SBOM attestation
  - SLSA provenance attestation
  - Signature verification
  - SBOM attestation verification
  - Provenance attestation verification
- The live Kubernetes digest-pinned image set contains `22` images.
- All `22` live digest-pinned images completed the Cloud Build signing pipeline
  successfully.
- After the policy-audit hash-lock rollout, the refreshed
  `policy-audit-service` digest
  `sha256:5767b9cb508be4562d85fd66d0706f3fff83b31b327a1c5def67e86cda429581`
  was also signed, attested, and verified through Cloud Build
  `8d6cb564-c360-4722-a98b-2842f8364839`.

## Evidence

- Final proof JSON:
  `artifacts/product-readiness/supply-chain-signing-attestation-final-proof.json`
- Cosign proof JSON:
  `artifacts/product-readiness/cosign-signing-attestation-final-proof.json`
- Live digest set:
  `artifacts/product-readiness/live-digest-image-set-20260705.json`
- Web signing build:
  `artifacts/product-readiness/cloudbuild-signing-web-20260705.describe.json`
- Policy-audit hash-lock image build:
  `artifacts/product-readiness/cloudbuild-policy-audit-service-hash-lock-20260705.describe.json`
- Policy-audit hash-lock signing build:
  `artifacts/product-readiness/cloudbuild-signing-policy-audit-service-hash-lock-20260705.describe.json`
- Remaining image signing build summary:
  `artifacts/product-readiness/cloudbuild-signing-live-digests-20260705.summary.json`
- Signing config:
  `cloudbuild.sign-image.yaml`
- Terraform module:
  `deploy/terraform/modules/gke-foundation`
- Approved production tfvars:
  `deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json`

## Validation

- `node tools/deploy/validate-supply-chain-signing-config.mjs`
- `node --test tools/deploy/validate-supply-chain-signing-config.test.mjs tools/deploy/generate-release-provenance-predicate.test.mjs`
- `terraform -chdir=deploy/terraform/envs/prod validate`
- `terraform -chdir=deploy/terraform/envs/prod fmt -check -recursive`
- Targeted Terraform apply for release signing KMS resources and IAM.
- Cloud Build signing pipeline completed successfully for all `22` live image
  digests.

Production is still `NO_GO` because unrelated webhook, ops hardening, and
external AI-alerts bucket IAM blockers remain.
