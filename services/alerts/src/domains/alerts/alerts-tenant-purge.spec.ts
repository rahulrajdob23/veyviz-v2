import { ForbiddenException } from '@nestjs/common';
import { TENANT_PURGE_OWNED_COLLECTIONS } from '@veyviz/contracts';
import { AlertsDomainService } from './alerts.service';
import { AlertsOutboxStore } from '../../workflow/alerts-outbox.store';
import { RESPONSE_POLICY_MODEL } from '../../response-policy/response-policy.store';

const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token'; });
afterAll(() => {
  if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
  else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
});

function fakeModel(initial: Array<{ tenantId?: string; id: string }> = []) {
  let rows = [...initial];
  return {
    rows: () => rows,
    deleteMany: jest.fn((filter: { tenantId?: string }) => {
      const matching = rows.filter(row => filter.tenantId === undefined || row.tenantId === filter.tenantId);
      rows = rows.filter(row => !matching.includes(row));
      return { exec: jest.fn().mockResolvedValue({ deletedCount: matching.length }) };
    }),
  };
}

function buildService(initial: Array<{ tenantId?: string; id: string }> = []) {
  const models = {
    alerts: fakeModel(initial), alertTypes: fakeModel([...initial, { id: 'global-taxonomy' }]),
    taxonomyOperations: fakeModel(initial), alertTriageReceipts: fakeModel(initial),
    alertPreferences: fakeModel(initial), alertPreferenceReceipts: fakeModel(initial), alertsWorkflowOutbox: fakeModel(initial),
    alertsResponsePolicyRecords: fakeModel(initial),
  };
  Object.assign(models.alerts,{db:{models:{[RESPONSE_POLICY_MODEL]:models.alertsResponsePolicyRecords}}});
  const outbox = new AlertsOutboxStore(models.alertsWorkflowOutbox as never);
  const workspace = { purgeTenant: jest.fn(async (tenantId: string, beforePurge?: (session: never)=>Promise<void>) => {
    if(beforePurge)await beforePurge({} as never);
    const receipts = await models.alertTriageReceipts.deleteMany({ tenantId }).exec();
    const preferences = await models.alertPreferences.deleteMany({ tenantId }).exec();
    const preferenceReceipts = await models.alertPreferenceReceipts.deleteMany({ tenantId }).exec();
    const workflow = await models.alertsWorkflowOutbox.deleteMany({ tenantId }).exec();
    return { alertTriageReceipts: receipts.deletedCount, alertPreferences: preferences.deletedCount,
      alertPreferenceReceipts: preferenceReceipts.deletedCount, triageWorkflowOutboxDeleted: workflow.deletedCount,
      alertIncidentTriageCleared: 0 };
  }) };
  const incidentChanges = { purgeTenant: jest.fn().mockResolvedValue({ events: 0, cursors: 0 }) };
  const service = new AlertsDomainService({} as never, {
    purgeTaxonomyOperations: (tenantId: string) => models.taxonomyOperations.deleteMany({ tenantId }).exec(),
  } as never, {} as never, {} as never, {} as never, undefined, outbox,
  models.alerts as never, models.alertTypes as never, incidentChanges as never, {} as never, {} as never, workspace as never);
  Object.assign(service,{preparedPolicyOperation:{requireDrained:jest.fn().mockResolvedValue(undefined)}});
  return { service, models, incidentChanges, workspace };
}

const request = { internalToken: 'internal-test-token', tenantId: 'tenant-a', purgeId: 'purge-1' };

