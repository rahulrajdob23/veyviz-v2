import { reconciliationTargets, reconcileTenantClients } from './tenant-client-reconcile.main';

const env = { IAM_CLIENT_RECONCILE_TENANTS: '["test-an"]', IAM_CLIENT_RECONCILE_ACTOR_ID: 'operator' };
it.each(['[]', '["test-an","test-an"]', '["*"]', '["../master"]'])('rejects unsafe target list %s before owner calls', (targets) => {
  expect(() => reconciliationTargets({ ...env, IAM_CLIENT_RECONCILE_TENANTS: targets })).toThrow();
});
it('calls only the explicit owner target and emits no owner details or credentials', async () => {
  const owner = { ensureClients: jest.fn().mockResolvedValue({ success: true, results: [{ secret: 'must-not-log' }] }) };
  const emit = jest.fn();
  await reconcileTenantClients(owner, env, emit);
  expect(owner.ensureClients).toHaveBeenCalledWith({ tenantId: 'test-an', nativeCredentialLoginEnabled: false });
  expect(emit.mock.calls[0][0]).not.toContain('must-not-log');
  expect(JSON.parse(emit.mock.calls[0][0])).toMatchObject({ tenantId: 'test-an', actorId: 'operator', success: true });
});
it.each(['false', 'TRUE', 'true'])('repairs a customer using native sign-in policy %s without a tenant allowlist', async (value) => {
  const owner = { ensureClients: jest.fn().mockResolvedValue({ success: true }) };
  await reconcileTenantClients(owner, { ...env, MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: value }, jest.fn());
  expect(owner.ensureClients).toHaveBeenCalledWith({ tenantId: 'test-an', nativeCredentialLoginEnabled: value === 'true' });
});
it.each(['master', 'platform-operators'])('rejects system realm %s before owner calls', async (tenant) => {
  const owner = { ensureClients: jest.fn() };
  await expect(reconcileTenantClients(owner, { ...env, IAM_CLIENT_RECONCILE_TENANTS: JSON.stringify([tenant]), PLATFORM_OPERATOR_REALM: 'platform-operators', MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: 'true' }, jest.fn())).rejects.toThrow();
  expect(owner.ensureClients).not.toHaveBeenCalled();
});
it('preserves explicitly allowlisted native credential behavior and fails the hook on refusal', async () => {
  const owner = { ensureClients: jest.fn().mockResolvedValue({ success: false }) };
  await expect(reconcileTenantClients(owner, { ...env, MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS: 'test-an' }, jest.fn())).rejects.toThrow('refused');
  expect(owner.ensureClients).toHaveBeenCalledWith({ tenantId: 'test-an', nativeCredentialLoginEnabled: true });
});
