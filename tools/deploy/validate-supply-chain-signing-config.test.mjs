import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

import yaml from 'js-yaml';

import { validateSupplyChainSigningConfig } from './validate-supply-chain-signing-config.mjs';

async function checkedInFixture() {
  return {
    cloudBuildConfig: yaml.load(await fs.readFile('cloudbuild.sign-image.yaml', 'utf8')),
    foundationMain: await fs.readFile('deploy/terraform/modules/gke-foundation/main.tf', 'utf8'),
    foundationVariables: await fs.readFile(
      'deploy/terraform/modules/gke-foundation/variables.tf',
      'utf8',
    ),
    foundationOutputs: await fs.readFile(
      'deploy/terraform/modules/gke-foundation/outputs.tf',
      'utf8',
    ),
    prodMain: await fs.readFile('deploy/terraform/envs/prod/main.tf', 'utf8'),
    prodVariables: await fs.readFile('deploy/terraform/envs/prod/variables.tf', 'utf8'),
    prodTfvars: await fs.readFile(
      'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
      'utf8',
    ),
    provenanceGenerator: await fs.readFile(
      'tools/deploy/generate-release-provenance-predicate.mjs',
      'utf8',
    ),
    packageJson: JSON.parse(await fs.readFile('package.json', 'utf8')),
  };
}

test('checked-in supply-chain signing lane is Terraform and Cloud Build reproducible', async () => {
  const result = validateSupplyChainSigningConfig(await checkedInFixture());

  assert.equal(result.valid, true, result.issues.join('\n'));
});

test('supply-chain signing validator rejects non-KMS signing configs', async () => {
  const fixture = await checkedInFixture();
  fixture.cloudBuildConfig.substitutions._KMS_KEY_REF = 'env://local-cosign-key';

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /gcpkms/);
});

test('supply-chain signing validator rejects missing Terraform KMS resources', async () => {
  const fixture = await checkedInFixture();
  fixture.foundationMain = fixture.foundationMain.replace(/google_kms_crypto_key/g, 'missing_kms');

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /google_kms_crypto_key/);
});

test('supply-chain signing validator rejects missing Cloud Build KMS viewer grant', async () => {
  const fixture = await checkedInFixture();
  fixture.foundationMain = fixture.foundationMain
    .replace(
      /resource "google_kms_crypto_key_iam_member" "release_signing_cloud_build_viewer" \{[\s\S]*?\n\}/u,
      '',
    )
    .replace(/roles\/cloudkms\.viewer/u, 'roles/cloudkms.missingViewer');

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /cloudkms\.viewer/);
});

test('supply-chain signing validator rejects unpinned Cloud Build signing identity', async () => {
  const fixture = await checkedInFixture();
  fixture.prodTfvars = fixture.prodTfvars.replace(
    /"cloud_build_release_service_account_id": "[^"]+"/u,
    '"cloud_build_release_service_account_id": null',
  );

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /Cloud Build release service account/);
});

test('supply-chain signing validator rejects missing writable cosign home', async () => {
  const fixture = await checkedInFixture();
  fixture.cloudBuildConfig.steps = fixture.cloudBuildConfig.steps.map((step) =>
    step.id === 'cosign-verify' ? { ...step, env: [] } : step,
  );

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /HOME=\/tmp/);
});

test('supply-chain signing validator rejects missing Cloud Build Docker auth', async () => {
  const fixture = await checkedInFixture();
  fixture.cloudBuildConfig.steps = fixture.cloudBuildConfig.steps.map((step) =>
    step.id === 'cosign-sign' ? { ...step, env: ['HOME=/tmp'] } : step,
  );

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /Docker auth/);
});

test('supply-chain signing validator rejects missing provenance generation', async () => {
  const fixture = await checkedInFixture();
  fixture.cloudBuildConfig.steps = fixture.cloudBuildConfig.steps.filter(
    (step) => step.id !== 'generate-provenance-predicate',
  );

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /generate-provenance-predicate/);
});

