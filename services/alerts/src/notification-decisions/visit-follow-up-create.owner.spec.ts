import {of} from 'rxjs';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {VisitFollowUpCreateOwner} from './visit-follow-up-create.owner';
jest.mock('../common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn()}));

it('creates only from the authenticated retained visit receipt and its current policy binding',async()=>{
 const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE,oldGate=process.env.I3_VISIT_PATH_QUALIFIED,oldTls=process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED;
 process.env.INTERNAL_SERVICE_TOKEN='token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.I3_VISIT_PATH_QUALIFIED='true';process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED='true';
 try{
  const binding={sourceId:'source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:'policy',policyRevision:1,policyHash:'a'.repeat(64),label:'Visitor response',location:{kind:'camera',id:'camera',siteId:'site',revision:'r'},typeKey:'visit-missed',registryId:'camera',registryIds:['camera'],siteId:'site'};
  const before={version:1,state:'synchronized',bootId:'00000000-0000-4000-8000-000000000000',realtimeNs:'1000000000',monotonicBeforeNs:'1000000000',monotonicAfterNs:'1000000000',maxErrorUs:1000,precisionUs:1,resolutionNs:1};
  const after={...before,realtimeNs:'1001000000',monotonicBeforeNs:'1001000000',monotonicAfterNs:'1001000000'};
  const fact={version:1,tenantId:'tenant',factId:'fact',visitId:'visit',areaId:'area',cycleId:'cycle',visitVersion:2,deadlineAt:900,occurredAt:1000,clockProof:{before,after},binding};
  const send=jest.fn().mockReturnValue(of({data:fact}));jest.mocked(createInternalTcpClient).mockReturnValue({send,close:jest.fn()} as never);
  const client={},session={inTransaction:()=>true,client},outbox={create:jest.fn().mockResolvedValue(undefined)},connection={model:()=>outbox,getClient:()=>client};
  const tx={get:jest.fn().mockResolvedValue(null),append:jest.fn().mockResolvedValue(undefined)},bindings={currentInSession:jest.fn().mockResolvedValue(binding)};
  const app={create:jest.fn().mockImplementation(async(dto,_tenant,_canonical,_source,admit)=>{await admit(session);return {id:dto.id};})};
  const owner=new VisitFollowUpCreateOwner(connection as never,app as never,bindings as never,{} as never);
  Reflect.set(owner,'store',{inSession:async(_tenant:string,_policy:string,_session:unknown,fn:(value:unknown)=>unknown)=>fn(tx)});
  const request={tenantId:'tenant',factId:'fact',internalToken:'token'};
  const result=await owner.create(request);expect(result).toMatchObject({accepted:true,tenantId:'tenant',factId:'fact'});
  expect(app.create).toHaveBeenCalledWith(expect.objectContaining({cameraId:'camera',type:'visit-missed',ts:1000,payload:{visitFollowUp:expect.objectContaining({visitId:'visit',cycleId:'cycle',visitVersion:2})}}),'tenant',undefined,undefined,expect.any(Function));
  send.mockReturnValueOnce(of({data:{...fact,tenantId:'foreign'}}));await expect(owner.create(request)).rejects.toThrow('visit_follow_up_source_unavailable');
  expect(app.create).toHaveBeenCalledTimes(1);
  bindings.currentInSession.mockResolvedValueOnce(null);await expect(owner.create(request)).rejects.toThrow('visit_follow_up_source_unavailable');
  expect(tx.append).toHaveBeenCalledTimes(2);expect(outbox.create).toHaveBeenCalledTimes(1);
 }finally{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;if(oldGate===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=oldGate;if(oldTls===undefined)delete process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED;else process.env.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED=oldTls;}
});
