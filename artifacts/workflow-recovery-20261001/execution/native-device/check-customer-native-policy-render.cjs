const fs = require('node:fs');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const yaml = require('yaml');
const path = require('node:path');
const root = path.resolve(__dirname, '../../../..');
const overlay = path.relative(root, path.join(__dirname, 'customer-native-policy-runtime-overlay.yaml'));
const report = { status: 'running', deploymentExecuted: false, checks: [] };
function check(name, fn) { fn(); report.checks.push(name); }
function render(enabled) {
  const args = ['template', 'veyviz-staging', 'deploy/helm/veyviz-hub', '-n', 'veyviz-staging', '-f', 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml', '-f', overlay,
    '--set', `mobileApi.nativeCredentialLoginEnabled=${enabled}`, '--show-only', 'templates/runtime-bundle-cost-cell.yaml', '--show-only', 'templates/tenant-client-reconcile-job.yaml'];
  const result = cp.spawnSync('helm', args, { cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr?.slice(0, 1000));
  // Parse entirely in memory. Never save generated Secrets or private PKI material.
  return yaml.parseAllDocuments(result.stdout).map(doc => doc.toJSON()).filter(Boolean);
}
try {
  for (const enabled of [false, true]) {
    const documents = render(enabled);
    const tenancy = documents.find(doc => doc.kind === 'Deployment' && doc.metadata.name === 'tenancy-service');
    const gateway = documents.find(doc => doc.kind === 'ConfigMap' && doc.metadata.name === 'api-gateway-core-config');
    const job = documents.find(doc => doc.kind === 'Job' && doc.metadata.name === 'tenant-client-reconcile');
    assert.ok(tenancy && gateway && job, 'Required rendered owners exist');
    const env = tenancy.spec.template.spec.containers[0].env;
    const jobEnv = job.spec.template.spec.containers[0].env;
    const held = name => jobEnv.find(entry => entry.name === name)?.value;
    check(`policy_${enabled}_agrees_across_gateway_creation_repair`, () => {
      assert.equal(gateway.data.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED, String(enabled));
      assert.equal(env.find(entry => entry.name === 'MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED')?.value, String(enabled));
      assert.equal(held('MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED'), String(enabled));
    });
    check(`policy_${enabled}_repair_bounded_no_new_manual_allowlist`, () => {
      assert.deepEqual(JSON.parse(held('IAM_CLIENT_RECONCILE_TENANTS')), ['gated-community']);
      assert.equal(held('IAM_CLIENT_RECONCILE_ACTOR_ID'), 'workflow-recovery-20261001');
      assert.ok(!gateway.data.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS.split(',').includes('gated-community'));
      assert.equal(job.spec.backoffLimit, 0);
      assert.equal(job.spec.activeDeadlineSeconds, 300);
    });
  }
  report.status = 'pass';
} catch (error) { report.status = 'fail'; report.error = { message: error.message, stack: error.stack }; process.exitCode = 1; }
report.sources = ['services/tenancy/src/iam-identity-provisioner.ts', 'services/iam/src/tenant-client-reconcile.main.ts', 'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml', 'deploy/helm/veyviz-hub/templates/tenant-client-reconcile-job.yaml'].map(file => ({ file, sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex') }));
fs.writeFileSync(path.join(__dirname, 'customer-native-policy-render-check.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ status: report.status, checks: report.checks, error: report.error?.message }));
