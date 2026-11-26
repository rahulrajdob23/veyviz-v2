import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import {policyHash} from './response-policy.contract';
import {policyCatalogFenceScope} from './response-policy.store';

it('fails closed before a Ledger opening when the committed generic admission is absent or scope is forged',async()=>{
  const client={},session={client,inTransaction:()=>true},source={readRetainedGenericInSession:jest.fn()},model={findOne:jest.fn(()=>({session:()=>({lean:()=>({exec:async()=>null})})}))};
  const connection={model:jest.fn(()=>model),getClient:()=>client},workspace={sharesConnection:jest.fn(()=>true),transaction:jest.fn(async(_tenant:string,work:(value:unknown)=>Promise<unknown>)=>work(session))};
  Reflect.set(model,'db',connection);
  const owner=new ResponsePolicyV2GenericLedgerOpening(connection as never,workspace as never,source as never,{useCurrentInSession:jest.fn()} as never);
  await expect(owner.resolve({tenantId:'tenant',incidentId:'incident',sourceActionableId:'source',allowedCameraIds:['camera']})).rejects.toThrow('generic_incident_opening_unavailable');
  expect(source.readRetainedGenericInSession).not.toHaveBeenCalled();
  workspace.transaction.mockClear();
  await expect(owner.resolve({tenantId:'tenant',incidentId:'incident',sourceActionableId:'source',allowedCameraIds:[]})).rejects.toThrow();
  expect(workspace.transaction).not.toHaveBeenCalled();
});

it('holds an existing V3 selection before legacy staff authorization even when V3 is disabled', async () => {
  const configuration = jest.replaceProperty(process, 'env', { ...process.env, TICKETING_GROUP_ROUTING_ENABLED: 'false' });
  try {
    const session = {};
    const source = { tenantId: 'tenant', siteId: 'site', registryId: 'camera', alertTypeKey: 'staff_help',
      alertTypeRevision: 'a'.repeat(64), principalId: 'committed-producer' };
    const input = { tenantId: source.tenantId, incidentId: 'incident', sourceActionableId: 'source', allowedCameraIds: ['camera'] };
    const exec = jest.fn().mockResolvedValueOnce({ _id: 'stored-binding' }).mockResolvedValueOnce(null);
    const inSession = jest.fn(() => ({ exec }));
    const model = { exists: jest.fn(() => ({ session: inSession })) };
    const connection = { model: () => model };
    Reflect.set(model, 'db', connection);
    const owner = new ResponsePolicyV2GenericLedgerOpening(connection as never, { sharesConnection: () => true } as never,
      {} as never, {} as never);
    const result = { opening: { incidentId: input.incidentId } };
    jest.spyOn(owner, 'resolveRoutingSourceInSession').mockResolvedValue({ result: result as never, source });

    await expect(owner.resolveLegacyStaffOpeningInSession(session as never, input)).rejects.toThrow('ticketing_v3_opening_required');
    expect(model.exists).toHaveBeenCalledWith({ tenantId: source.tenantId,
      policyId: policyCatalogFenceScope(source.tenantId).policyId, kind: 'ticketing.v3.source-binding',
      key: policyHash([source.siteId, source.registryId, source.alertTypeKey]) });
    expect(inSession).toHaveBeenCalledWith(session);
    await expect(owner.resolveLegacyStaffOpeningInSession(session as never, input)).resolves.toBe(result);
  } finally { configuration.restore(); }
});
