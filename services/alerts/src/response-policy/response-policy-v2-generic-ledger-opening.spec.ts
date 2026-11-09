import {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';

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
