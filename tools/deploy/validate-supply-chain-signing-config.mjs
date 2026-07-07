#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function hasStep(config, id) {
  return Array.isArray(config.steps) && config.steps.some((step) => step.id === id);
}

function serialized(value) {
  return JSON.stringify(value ?? {});
}

export function validateSupplyChainSigningConfig({
  cloudBuildConfig,
  foundationMain,
  foundationVariables,
  foundationOutputs,
  prodMain,
  prodVariables,
  prodTfvars,
  provenanceGenerator,
  packageJson,
}) {
  const issues = [];
  const cloudBuildText = serialized(cloudBuildConfig);
  const terraformText = [
    foundationMain,
    foundationVariables,
    foundationOutputs,
    prodMain,
    prodVariables,
    prodTfvars,
  ].join('\n');

  if (cloudBuildConfig?.options?.requestedVerifyOption !== 'VERIFIED') {
    issues.push('signing Cloud Build config must request verified provenance');
  }
  for (const id of [
    'validate-digest-ref',
    'generate-provenance-predicate',
    'cosign-sign',
    'cosign-attest-sbom',
    'cosign-attest-provenance',
    'cosign-verify',
    'cosign-verify-sbom-attestation',
    'cosign-verify-provenance-attestation',
  ]) {
    if (!hasStep(cloudBuildConfig, id)) {
      issues.push(`signing Cloud Build config missing ${id}`);
    }
  }
  for (const id of [
    'cosign-sign',
    'cosign-attest-sbom',
    'cosign-attest-provenance',
    'cosign-verify',
    'cosign-verify-sbom-attestation',
    'cosign-verify-provenance-attestation',
  ]) {
    const step = cloudBuildConfig.steps?.find((candidate) => candidate.id === id);
    if (!Array.isArray(step?.env) || !step.env.includes('HOME=/tmp')) {
      issues.push(`signing Cloud Build config must set HOME=/tmp for ${id}`);
    }
    if (!Array.isArray(step?.env) || !step.env.includes('DOCKER_CONFIG=/builder/home/.docker')) {
      issues.push(`signing Cloud Build config must preserve Cloud Build Docker auth for ${id}`);
    }
  }
  for (const required of ['sign', 'attest', 'verify', 'verify-attestation']) {
    if (!cloudBuildText.includes(`"${required}"`)) {
      issues.push(`signing Cloud Build config must run cosign ${required}`);
    }
  }
  if (!String(cloudBuildConfig?.substitutions?._KMS_KEY_REF ?? '').startsWith('gcpkms://')) {
    issues.push('signing Cloud Build config must use a gcpkms:// cosign key reference');
  }
  if (!cloudBuildText.includes('@sha256:')) {
    issues.push('signing Cloud Build config must validate immutable image digest refs');
  }
  if (
    !cloudBuildText.includes('_SBOM_PREDICATE') ||
    !cloudBuildText.includes('_PROVENANCE_PREDICATE')
  ) {
    issues.push('signing Cloud Build config must attest both SBOM and provenance predicates');
  }
  if (!cloudBuildText.includes('tools/deploy/generate-release-provenance-predicate.mjs')) {
    issues.push(
      'signing Cloud Build config must generate the provenance predicate during the signing job',
    );
  }
  if (!/buildReleaseProvenancePredicate/u.test(provenanceGenerator ?? '')) {
    issues.push(
      'release provenance predicate generator must expose buildReleaseProvenancePredicate',
    );
  }
  if (
    !/parseImageDigestRef/u.test(provenanceGenerator ?? '') ||
    !/@sha256:/u.test(provenanceGenerator ?? '')
  ) {
    issues.push('release provenance predicate generator must reject mutable image refs');
  }

  const terraformPatterns = [
    ['cloudkms.googleapis.com', /cloudkms\.googleapis\.com/u],
    [
      'google_kms_key_ring.release_signing',
      /resource\s+"google_kms_key_ring"\s+"release_signing"/u,
    ],
    [
      'google_kms_crypto_key.release_signing',
      /resource\s+"google_kms_crypto_key"\s+"release_signing"/u,
    ],
    [
      'google_kms_crypto_key_iam_member.release_signing_cloud_build',
      /resource\s+"google_kms_crypto_key_iam_member"\s+"release_signing_cloud_build"/u,
    ],
    [
      'google_kms_crypto_key_iam_member.release_signing_cloud_build_viewer',
      /resource\s+"google_kms_crypto_key_iam_member"\s+"release_signing_cloud_build_viewer"/u,
    ],
    ['roles/cloudkms.signerVerifier', /roles\/cloudkms\.signerVerifier/u],
    ['roles/cloudkms.viewer', /roles\/cloudkms\.viewer/u],
    ['release_signing_kms_key_ref', /release_signing_kms_key_ref/u],
    ['release_signing_enabled', /release_signing_enabled/u],
    ['release_signing_key_algorithm', /release_signing_key_algorithm/u],
    ['cloud_build_signing_service_account_email', /cloud_build_signing_service_account_email/u],
  ];
  for (const [required, pattern] of terraformPatterns) {
    if (!pattern.test(terraformText)) {
      issues.push(`Terraform signing config missing ${required}`);
    }
  }
  if (!prodTfvars.includes('"release_signing_enabled": true')) {
    issues.push('approved production tfvars must enable release signing');
  }
  if (!prodTfvars.includes('"release_signing_location": "asia-south1"')) {
    issues.push('approved production tfvars must place the release signing key in asia-south1');
  }
  if (!prodTfvars.includes('"cloud_build_signing_service_account_email"')) {
    issues.push(
      'approved production tfvars must pin the Cloud Build signing service account email',
    );
  }

  const scripts = packageJson?.scripts ?? {};
  if (
    scripts['deploy:supply-chain:validate'] !==
    'node tools/deploy/validate-supply-chain-signing-config.mjs'
  ) {
    issues.push('package.json missing deploy:supply-chain:validate script');
  }
  if (
    !String(scripts['deploy:config:test'] ?? '').includes(
      'tools/deploy/validate-supply-chain-signing-config.test.mjs',
    )
  ) {
    issues.push('deploy:config:test must include supply-chain signing config tests');
  }

  if (/codex/i.test(cloudBuildText) || /keycloak/i.test(cloudBuildText)) {
    issues.push('release image signing must not depend on Codex or Keycloak identity');
  }

  return {
    valid: issues.length === 0,
    issues,
  };
}

async function readText(relativePath) {
  return fs.readFile(path.join(repoRoot, relativePath), 'utf8');
}

async function main() {
  const cloudBuildConfig = yaml.load(await readText('cloudbuild.sign-image.yaml'));
  const packageJson = JSON.parse(await readText('package.json'));
  const result = validateSupplyChainSigningConfig({
    cloudBuildConfig,
    foundationMain: await readText('deploy/terraform/modules/gke-foundation/main.tf'),
    foundationVariables: await readText('deploy/terraform/modules/gke-foundation/variables.tf'),
    foundationOutputs: await readText('deploy/terraform/modules/gke-foundation/outputs.tf'),
    prodMain: await readText('deploy/terraform/envs/prod/main.tf'),
    prodVariables: await readText('deploy/terraform/envs/prod/variables.tf'),
    prodTfvars: await readText(
      'deploy/config/tenants/vevyiz-tenants.premium-shared-cost.tfvars.json',
    ),
    provenanceGenerator: await readText('tools/deploy/generate-release-provenance-predicate.mjs'),
    packageJson,
  });

  if (!result.valid) {
    console.error('FAIL supply-chain signing config validation');
    for (const issue of result.issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('OK supply-chain signing config validation');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
