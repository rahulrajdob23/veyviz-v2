const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../..');
const beforeDir = path.join(__dirname, 'customer-native-policy-before');
fs.mkdirSync(beforeDir, { recursive: true });
const custody = [];
function edit(relative, from, to) {
  const file = path.join(root, relative);
  const bytes = fs.readFileSync(file);
  const source = bytes.toString('utf8');
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  from = from.replace(/\r?\n/g, eol);
  to = to.replace(/\r?\n/g, eol);
  assert.equal(source.split(from).length, 2, relative);
  const backup = path.join(beforeDir, relative.replaceAll('/', '__'));
  if (fs.existsSync(backup)) {
    const previous = custody.filter(entry => entry.relative === relative).at(-1);
    assert.ok(previous, 'Do not overwrite before copies from another run');
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), previous.after);
  } else fs.writeFileSync(backup, bytes);
  const after = Buffer.from(source.replace(from, to));
  fs.writeFileSync(file, after);
  custody.push({ relative, before: crypto.createHash('sha256').update(bytes).digest('hex'), after: crypto.createHash('sha256').update(after).digest('hex'), eol });
  fs.writeFileSync(path.join(beforeDir, 'custody.json'), JSON.stringify(custody, null, 2));
}
edit('services/tenancy/src/iam-identity-provisioner.ts', `  /**
   * \`nativeCredentialLoginEnabled\` is deliberately NOT sent, which means the confidential
   * direct-grant client is not created. AUTH-001 keeps that client default-off with an explicit
   * tenant allowlist, so a newly provisioned tenant must not get one by inheriting a default. Any
   * tenant that needs it is an explicit deployment decision, not a side effect of being created.
   */
  ensureClients(request: IdentityProvisionRequest) {
    return this.converge(IAM_PROVISIONER_COMMANDS.ensureClients, request, {});
  }`, `  ensureClients(request: IdentityProvisionRequest) {
    // Customer creation uses the same default-off native sign-in policy as the Gateway.
    return this.converge(IAM_PROVISIONER_COMMANDS.ensureClients, request, {
      nativeCredentialLoginEnabled: process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED === 'true',
    });
  }`);
edit('services/tenancy/src/iam-identity-provisioner.spec.ts', `// AUTH-001 keeps the confidential direct-grant client default-off behind an explicit tenant
// allowlist. A newly created tenant must not get one by inheriting a default from its own creation.
test('ensure-clients never asks for the native credential login client', async () => {
  const adapter = provisioner(() => converged('client:hub-web'));

  await adapter.ensureClients(REQUEST);

  assert.deepEqual(sent[0].message.body, {});
  assert.equal(
    JSON.stringify(sent[0].message).includes('nativeCredentialLogin'),
    false,
    'the direct-grant client must not be requested at provisioning time, in any form',
  );
});`, `test('customer ensure-clients follows the strict default-off native sign-in policy', async () => {
  const original = process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED;
  try {
    for (const value of [undefined, 'false', 'TRUE', 'true']) {
      restoreEnv('MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED', value);
      const adapter = provisioner(() => converged('client:hub-web'));
      await adapter.ensureClients(REQUEST);
      assert.deepEqual(sent[0].message.body, { nativeCredentialLoginEnabled: value === 'true' });
      assert.equal(sent[0].message.tenantId, REQUEST.slug);
      await adapter.onModuleDestroy();
    }
  } finally {
    restoreEnv('MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED', original);
  }
});`);
edit('services/iam/src/tenant-client-reconcile.main.ts', `tenants.some(value => typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(value))`, `tenants.some(value => typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(value) ||
        value === 'master' || value === env.PLATFORM_OPERATOR_REALM?.trim())`);
edit('services/iam/src/tenant-client-reconcile.main.ts', `nativeCredentialLoginEnabled: nativeEnabled.has(tenantId)`, `nativeCredentialLoginEnabled: env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED === 'true' || nativeEnabled.has(tenantId)`);
edit('services/iam/src/tenant-client-reconcile.main.spec.ts', `it('preserves explicitly allowlisted native credential behavior`, `it.each(['false', 'TRUE', 'true'])('repairs a customer using native sign-in policy %s without a tenant allowlist', async (value) => {
  const owner = { ensureClients: jest.fn().mockResolvedValue({ success: true }) };
  await reconcileTenantClients(owner, { ...env, MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: value }, jest.fn());
  expect(owner.ensureClients).toHaveBeenCalledWith({ tenantId: 'test-an', nativeCredentialLoginEnabled: value === 'true' });
});
it.each(['master', 'platform-operators'])('rejects system realm %s before owner calls', async (tenant) => {
  const owner = { ensureClients: jest.fn() };
  await expect(reconcileTenantClients(owner, { ...env, IAM_CLIENT_RECONCILE_TENANTS: JSON.stringify([tenant]), PLATFORM_OPERATOR_REALM: 'platform-operators', MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: 'true' }, jest.fn())).rejects.toThrow();
  expect(owner.ensureClients).not.toHaveBeenCalled();
});
it('preserves explicitly allowlisted native credential behavior`);
edit('deploy/helm/veyviz-hub/templates/tenant-client-reconcile-job.yaml', `            - name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS`, `            - name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED
              value: {{ ternary "true" "false" (.Values.mobileApi.nativeCredentialLoginEnabled | default false) | quote }}
            - name: PLATFORM_OPERATOR_REALM
              value: {{ .Values.platformOperator.realm | default "" | quote }}
            - name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS`);
edit('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml', `            - name: TENANCY_MONGO_URI_FILE`, `            - name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED
              value: {{ ternary "true" "false" (.Values.mobileApi.nativeCredentialLoginEnabled | default false) | quote }}
            - name: TENANCY_MONGO_URI_FILE`);
console.log(JSON.stringify({ modifiedFiles: [...new Set(custody.map(entry => entry.relative))], changes: custody.length }));
