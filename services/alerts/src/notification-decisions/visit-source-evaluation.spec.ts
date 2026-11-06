const mockTx:any={get:jest.fn(),latestCase:jest.fn()};
jest.mock('../response-policy/response-policy.store',()=>({RESPONSE_POLICY_MODEL:'AlertsResponsePolicyRecord',MongoResponsePolicyStore:jest.fn().mockImplementation(()=>({transaction:async(_tenant:string,_policy:string,work:(tx:unknown)=>Promise<unknown>)=>work(mockTx)}))}));
import {VisitSourceEvaluation} from './visit-source-evaluation';
import {policy} from '../response-policy/response-policy.test-fixtures';
it('holds a pure visit without inventing a native case or pin',async()=>{
 const old=process.env.I3_VISIT_PATH_QUALIFIED;process.env.I3_VISIT_PATH_QUALIFIED='true';
 try{
  const p=policy();mockTx.get.mockImplementation(async(kind:string)=>kind==='head'?{enabled:true,publishedRevision:p.revision}:p);mockTx.latestCase.mockResolvedValue(null);
  const native={prepare:jest.fn(),bindVisitOperation:jest.fn(),visitInputsFor:jest.fn(),refreshForVisitInSession:jest.fn(),predicateInputsFor:jest.fn(),predicateProofHashFor:jest.fn(),predicateProofsInSession:jest.fn()},operations={enrollVisit:jest.fn(),consumeVisitInSession:jest.fn(),advanceVisitSlot:jest.fn(),clearUnenrolledVisitSlot:jest.fn()},owner=new VisitSourceEvaluation({} as never,native as never,operations as never,{} as never);
  expect(await owner.execute(p.tenantId,p.policyId,'a'.repeat(64))).toEqual({status:'held'});expect(native.prepare).not.toHaveBeenCalled();expect(operations.enrollVisit).not.toHaveBeenCalled();
 }finally{if(old===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=old;}
});
