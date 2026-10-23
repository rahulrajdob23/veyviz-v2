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
it('preserves explicitly allowlisted native credential behavior and fails the hook on refusal', async () => {
  const owner = { ensureClients: jest.fn().mockResolvedValue({ success: false }) };
  await expect(reconcileTenantClients(owner, { ...env, MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS: 'test-an' }, jest.fn())).rejects.toThrow('refused');
  expect(owner.ensureClients).toHaveBeenCalledWith({ tenantId: 'test-an', nativeCredentialLoginEnabled: true });
});
