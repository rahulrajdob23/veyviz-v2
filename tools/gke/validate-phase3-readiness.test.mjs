import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const validatorPath = path.join(repoRoot, 'tools', 'gke', 'validate-phase3-readiness.mjs');
const placeholderInputPath = path.join(repoRoot, 'examples', 'gke', 'operator-inputs.placeholder.yaml');

test('plan mode returns a single blocked readiness summary with passing static gates', () => {
  const result = runValidator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /BLOCKED phase 3 readiness/);
  assert.match(result.stdout, /mode: plan; checked: \d+; skipped: \d+; blocked: \d+/);
  assert.match(result.stdout, /PASS: tools\/k8s\/validate-all-kustomize\.mjs/);
  assert.match(result.stdout, /PASS: tools\/k8s\/validate-service-pack-catalog\.mjs/);
  assert.match(result.stdout, /PASS: tools\/k8s\/validate-image-inventory\.mjs/);
  assert.match(result.stdout, /PASS: tools\/k8s\/validate-image-build-readiness\.mjs/);
  assert.match(result.stdout, /PASS: tools\/k8s\/validate-image-release-policy\.mjs/);
  assert.match(result.stdout, /PASS: tools\/k8s\/validate-external-image-policy\.mjs/);
  assert.match(result.stdout, /PASS: tools\/k8s\/validate-vm-helper-elimination\.mjs/);
  assert.match(result.stdout, /PASS: tools\/gke\/validate-operator-inputs\.mjs/);
  assert.match(result.stdout, /PASS: tools\/gke\/generate-image-publish-commands\.mjs/);
  assert.match(result.stdout, /PASS: tools\/gke\/generate-gke-bootstrap-commands\.mjs/);
  assert.match(result.stdout, /PASS: tools\/gke\/generate-wif-secret-manager-commands\.mjs/);
  assert.match(result.stdout, /PASS: tools\/gke\/generate-data-plane-commands\.mjs/);
  assert.match(result.stdout, /SKIPPED: execute mode skipped in plan mode/);
});

test('plan mode marks all execute-lane blockers explicitly', () => {
  const result = runValidator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  for (const blocker of [
    'real image push',
    'real SBOM/provenance/signing',
    'immutable digest capture',
    'external image mirror/approval/digest evidence',
    'real GKE bootstrap',
    'real WIF/Secret Manager execution',
    'real data-plane provisioning',
    'platform-core live deployment',
    'live media proof execution',
    'backup/restore verification',
    'rollback rehearsal',
    'pilot deployment',
  ]) {
    assert.match(result.stdout, new RegExp(`BLOCKED: ${escapeRegExp(blocker)}`));
  }
});

test('execute mode is refused in this lane', () => {
  const result = runValidator(placeholderInputPath, '--mode', 'execute');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Lane 8 refuses --mode execute/);
});

test('explicit operator input YAML path is required', () => {
  const result = runValidator('--mode', 'plan');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /explicit operator input YAML path is required/);
});

test('plan output avoids live values and mutation verbs as executed actions', () => {
  const result = runValidator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /mongodb(?:\+srv)?:\/\//i);
  assert.doesNotMatch(result.stdout, /redis:\/\//i);
  assert.doesNotMatch(result.stdout, /postgres(?:ql)?:\/\//i);
  assert.doesNotMatch(result.stdout, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com/);
  assert.doesNotMatch(result.stdout, /\bexecuted:\s*(gcloud|kubectl apply|terraform|docker push|cosign sign)\b/i);
});

function runValidator(...args) {
  return spawnSync(process.execPath, [validatorPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 20,
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
