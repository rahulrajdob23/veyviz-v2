import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const generatorPath = path.join(
  repoRoot,
  'tools',
  'gke',
  'generate-wif-secret-manager-commands.mjs',
);
const placeholderInputPath = path.join(
  repoRoot,
  'examples',
  'gke',
  'operator-inputs.placeholder.yaml',
);

test('plan mode emits non-mutating WIF and Secret Manager command categories', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS WIF Secret Manager command generation/);
  assert.match(result.stdout, /mode: plan/);
  assert.match(result.stdout, /checked: \d+; skipped: \d+; blocked: 0/);
  assert.match(result.stdout, /This plan output is not authorization to execute/i);
  assert.match(result.stdout, /Kubernetes ServiceAccount to Google ServiceAccount mapping/);
  assert.match(result.stdout, /kubectl annotate serviceaccount "<KSA_NAME>"/);
  assert.match(result.stdout, /Workload Identity IAM binding command templates/);
  assert.match(result.stdout, /gcloud iam service-accounts add-iam-policy-binding "<GSA_EMAIL>"/);
  assert.match(result.stdout, /Secret Manager secret creation placeholder commands/);
  assert.match(result.stdout, /gcloud secrets create "<SECRET_NAME>"/);
  assert.match(result.stdout, /Secret Manager IAM access placeholder commands/);
  assert.match(result.stdout, /gcloud secrets add-iam-policy-binding "<SECRET_NAME>"/);
  assert.match(result.stdout, /External Secrets and SecretProviderClass prerequisite checks/);
  assert.match(
    result.stdout,
    /kubectl get crd secretproviderclasses\.secrets-store\.csi\.x-k8s\.io/,
  );
  assert.match(result.stdout, /kubectl kustomize deploy\/k8s\/base\/security\/secret-delivery/);
});

test('plan mode includes required per-service secret inventory', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /platform-core/);
  assert.match(result.stdout, /web-nextauth-secret/);
  assert.match(result.stdout, /alerts/);
  assert.match(result.stdout, /alerts-internal-service-token/);
  assert.match(result.stdout, /external-ingest/);
  assert.match(result.stdout, /external-ingest-bootstrap-token-signing-key/);
  assert.match(result.stdout, /watchlist/);
  assert.match(result.stdout, /watchlist-mongo-uri/);
  assert.match(result.stdout, /analytics\/LNPR/);
  assert.match(result.stdout, /analytics-redis-url/);
  assert.match(result.stdout, /recordings/);
  assert.match(result.stdout, /recordings-mongo-uri/);
  assert.match(result.stdout, /forensics/);
  assert.match(result.stdout, /forensics-db-password/);
  assert.match(result.stdout, /reports/);
  assert.match(result.stdout, /reports-summary-llm-api-key/);
  assert.match(result.stdout, /live-video\/media/);
  assert.match(result.stdout, /live-video-turn-static-auth-secret/);
  assert.match(result.stdout, /runtime-config-controller/);
  assert.match(result.stdout, /kubernetes-rbac-only/);
});

test('plan mode includes Redis publisher WIF and Secret Manager activation prerequisites', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /redis-publisher/);
  assert.match(result.stdout, /redis-publisher-bridge/);
  assert.match(result.stdout, /redis-publisher-gateway/);
  assert.match(result.stdout, /redis-publisher-gateway-admin-password/);
  assert.match(result.stdout, /redis-publisher-gateway-url/);
  assert.match(result.stdout, /redis-publisher-acl-fragment/);
  assert.match(result.stdout, /topology-redis-url/);
  assert.match(result.stdout, /api-internal-service-token/);
  assert.match(result.stdout, /runtime registry/i);
  assert.match(result.stdout, /gateway admin password/i);
});

test('plan mode distinguishes WIF, app secrets, and forbidden JSON keys', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Cloud access via WIF/);
  assert.match(result.stdout, /Actual app secrets via Secret Manager/);
  assert.match(result.stdout, /Forbidden service-account JSON keys/);
  assert.match(result.stdout, /service-account JSON keys are forbidden/i);
  assert.match(result.stdout, /GOOGLE_APPLICATION_CREDENTIALS JSON files are forbidden/i);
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

test('plan output avoids live values and direct apply command text', () => {
  const result = runGenerator(placeholderInputPath, '--mode', 'plan');

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /veyviz-[a-z0-9-]+@project-id\.iam\.gserviceaccount\.com/);
  assert.doesNotMatch(result.stdout, /\bkubectl\s+apply\b/);
  assert.doesNotMatch(result.stdout, /\bterraform\s+(apply|destroy)\b/);
});

function runGenerator(...args) {
  return spawnSync(process.execPath, [generatorPath, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
}
