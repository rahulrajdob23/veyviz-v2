const mockTx:any={session:{inTransaction:()=>true},get:jest.fn(),append:jest.fn()};
jest.mock('../response-policy/response-policy.store',()=>({RESPONSE_POLICY_MODEL:'AlertsResponsePolicyRecord',MongoResponsePolicyStore:jest.fn().mockImplementation(()=>({transaction:async(_tenant:string,_policy:string,work:(tx:unknown)=>Promise<unknown>)=>work(mockTx)}))}));
import {VisitHistoricalOwner} from './visit-historical.owner';
import {policy,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
it('registers one actual visit point receipt and rejects a changed owner receipt',async()=>{
 const old=process.env.I3_VISIT_PATH_QUALIFIED;process.env.I3_VISIT_PATH_QUALIFIED='true';
 try{
  const p=policy();p.location={kind:'camera',id:'camera-b',siteId:'site',revision:'r'};p.selectors=[{id:'visit',kind:'external_alert',sourceId:'source',domainClass:'operational',registryIds:['camera-b']}];p.stages[0].condition={kind:'occurrence',selectorId:'visit'};
  const binding={sourceId:'source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:p.policyId,policyRevision:p.revision,policyHash:policyHash(p),label:'Visitor source',location:p.location,typeKey:'visit-missed',registryId:'camera-b',registryIds:['camera-b'],siteId:'site'};
  const receipt={tenantId:'tenant',factId:'fact',visitId:'visit',areaId:'area',cycleId:'cycle',visitVersion:2,deadlineAt:T0-1000,occurredAt:T0,binding};
  const reference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:'tenant',registryId:'camera-b',id:'ref',hash:'c'.repeat(64)};
  const read={receipt,receiptHash:policyHash(receipt),reference,original:{incidentId:'incident',eventId:'event',sourceRevision:1,severity:'high'},bound:{errorMs:11}};
  let saved:unknown;mockTx.get.mockImplementation(async(kind:string)=>kind==='head'?{enabled:true,publishedRevision:1}:kind==='revision'?p:kind==='visit-historical-evidence'?saved:null);
  mockTx.append.mockImplementation(async(_kind:string,_key:string,value:unknown)=>{saved=value;});
  const outbox={create:jest.fn().mockResolvedValue(undefined)},reader={read:jest.fn().mockResolvedValue(read),confirmLedger:jest.fn().mockResolvedValue(true)},bindings={currentInSession:jest.fn().mockResolvedValue(binding)};
  const owner=new VisitHistoricalOwner({model:()=>outbox} as never,reader as never,bindings as never),input={tenantId:'tenant',policyId:p.policyId,factId:'fact'};
  expect(await owner.register(input)).toMatchObject({status:'registered'});expect(await owner.register(input)).toMatchObject({status:'duplicate'});
  expect(outbox.create).toHaveBeenCalledTimes(1);expect(saved).toMatchObject({receiptFactId:'fact',fact:{kind:'external_alert',status:'observed_occurrence',episodeId:expect.stringContaining('visit-cycle:')}});
  reader.confirmLedger.mockResolvedValueOnce(false);expect(await owner.register(input)).toBeNull();expect(outbox.create).toHaveBeenCalledTimes(1);
 }finally{if(old===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=old;}
});
