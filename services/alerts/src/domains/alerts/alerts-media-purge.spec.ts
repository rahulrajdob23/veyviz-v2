import { AlertsDomainService } from './alerts.service';
import { RESPONSE_POLICY_MODEL } from '../../response-policy/response-policy.store';

describe('Alerts native media purge join', () => {
  const before = { token: process.env.INTERNAL_SERVICE_TOKEN, file: process.env.INTERNAL_SERVICE_TOKEN_FILE };
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'purge-test-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE; });
  afterEach(() => {
    if (before.token === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = before.token;
    if (before.file === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = before.file;
  });
  function fixture() {
    const events: string[] = [];
    const session = { id: 'same-transaction' };
    const removeAlerts = jest.fn((_filter: unknown, _options: unknown) => ({ exec: async () => { events.push('alerts_deleted'); return { deletedCount: 3 }; } }));
    const policy = { deleteMany: jest.fn(() => ({ exec: async () => ({ deletedCount: 0 }) })) };
    const mediaOwner = {
      authorizeTenantPurge: jest.fn(async () => { events.push('authorized'); }),
      prepareTenantPurge: jest.fn(async () => { events.push('native_confirmed'); }),
      purgeConfirmedInSession: jest.fn(async () => { events.push('grants_deleted'); return 2; }),
    };
    const workspace = { beginPurge: jest.fn(async () => { events.push('quiesced'); return { alreadyPurged: false }; }),
      assertPurgeDrained: jest.fn(async (_tenant: string, check: (session: unknown) => Promise<void>) => { events.push('drain_transaction'); await check(session); }),
      purgeTenant: jest.fn(async (_tenant: string, beforePurge: (session: unknown) => Promise<void>) => {
      events.push('transaction'); await beforePurge(session);
      return { alertTriageReceipts: 0, alertPreferences: 0, alertPreferenceReceipts: 0, triageWorkflowOutboxDeleted: 0 };
    }) };
    const service = Object.assign(Object.create(AlertsDomainService.prototype), {
      alertModel: { db: { models: { [RESPONSE_POLICY_MODEL]: policy } }, deleteMany: removeAlerts },
      alertTypeModel: { deleteMany: jest.fn(() => ({ exec: async () => ({ deletedCount: 0 }) })) },
      alertTypes: { purgeTaxonomyOperations: jest.fn(async () => ({ deletedCount: 0 })) },
      incidentChanges: { purgeTenant: jest.fn(async () => undefined) }, triage: {}, preferences: {},
      alertsOutbox: { purgeTenant: jest.fn(async () => ({ deletedCount: 0 })) }, workspace, mediaOwner,
      preparedPolicyOperation: { requireDrained: jest.fn(async () => { events.push('drained'); }) },
    }) as AlertsDomainService;
    return { service, mediaOwner, workspace, removeAlerts, session, events, preparedPolicyOperation: Reflect.get(service, 'preparedPolicyOperation') };
  }
  const payload = { tenantId: 'tenant-a', purgeId: 'purge-1', internalToken: 'purge-test-token' };
  it('preserves Alert references and grant bindings when native disposition is unknown', async () => {
    const f = fixture(); f.mediaOwner.prepareTenantPurge.mockRejectedValue(new Error('native disposition unknown'));
    await expect(f.service.purgeTenant(payload)).rejects.toThrow('native disposition unknown');
    expect(f.workspace.purgeTenant).not.toHaveBeenCalled(); expect(f.removeAlerts).not.toHaveBeenCalled();
    expect(f.mediaOwner.purgeConfirmedInSession).not.toHaveBeenCalled();
  });
  it('deletes native-confirmed grant records and Alert references inside the same workspace transaction', async () => {
    const f = fixture(); const result = await f.service.purgeTenant(payload);
    expect(f.events).toEqual(['authorized', 'quiesced', 'drain_transaction', 'drained', 'native_confirmed', 'transaction', 'drained', 'grants_deleted', 'alerts_deleted']);
    expect(f.mediaOwner.purgeConfirmedInSession).toHaveBeenCalledWith('tenant-a', f.session, 'purge-1');
    expect(f.removeAlerts).toHaveBeenCalledWith({ tenantId: 'tenant-a' }, { session: f.session });
    expect(result).toMatchObject({ ok: true, deleted: { alerts: 3, alert_media_upload_grants: 2 } });
  });
  it('commits quiesce but performs no native cleanup when an admitted action has not drained', async () => {
    const f = fixture(); f.preparedPolicyOperation.requireDrained.mockRejectedValue(new Error('prepared_policy_operation_drain_required'));
    await expect(f.service.purgeTenant(payload)).rejects.toThrow('drain_required');
    expect(f.workspace.beginPurge).toHaveBeenCalledWith('tenant-a');
    expect(f.mediaOwner.prepareTenantPurge).not.toHaveBeenCalled();
    expect(f.removeAlerts).not.toHaveBeenCalled();
    expect(f.mediaOwner.purgeConfirmedInSession).not.toHaveBeenCalled();
  });
  it('does not quiesce or delete anything when fresh purge authority denies the operation', async () => {
    const f = fixture(); f.mediaOwner.authorizeTenantPurge.mockRejectedValue(new Error('purge authority denied'));
    await expect(f.service.purgeTenant(payload)).rejects.toThrow('authority denied');
    expect(f.workspace.beginPurge).not.toHaveBeenCalled();
    expect(f.mediaOwner.prepareTenantPurge).not.toHaveBeenCalled();
  });
  it('resumes remaining metadata cleanup after a final workspace commit and repeats the atomic safety gate', async () => {
    const f = fixture(); f.workspace.beginPurge.mockResolvedValueOnce({ alreadyPurged: true });
    await expect(f.service.purgeTenant(payload)).resolves.toMatchObject({ ok: true });
    expect(f.mediaOwner.authorizeTenantPurge).toHaveBeenCalledWith('tenant-a', 'purge-1');
    expect(f.workspace.assertPurgeDrained).not.toHaveBeenCalled();
    expect(f.mediaOwner.prepareTenantPurge).not.toHaveBeenCalled();
    expect(f.preparedPolicyOperation.requireDrained).toHaveBeenCalledWith(f.session, 'tenant-a');
    expect(f.mediaOwner.purgeConfirmedInSession).toHaveBeenCalledWith('tenant-a', f.session, 'purge-1');
  });
});