describe('alerts.tenant.purge', () => {
  it('refuses purge before deletions when the operation owner is unavailable',async()=>{
    const {service,models}=buildService();Object.assign(service,{preparedPolicyOperation:undefined});
    await expect(service.purgeTenant(request)).resolves.toEqual({ok:false,reason:'alerts_purge_actionable_operation_owner_not_wired'});
    for(const model of Object.values(models))expect(model.deleteMany).not.toHaveBeenCalled();
  });
  it('does not delete tenant data when the operation drain is pending',async()=>{
    const {service,models}=buildService();Object.assign(service,{preparedPolicyOperation:{requireDrained:jest.fn().mockRejectedValue(new Error('prepared_policy_operation_drain_required'))}});
    await expect(service.purgeTenant(request)).rejects.toThrow('prepared_policy_operation_drain_required');
    for(const model of Object.values(models))expect(model.deleteMany).not.toHaveBeenCalled();
  });
  it('refuses a call without internal authorization before deleting anything', async () => {
    const { service, models } = buildService();
    await expect(service.purgeTenant({ tenantId: 'tenant-a', purgeId: 'purge-1' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    for (const model of Object.values(models)) expect(model.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a missing tenant before deleting anything', async () => {
    const { service, models } = buildService();
    await expect(service.purgeTenant({ internalToken: 'internal-test-token', purgeId: 'purge-1' } as never)).rejects.toThrow('tenantId is required');
    for (const model of Object.values(models)) expect(model.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes each tenant collection through its owner, retaining foreign tenant and global taxonomy rows', async () => {
    const { service, models, incidentChanges } = buildService([
      { tenantId: 'tenant-a', id: 'a-1' }, { tenantId: 'tenant-a', id: 'a-2' }, { tenantId: 'tenant-b', id: 'b-1' },
    ]);
    const result = await service.purgeTenant(request);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Purge failed');
    expect(Object.keys(result.deleted).sort()).toEqual([...TENANT_PURGE_OWNED_COLLECTIONS['alerts.tenant.purge']].sort());
    expect(result.deleted).toEqual(Object.fromEntries(Object.keys(models).map(key => [key, 2])));
    for (const model of Object.values(models)) {
      expect(model.deleteMany).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
      expect(model.rows()).toContainEqual({ tenantId: 'tenant-b', id: 'b-1' });
      expect(model.rows().some(row => row.tenantId === 'tenant-a')).toBe(false);
    }
    expect(models.alertTypes.rows()).toContainEqual({ id: 'global-taxonomy' });
    expect(incidentChanges.purgeTenant).toHaveBeenCalledWith('tenant-a');
  });

  it('reports zero actual deletion counts when retried after the tenant rows are gone', async () => {
    const { service, models } = buildService([{ tenantId: 'tenant-a', id: 'a-1' }]);
    await service.purgeTenant(request);
    expect(await service.purgeTenant(request)).toEqual({ ok: true,
      deleted: Object.fromEntries(Object.keys(models).map(key => [key, 0])),
    });
    expect(models.alertTypes.rows()).toEqual([{ id: 'global-taxonomy' }]);
  });

  it.each(['triage', 'preferences', 'alertsOutbox', 'workspace'] as const)('requires %s before starting any tenant delete', async (provider) => {
    const { service, models, incidentChanges } = buildService();
    Object.assign(service, { [provider]: undefined });
    expect(await service.purgeTenant(request)).toEqual({ ok: false, reason: 'alerts_purge_workspace_owners_not_wired' });
    for (const model of Object.values(models)) expect(model.deleteMany).not.toHaveBeenCalled();
    expect(incidentChanges.purgeTenant).not.toHaveBeenCalled();
  });

  it('requires the change journal before starting any tenant delete', async () => {
    const { service, models } = buildService();
    Object.assign(service, { incidentChanges: undefined });
    expect(await service.purgeTenant(request)).toEqual({ ok: false, reason: 'alerts_purge_change_journal_not_wired' });
    for (const model of Object.values(models)) expect(model.deleteMany).not.toHaveBeenCalled();
  });

  it('does not begin legacy cleanup when the fenced workspace purge fails', async () => {
    const { service, models, incidentChanges, workspace } = buildService();
    workspace.purgeTenant.mockRejectedValueOnce(new Error('workspace transaction failed'));
    await expect(service.purgeTenant(request)).rejects.toThrow('workspace transaction failed');
    for (const model of Object.values(models)) expect(model.deleteMany).not.toHaveBeenCalled();
    expect(incidentChanges.purgeTenant).not.toHaveBeenCalled();
  });

  it('refuses rather than claims success when base models are not wired', async () => {
    const service = new AlertsDomainService({} as never, {} as never, {} as never, {} as never, {} as never);
    expect(await service.purgeTenant(request)).toEqual({ ok: false, reason: 'alerts_purge_service_not_wired' });
  });
});
