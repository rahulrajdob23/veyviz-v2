import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import yaml from 'js-yaml';

function render(enabled, nativeOnly = false) {
  const args = ['template', 'veyviz-staging', 'deploy/helm/veyviz-hub', '-f',
    'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml',
    '--set', `tenantClientReconcile.enabled=${enabled}`, '--set', `tenantClientReconcile.nativeOnly=${nativeOnly}`, '--set-string', 'tenantClientReconcile.tenants[0]=test-an',
    '--set-string', 'tenantClientReconcile.actorId=staging-stream-health-repair'];
  return yaml.loadAll(execFileSync('helm', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }))
    .find(row => row?.kind === 'Job' && row.metadata?.name === 'tenant-client-reconcile');
}

test('disabled client reconciliation renders no hook', () => { assert.equal(render(false), undefined); });
test('explicit reconciliation uses owner identity, pinned image mechanism, scoped targets and file secrets', () => {
  const job = render(true);
  assert.equal(job.metadata.annotations['helm.sh/hook'], 'post-install,post-upgrade');
  const pod = job.spec.template;
  assert.equal(pod.spec.serviceAccountName, 'iam-service');
  assert.equal(pod.metadata.labels['app.kubernetes.io/part-of'], undefined);
  assert.equal(pod.spec.automountServiceAccountToken, false);
  const container = pod.spec.containers[0];
  assert.deepEqual(container.command, ['node', 'dist/tenant-client-reconcile.main.js']);
  assert.equal(container.ports, undefined);
  const env = Object.fromEntries(container.env.map(row => [row.name, row.value]));
  assert.deepEqual(JSON.parse(env.IAM_CLIENT_RECONCILE_TENANTS), ['test-an']);
  assert.equal(env.KEYCLOAK_CLIENT_SECRET_BRIDGE_FILE, '/run/secrets/veyviz/KEYCLOAK_CLIENT_SECRET_BRIDGE');
  assert.equal(env.KEYCLOAK_CLIENT_SECRET_BRIDGE, undefined);
  assert.equal(env.IAM_CLIENT_RECONCILE_NATIVE_ONLY, 'false');
  assert.equal(job.spec.backoffLimit, 0);
});

test('explicit native-only setting is delivered as a literal boolean string to the same owner hook', () => {
  const job = render(true, true);
  const container = job.spec.template.spec.containers[0];
  const env = Object.fromEntries(container.env.map(row => [row.name, row.value]));
  assert.equal(env.IAM_CLIENT_RECONCILE_NATIVE_ONLY, 'true');
  assert.equal(env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED, 'true');
  assert.deepEqual(JSON.parse(env.IAM_CLIENT_RECONCILE_TENANTS), ['test-an']);
  assert.deepEqual(container.command, ['node', 'dist/tenant-client-reconcile.main.js']);
});
test('native-only selector rejects a nonboolean chart value', () => {
  assert.throws(() => render(true, 'native'), /nativeOnly must be a boolean/);
});
