const mockTx: any = { session: { inTransaction: () => true }, get: jest.fn() };
jest.mock('../response-policy/response-policy.store', () => ({ RESPONSE_POLICY_MODEL: 'AlertsResponsePolicyRecord', MongoResponsePolicyStore: jest.fn().mockImplementation(() => ({ transaction: async (_tenant: string, _policy: string, work: (tx: unknown) => Promise<unknown>) => work(mockTx) })) }));
jest.mock('./health-policy-location', () => ({ healthPolicyLocationInSession: jest.fn(async () => true) }));
import { LedgerHistoricalAuthority } from './ledger-historical-authority';
import { externalFact, policy, T0 } from '../response-policy/response-policy.test-fixtures';
import { policyHash } from '../response-policy/response-policy.contract';
const bootId='11111111-2222-4333-8444-555555555555';
const sample=(delta:number)=>({version:1,state:'synchronized',bootId,realtimeNs:String(BigInt(T0+delta)*1000000n),monotonicBeforeNs:String(BigInt(1000+delta)*1000000n),monotonicAfterNs:String(BigInt(1000+delta)*1000000n+1000n),maxErrorUs:500,precisionUs:1,resolutionNs:1000});
describe('Ledger historical local authorization',()=>{
 const old=process.env.I3_LEDGER_PATH_QUALIFIED;
 beforeEach(()=>{process.env.I3_LEDGER_PATH_QUALIFIED='true';});
 afterAll(()=>{if(old===undefined)delete process.env.I3_LEDGER_PATH_QUALIFIED;else process.env.I3_LEDGER_PATH_QUALIFIED=old;});
 it('rechecks immutable receipt, exact parent and withdrawal in the owner transaction',async()=>{
  const p=policy();p.location={kind:'camera',id:'camera-b',siteId:'site',revision:'r1'};p.selectors=[{id:'miss',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:['camera-b']}];p.stages[0].condition={kind:'occurrence',selectorId:'miss'};
  const parent={...externalFact(),id:'native',kind:'rule',sourceId:'rule',episodeId:'episode',incidentId:'incident',openingSourceId:'source',sourceRevision:'1',originalSeverity:'high',roots:['root'],qualifiedAtOpen:true,clockVerified:true,simulation:false};
  const body={tenantId:'tenant',factId:'receipt',incidentId:'incident',cameraId:'camera-b',opening:{ruleId:'rule',episodeId:'episode'},eventId:'task',taskVersion:3,occurredAt:T0,deadline:{kind:'acceptance',taskPolicyRevision:'r1',taskCycleId:'cycle',deadlineAt:T0-1000,clockProof:{before:sample(-10),after:sample(10)}}};
  const receipt={body},receiptHash=policyHash(receipt),key='a'.repeat(64),fact={...externalFact(),id:`ledger-deadline-fact:${key}`,kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',status:'observed_occurrence',incidentId:'incident',openingSourceId:'source',sourceRevision:'1',originalSeverity:'high',location:p.location,occurredAt:T0,firstSeenAt:T0,clockErrorMs:11,clockVerified:true,roots:['source','root'],taskPolicyRevision:'r1',taskCycleId:'cycle',historicalOccurrence:{receiptKey:policyHash('receipt'),receiptHash,deadlineAt:T0-1000,taskVersion:3}};
  const reference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:'tenant',registryId:'camera-b',id:'ref',hash:'b'.repeat(64)};
  const record={version:1,reference,receiptFactId:'receipt',caseId:'case',parentFactId:'native',parentFactHash:policyHash(parent),receiptHash,fact};
  const state={id:'case',tenantId:'tenant',policyId:p.policyId,revision:p.revision,status:'active',facts:[parent]};
  let enabled=true;mockTx.get.mockImplementation(async(kind:string)=>kind==='head'?{enabled,publishedRevision:1}:kind==='revision'?p:kind==='case'?state:record);
  const reader={read:jest.fn(async()=>({receipt,reference,siteId:'site',original:{eventId:'source',sourceRevision:1,severity:'high'}}))};
  const owner=new LedgerHistoricalAuthority({} as never,reader as never,()=>T0);const input=await owner.prepareKey(p,key);expect(input).not.toBeNull();
  expect(await owner.assertCurrent(mockTx,input!)).toBe(true);
  parent.roots=['changed'];expect(await owner.assertCurrent(mockTx,input!)).toBe(false);
  parent.roots=['root'];enabled=false;expect(await owner.assertCurrent(mockTx,input!)).toBe(false);
 });
});
