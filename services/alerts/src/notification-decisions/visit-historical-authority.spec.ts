const mockTx:any={session:{inTransaction:()=>true},get:jest.fn()};
jest.mock('../response-policy/response-policy.store',()=>({RESPONSE_POLICY_MODEL:'AlertsResponsePolicyRecord',MongoResponsePolicyStore:jest.fn().mockImplementation(()=>({transaction:async(_tenant:string,_policy:string,work:(tx:unknown)=>Promise<unknown>)=>work(mockTx)}))}));
import {VisitHistoricalAuthority} from './visit-historical-authority';
import {externalFact,policy,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
it('authorizes only the retained real visit cycle and current approved policy',async()=>{
 const old=process.env.I3_VISIT_PATH_QUALIFIED;process.env.I3_VISIT_PATH_QUALIFIED='true';
 try{
  const p=policy();p.location={kind:'camera',id:'camera-b',siteId:'site',revision:'r'};p.selectors=[{id:'visit',kind:'external_alert',sourceId:'source',domainClass:'operational',registryIds:['camera-b']}];p.stages[0].condition={kind:'occurrence',selectorId:'visit'};
  const binding={sourceId:'source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:p.policyId,policyRevision:p.revision,policyHash:policyHash(p),label:'Visitor source',location:p.location,typeKey:'visit-missed',registryId:'camera-b',registryIds:['camera-b'],siteId:'site'};
  const receipt={tenantId:'tenant',factId:'fact',visitId:'visit',areaId:'area',cycleId:'cycle',visitVersion:2,deadlineAt:T0-1000,occurredAt:T0,binding};
  const receiptHash=policyHash(receipt),key='a'.repeat(64),episode=`visit-cycle:${policyHash(['tenant','visit','cycle'])}`;
  const fact={...externalFact(),id:`visit-occurrence:${key}`,kind:'external_alert',sourceId:'source',status:'observed_occurrence',registryId:'camera-b',incidentId:'incident',episodeId:episode,location:p.location,occurredAt:T0,firstSeenAt:T0,openingSourceId:'event',sourceRevision:'1',originalSeverity:'high',clockErrorMs:11,roots:[episode],
   historicalVisitOccurrence:{receiptKey:policyHash('fact'),receiptHash,deadlineAt:T0-1000,visitVersion:2,visitCycleId:'cycle',bindingHash:policyHash(binding)}};
  const reference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:'tenant',registryId:'camera-b',id:'ref',hash:'b'.repeat(64)};
  const record={version:1,reference,receiptFactId:'fact',receiptHash,sourceApprovalHash:binding.sourceApprovalHash,fact};let enabled=true;
  mockTx.get.mockImplementation(async(kind:string)=>kind==='head'?{enabled,publishedRevision:1}:kind==='revision'?p:record);
  const reader={read:jest.fn().mockResolvedValue({receipt,receiptHash,reference,original:{incidentId:'incident',eventId:'event',sourceRevision:1,severity:'high'},bound:{errorMs:11}}),confirmLedger:jest.fn().mockResolvedValue(true)};
  const bindings={currentInSession:jest.fn().mockResolvedValue(binding)};
  const authority=new VisitHistoricalAuthority({} as never,reader as never,bindings as never,()=>T0);
  const input=await authority.prepareKey(p,key);expect(input).not.toBeNull();expect(await authority.assertCurrent(mockTx,input!)).toBe(true);
  reader.confirmLedger.mockResolvedValueOnce(false);expect(await authority.prepareKey(p,key)).toBeNull();
  reader.read.mockResolvedValueOnce({receipt:{...receipt,cycleId:'other'},receiptHash,reference,original:{incidentId:'incident',eventId:'event',sourceRevision:1,severity:'high'},bound:{errorMs:11}});
  expect(await authority.assertCurrent(mockTx,input!)).toBe(false);
  enabled=false;expect(await authority.assertCurrent(mockTx,input!)).toBe(false);
 }finally{if(old===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=old;}
});
