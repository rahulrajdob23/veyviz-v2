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

it.each([true, false])('emits only native creation receipt fields before a result with success=%s', async success => {
  const receipt = { realm: 'test-an', clientId: 'hub-mobile-native-direct',
    clientUuid: '00000000-0000-4000-8000-000000000001', invocationId: 'invocation-1', secret: 'must-not-log' };
  const owner = { ensureClients: jest.fn().mockResolvedValue({ success, clientCreationReceipts: [receipt] }) };
  const lines: string[] = [];
  const run = reconcileTenantClients(owner, env, line => lines.push(line));
  if (success) await run;
  else await expect(run).rejects.toThrow('refused');
  expect(lines.map(line => JSON.parse(line))).toEqual([
    { event: 'tenant_client_created', tenantId: 'test-an', actorId: 'operator',
      realm: receipt.realm, clientId: receipt.clientId, clientUuid: receipt.clientUuid, invocationId: receipt.invocationId },
    { event: 'tenant_client_reconcile', tenantId: 'test-an', actorId: 'operator', success },
  ]);
  expect(lines.join('')).not.toContain('must-not-log');
});

it('explicit native-only mode uses only native operation for every validated target', async () => {
  const owner = { ensureClients: jest.fn(), ensureNativeClient: jest.fn().mockResolvedValue({ success: true }) };
  const emit = jest.fn();
  await reconcileTenantClients(owner, { ...env, IAM_CLIENT_RECONCILE_TENANTS: '["realmtesting","test-an"]', IAM_CLIENT_RECONCILE_NATIVE_ONLY: 'true', MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: 'true' }, emit);
  expect(owner.ensureClients).not.toHaveBeenCalled();
  expect(owner.ensureNativeClient.mock.calls).toEqual([
    [{ tenantId: 'realmtesting', nativeCredentialLoginEnabled: true }],
    [{ tenantId: 'test-an', nativeCredentialLoginEnabled: true }],
  ]);
  expect(emit).toHaveBeenCalledTimes(2);
});
it.each([undefined, 'false', 'TRUE'])('native-only rejects global policy %s before any owner call despite allowlist', async enabled => {
  const owner = { ensureClients: jest.fn(), ensureNativeClient: jest.fn() };
  await expect(reconcileTenantClients(owner, { ...env, IAM_CLIENT_RECONCILE_NATIVE_ONLY: 'true', MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: enabled, MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS: 'test-an' }, jest.fn())).rejects.toThrow('must be enabled');
  expect(owner.ensureClients).not.toHaveBeenCalled();
  expect(owner.ensureNativeClient).not.toHaveBeenCalled();
});
it('native-only refuses an owner without the explicit operation and never falls back to all clients', async () => {
  const owner = { ensureClients: jest.fn() };
  await expect(reconcileTenantClients(owner, { ...env, IAM_CLIENT_RECONCILE_NATIVE_ONLY: 'true', MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: 'true' }, jest.fn())).rejects.toThrow('unavailable');
  expect(owner.ensureClients).not.toHaveBeenCalled();
});
it.each(['TRUE', '1', 'native', ''])('rejects ambiguous native-only selector %s before owner calls', async mode => {
  const owner = { ensureClients: jest.fn(), ensureNativeClient: jest.fn() };
  await expect(reconcileTenantClients(owner, { ...env, IAM_CLIENT_RECONCILE_NATIVE_ONLY: mode, MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED: 'true' }, jest.fn())).rejects.toThrow('must be true or false');
  expect(owner.ensureClients).not.toHaveBeenCalled();
  expect(owner.ensureNativeClient).not.toHaveBeenCalled();
});
