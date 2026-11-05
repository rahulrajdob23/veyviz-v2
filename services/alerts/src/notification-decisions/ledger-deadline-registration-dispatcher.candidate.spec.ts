const mockTransactions = jest.fn();
jest.mock('../response-policy/response-policy.store',()=>({RESPONSE_POLICY_MODEL:'AlertsResponsePolicyRecord',MongoResponsePolicyStore:jest.fn().mockImplementation(()=>({transaction:mockTransactions}))}));
import { LedgerDeadlineRegistrationDispatcher } from './ledger-deadline-registration-dispatcher';
import { I4_PENDING_INDEX, I4_PENDING_INDEX_KEYS, I4_PENDING_INDEX_PARTIAL } from './notification-pending-owner';
import { policy, T0 } from '../response-policy/response-policy.test-fixtures';
import { policyHash } from '../response-policy/response-policy.contract';

describe('Ledger registration from the original SOURCE candidate snapshot',()=>{
 const old=process.env.I3_LEDGER_PATH_QUALIFIED;
 afterAll(()=>{if(old===undefined)delete process.env.I3_LEDGER_PATH_QUALIFIED;else process.env.I3_LEDGER_PATH_QUALIFIED=old;});
 it('keeps a matching held candidate pending and completes only after the owner registers it',async()=>{
  process.env.I3_LEDGER_PATH_QUALIFIED='true';const p=policy();p.selectors=[{id:'miss',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:['camera-b']}];p.stages[0].condition={kind:'occurrence',selectorId:'miss'};
  const body={tenantId:p.tenantId,factId:'fact',cameraId:'camera-b',deadline:{kind:'acceptance'}};
  const snapshot={version:1,tenantId:p.tenantId,registryId:'camera-b',causalActionId:'action',candidates:[{policyId:p.policyId,revision:p.revision,policyHash:policyHash(p),ruleIds:[]}],pinnedCases:[],catalogHash:'a'.repeat(64),caseHash:'b'.repeat(64),evaluatorEnrollment:'pending'};
  const receipt={receipt:{body},original:{registryId:'camera-b',causalActionId:'action'}},pending:any={version:1,tenantId:p.tenantId,factId:'fact',bodyHash:policyHash(body),status:'pending',nextAttemptAt:T0};
  const row:any={_id:'123456789012345678901234',tenantId:p.tenantId,policyId:`i3-ledger-deadline:${policyHash(p.tenantId)}`,kind:'i3.ledger-registration',key:policyHash('fact'),data:pending};
  const query=(value:unknown)=>({session(){return this;},lean(){return this;},sort(){return this;},hint(){return this;},limit(){return this;},exec:async()=>value});
  const rows={collection:{indexes:async()=>[{name:I4_PENDING_INDEX,key:I4_PENDING_INDEX_KEYS,partialFilterExpression:I4_PENDING_INDEX_PARTIAL}]},findOne:()=>query({data:snapshot}),find:()=>query([row])};
  const tx:any={session:{},get:async(kind:string)=>kind==='head'?{enabled:true,publishedRevision:p.revision}:kind==='revision'?p:pending,
    latestCase:async()=>({id:'case',status:'active',revision:p.revision}),put:jest.fn(async(_kind:string,_key:string,value:any)=>{Object.assign(pending,value);})};
  mockTransactions.mockImplementation(async(_tenant:string,_scope:string,work:(value:unknown)=>Promise<unknown>)=>work(tx));
  const reader={read:jest.fn(async()=>receipt)},owner={register:jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({status:'registered',key:'k'})};
  const worker=new LedgerDeadlineRegistrationDispatcher({model:()=>rows} as never,reader as never,owner as never);
  expect(await worker.tick(new Date(T0))).toBe(true);expect(pending.status).toBe('pending');expect(pending.nextAttemptAt).toBe(T0+30000);
  expect(await worker.tick(new Date(T0+30000))).toBe(true);expect(pending.status).toBe('complete');
  expect(owner.register).toHaveBeenCalledWith({tenantId:p.tenantId,policyId:p.policyId,selectorId:'miss',factId:'fact',caseId:'case'});
 });
});
