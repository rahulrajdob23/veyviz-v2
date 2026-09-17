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
  today = new Date().toISOString().slice(0, 10),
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
    'generate-image-sbom',
    'scan-image-vulnerabilities',
    'generate-provenance-predicate',
    'cosign-sign',
    'cosign-attest-sbom',
    'cosign-attest-provenance',
    'export-release-evidence',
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
    !cloudBuildText.includes('_PROVENANCE_PREDICATE') ||
    !cloudBuildText.includes('_VULNERABILITY_REPORT')
  ) {
    issues.push(
      'signing Cloud Build config must create SBOM, provenance, and vulnerability evidence',
    );
  }
  for (const required of [
    '_SOURCE_REVISION',
    '_ORIGIN_BUILD_ID',
    '_IMAGE_CLASSIFICATION',
    '_MIRRORED_SOURCE',
    '_EVIDENCE_BUCKET',
    '_EVIDENCE_PREFIX',
  ]) {
    if (!cloudBuildText.includes(required)) {
      issues.push(`signing Cloud Build config must bind ${required}`);
    }
  }
  if (
    cloudBuildConfig?.substitutions?._SOURCE_URI !==
    'https://github.com/accumenbridge/veyviz-mobile-app-v2.git'
  ) {
    issues.push('release signing provenance must identify the current source repository');
  }
  if (!/reproducible:\s*false/u.test(cloudBuildText)) {
    issues.push(
      'release signing provenance must not claim byte-for-byte reproducibility for non-hermetic builds',
    );
  }
  if (/reproducible:\s*true/u.test(cloudBuildText)) {
    issues.push('release signing provenance contains a false reproducible=true claim');
  }
  const vulnerabilityStep = cloudBuildConfig.steps?.find(
    (candidate) => candidate.id === 'scan-image-vulnerabilities',
  );
  if (
    !Array.isArray(vulnerabilityStep?.args) ||
    !vulnerabilityStep.args.includes('--fail-on') ||
    !vulnerabilityStep.args.includes('critical')
  ) {
    issues.push('signing Cloud Build config must fail closed on critical image vulnerabilities');
  }
  const evidenceStep = cloudBuildConfig.steps?.find(
    (candidate) => candidate.id === 'export-release-evidence',
  );
  if (
    evidenceStep?.entrypoint !== 'gcloud' ||
    !Array.isArray(evidenceStep?.args) ||
    !evidenceStep.args.includes('storage') ||
    !evidenceStep.args.includes('cp')
  ) {
    issues.push('signing Cloud Build config must export SBOM and provenance evidence');
  }
  for (const imageKey of [
    '_COSIGN_IMAGE',
    '_NODE_IMAGE',
    '_SYFT_IMAGE',
    '_GRYPE_IMAGE',
    '_CLOUD_SDK_IMAGE',
  ]) {
    if (!/@sha256:[a-f0-9]{64}$/u.test(cloudBuildConfig?.substitutions?.[imageKey] ?? '')) {
      issues.push(`signing Cloud Build config must pin ${imageKey} by digest`);
    }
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
    [
      'google_service_account.release_build',
      /resource\s+"google_service_account"\s+"release_build"/u,
    ],
    ['cloud_build_release_service_account_id', /cloud_build_release_service_account_id/u],
    ['roles/artifactregistry.writer', /roles\/artifactregistry\.writer/u],
    ['roles/logging.logWriter', /roles\/logging\.logWriter/u],
    ['roles/storage.objectViewer', /roles\/storage\.objectViewer/u],
    ['roles/storage.objectCreator', /roles\/storage\.objectCreator/u],
    [
      'google_storage_bucket.release_evidence',
      /resource\s+"google_storage_bucket"\s+"release_evidence"/u,
    ],
    ['release evidence versioning', /versioning\s*\{[\s\S]*enabled\s*=\s*true/u],
    ['release evidence retention', /retention_policy\s*\{[\s\S]*retention_period\s*=\s*31536000/u],
    ['release evidence prevent_destroy', /release_evidence[\s\S]*prevent_destroy\s*=\s*true/u],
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
  let releaseServiceAccountId = null;
  try {
    releaseServiceAccountId = JSON.parse(prodTfvars).cloud_build_release_service_account_id;
  } catch {
    issues.push('approved production tfvars must be valid JSON');
  }
  if (releaseServiceAccountId !== 'veyviz-product-release-build') {
    issues.push(
      'approved production tfvars must pin the Terraform-owned Cloud Build release service account ID',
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

  // The signing lane must authenticate as its own Cloud Build service account and nothing
  // else - not Codex, and not a human Keycloak session. This used to be a bare substring
  // test for the word, which broke the moment the config had a legitimate reason to NAME
  // keycloak: it is one of the images being signed, and it carries a dated vulnerability
  // acceptance that has to explain itself. Naming an image is not authenticating as it.
  //
  // So the acceptance data is excluded and the rest of the config still fails on any
  // mention at all. The exclusion is narrow on purpose - everything that actually wires up
  // identity (serviceAccount, the KMS key, step env, step args) is still scanned whole.
  const identityText = serialized({
    ...cloudBuildConfig,
    steps: (cloudBuildConfig?.steps ?? []).map((step) =>
      step?.id === 'write-vulnerability-policy'
        ? {
            ...step,
            args: (step.args ?? []).filter(
              (arg) => !(typeof arg === 'string' && arg.includes('ACCEPTED')),
            ),
          }
        : step,
    ),
  });
  if (/codex/i.test(identityText) || /keycloak/i.test(identityText)) {
    issues.push('release image signing must not depend on Codex or Keycloak identity');
  }

  issues.push(...vulnerabilityPolicyIssues(cloudBuildConfig, today));

  return {
    valid: issues.length === 0,
    issues,
  };
}

/**
 * The scan gate filters two classes of critical finding: ones with no published
 * fix anywhere, and a named list of vendor-only findings in images we mirror but
 * do not build. That second list is the dangerous one - an allowlist nobody
 * revisits stops being a decision and becomes a hole. Every entry therefore
 * carries an expiry, and this check turns the expiry into a failing gate rather
 * than a comment.
 */
export function vulnerabilityPolicyIssues(cloudBuildConfig, today) {
  const issues = [];
  const policyStep = cloudBuildConfig?.steps?.find(
    (candidate) => candidate.id === 'write-vulnerability-policy',
  );
  if (!policyStep) {
    issues.push('signing Cloud Build config missing write-vulnerability-policy');
    return issues;
  }
  const scanStep = cloudBuildConfig.steps?.find(
    (candidate) => candidate.id === 'scan-image-vulnerabilities',
  );
  if (!scanStep?.args?.includes('-c') || !scanStep.args.includes('${_VULNERABILITY_POLICY}')) {
    issues.push('vulnerability scan must run under the generated grype policy');
  }
  if (!scanStep?.waitFor?.includes('write-vulnerability-policy')) {
    issues.push('vulnerability scan must wait for the generated grype policy');
  }

  const script = policyStep.args?.find(
    (arg) => typeof arg === 'string' && arg.includes('ACCEPTED'),
  );
  const match = /const ACCEPTED = (\[[\s\S]*?\n\]);/u.exec(script ?? '');
  if (!match) {
    issues.push('write-vulnerability-policy must declare a parseable ACCEPTED list');
    return issues;
  }
  let accepted;
  try {
    accepted = JSON.parse(match[1]);
  } catch {
    issues.push('write-vulnerability-policy ACCEPTED list must be strict JSON');
    return issues;
  }

  for (const entry of accepted) {
    const label = `${entry?.image ?? '?'} ${entry?.vulnerability ?? '?'}`;
    for (const field of ['image', 'package', 'vulnerability', 'expires', 'reason']) {
      if (typeof entry?.[field] !== 'string' || entry[field].length === 0) {
        issues.push(`vulnerability acceptance ${label} missing ${field}`);
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(entry?.expires ?? '')) {
      issues.push(`vulnerability acceptance ${label} needs an ISO expiry date`);
      continue;
    }
    if (entry.expires < today) {
      issues.push(
        `vulnerability acceptance ${label} expired on ${entry.expires}; re-scan and either drop it or record a fresh decision`,
      );
    }
  }
  return issues;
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
      'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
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
