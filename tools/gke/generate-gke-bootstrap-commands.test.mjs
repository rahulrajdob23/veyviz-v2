import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const generatorPath = path.join(repoRoot, 'tools', 'gke', 'generate-gke-bootstrap-commands.mjs');
const placeholderInputPath = path.join(repoRoot, 'examples', 'gke', 'operator-inputs.placeholder.yaml');

test('plan mode emits non-mutating GKE bootstrap command categories', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS GKE bootstrap command generation/);
  assert.match(result.stdout, /mode: plan/);
  assert.match(result.stdout, /checked: \d+; skipped: \d+; blocked: 0/);
  assert.match(result.stdout, /This plan output is not authorization to execute/i);
  assert.match(result.stdout, /GKE Standard regional cluster creation/);
  assert.match(result.stdout, /gcloud container clusters create/);
  assert.match(result.stdout, /--enable-private-nodes/);
  assert.match(result.stdout, /--enable-master-authorized-networks/);
  assert.match(result.stdout, /<CONTROL_PLANE_CIDR>/);
  assert.match(result.stdout, /<AUTHORIZED_NETWORKS_CIDR>/);
  assert.match(result.stdout, /Artifact Registry prerequisite checks/);
  assert.match(result.stdout, /gcloud artifacts repositories describe "<ARTIFACT_REGISTRY_REPOSITORY>"/);
  assert.match(result.stdout, /kubectl context setup/);
  assert.match(result.stdout, /gcloud container clusters get-credentials/);
  assert.match(result.stdout, /namespace and foundation render validation/);
  assert.match(result.stdout, /node tools\/k8s\/validate-all-kustomize\.mjs/);
  assert.match(result.stdout, /kubectl kustomize deploy\/k8s\/base\/foundation\/namespaces/);
});

test('plan mode includes node pools and prerequisite placeholders', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /apps-shared/);
  assert.match(result.stdout, /media-edge/);
  assert.match(result.stdout, /batch-optional/);
  assert.match(result.stdout, /Secret Manager and WIF prerequisite placeholders/);
  assert.match(result.stdout, /gcloud iam service-accounts describe "<GSA_EMAIL>"/);
  assert.match(result.stdout, /gcloud secrets describe "<SECRET_NAME>"/);
  assert.match(result.stdout, /cert-manager and ingress prerequisite placeholders/);
  assert.match(result.stdout, /deploy\/k8s\/base\/ingress\/public-https/);
  assert.match(result.stdout, /deploy\/k8s\/base\/ingress\/private-machine-media/);
  assert.match(result.stdout, /Velero prerequisite placeholders/);
  assert.match(result.stdout, /gs:\/\/<GCS_VELERO_BUCKET>/);
});

test('execute mode is refused in this lane', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'execute');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /refuses --mode execute/);
});

test('explicit operator input YAML path is required', () => {
  const result = runGenerator('--mode', 'plan');

  assert.equal(result.status, 1);
  assert.match(result.stderr, /explicit operator input YAML path is required/);
});

test('plan output avoids mutating apply and terraform command text', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /\bkubectl\s+apply\b/);
  assert.doesNotMatch(result.stdout, /\bterraform\s+(apply|destroy)\b/);
  assert.doesNotMatch(result.stdout, /\bgcloud\s+container\s+clusters\s+delete\b/);
});

function runGenerator(...args) {
  return spawnSync(process.execPath, [generatorPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}