test('supply-chain signing validator rejects missing exported predicate evidence', async () => {
  const fixture = await checkedInFixture();
  fixture.cloudBuildConfig.steps = fixture.cloudBuildConfig.steps.filter(
    (step) => step.id !== 'export-release-evidence',
  );

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /export-release-evidence|export SBOM and provenance/u);
});
test('supply-chain signing validator rejects missing critical vulnerability scan', async () => {
  const fixture = await checkedInFixture();
  fixture.cloudBuildConfig.steps = fixture.cloudBuildConfig.steps.filter(
    (step) => step.id !== 'scan-image-vulnerabilities',
  );

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(
    result.issues.join('\n'),
    /scan-image-vulnerabilities|critical image vulnerabilities/u,
  );
});

test('supply-chain validator rejects an ephemeral release evidence store', async () => {
  const fixture = await checkedInFixture();
  fixture.foundationMain = fixture.foundationMain
    .replace(/\r\n?/gu, '\n')
    .replace(/resource\s+"google_storage_bucket"\s+"release_evidence"[\s\S]*?\n\}\n/u, '');

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /release_evidence|release evidence/u);
});
test('vulnerability acceptances stop being accepted once they expire', async () => {
  const fixture = await checkedInFixture();

  // Every entry is dated. Asked from far enough in the future, all of them are
  // stale, and the gate must say so rather than keep waving them through.
  const result = validateSupplyChainSigningConfig({ ...fixture, today: '2099-01-01' });

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /expired on \d{4}-\d{2}-\d{2}/);
});

test('supply-chain signing validator rejects a scan that ignores the generated policy', async () => {
  const fixture = await checkedInFixture();
  const scanStep = fixture.cloudBuildConfig.steps.find(
    (step) => step.id === 'scan-image-vulnerabilities',
  );
  scanStep.args = scanStep.args.filter((arg) => arg !== '-c' && arg !== '${_VULNERABILITY_POLICY}');

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /must run under the generated grype policy/);
});

test('vulnerability acceptances must each carry a reason', async () => {
  const fixture = await checkedInFixture();
  const policyStep = fixture.cloudBuildConfig.steps.find(
    (step) => step.id === 'write-vulnerability-policy',
  );
  policyStep.args = policyStep.args.map((arg) =>
    typeof arg === 'string' && arg.includes('ACCEPTED')
      ? arg.replace(/"reason":"[^"]*"/u, '"reason":""')
      : arg,
  );

  const result = validateSupplyChainSigningConfig(fixture);

  assert.equal(result.valid, false);
  assert.match(result.issues.join('\n'), /missing reason/);
});

test('a first-party image takes an acceptance only when the entry opts in by name', async () => {
  const fixture = await checkedInFixture();
  const policyStep = fixture.cloudBuildConfig.steps.find(
    (step) => step.id === 'write-vulnerability-policy',
  );
  const script = policyStep.args.find((arg) => typeof arg === 'string' && arg.includes('ACCEPTED'));
  const accepted = JSON.parse(/const ACCEPTED = (\[[\s\S]*?\n\]);/u.exec(script)[1]);

  // We build our own images, so a fixable critical in one of ours is our problem.
  // The single exception is Keycloak, where the flaw sits in a vendor binary we only
  // copy themes into - and it has to say so explicitly to be picked up at all.
  const firstParty = accepted.filter((entry) => entry.firstParty === true);
  assert.deepEqual(
    [...new Set(firstParty.map((entry) => entry.image))],
    ['keycloak'],
    'a new first-party acceptance is a deliberate decision, not a default',
  );
  assert.ok(
    firstParty.some(
      (entry) =>
        entry.package === 'bcprov-jdk18on' &&
        entry.vulnerability === 'GHSA-9pwp-9qqc-pr26' &&
        entry.expires === '2026-10-05',
    ),
    'the temporary Keycloak exception must stay tied to this package, finding, and expiry',
  );
  for (const entry of firstParty) {
    assert.ok(
      entry.reason.length > 80,
      `${entry.image} must justify why our own image carries a vendor flaw`,
    );
  }

  // The filter must be an exclusive either/or, not an "also include". Otherwise a
  // mirrored image would inherit first-party exceptions and vice versa.
  assert.match(
    script,
    /classification === 'mirrored-support' \? !entry\.firstParty : entry\.firstParty === true/u,
    'first-party and mirrored-support acceptances must not leak into each other',
  );
});
