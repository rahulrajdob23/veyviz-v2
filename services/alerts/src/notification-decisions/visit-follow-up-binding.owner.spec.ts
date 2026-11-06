import {bindVisitRuntime} from './visit-runtime-capability';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';
import {policy as fixture} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
jest.mock('./alerts-tenant-fence',()=>({touchActiveAlertsTenant:jest.fn().mockResolvedValue(undefined)}));

it('returns only the current explicit published visit binding, and denies foreign, stale or disabled scopes',async()=>{
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE,oldGate=process.env.I3_VISIT_PATH_QUALIFIED;
  process.env.INTERNAL_SERVICE_TOKEN='token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.I3_VISIT_PATH_QUALIFIED='true';
  try{
    const policy=fixture();policy.location={kind:'camera',id:'camera-a',siteId:'site',revision:'r'};
    policy.selectors.push({id:'visit',kind:'external_alert',sourceId:'approved-source',domainClass:'operational',registryIds:['camera-a']});
    const approval={sourceId:'approved-source',revision:1,definition:{name:'Visitor source',kind:'visit_state',domainClass:'operational',typeKey:'visit-missed',siteId:'site',registryIds:['camera-a'],location:policy.location}};
    const binding={sourceId:'approved-source',sourceRevision:1,sourceApprovalHash:policyHash(approval),policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),label:'Visitor source · Response policy',location:policy.location,typeKey:'visit-missed',registryId:'camera-a',registryIds:['camera-a'],siteId:'site'};
    const approvals={current:jest.fn().mockResolvedValue(approval)};
    const rows={find:()=>({limit:()=>({readConcern:()=>({lean:()=>({exec:async()=>[{policyId:policy.policyId}]})})})})};
    const native={visitAuthorityInstalled:()=>true,bindVisitOperation:()=>{},visitInputsFor:()=>{},refreshForVisitInSession:()=>{},assertVisitInSession:()=>{},predicateInputsFor:()=>{},predicateProofHashFor:()=>{},predicateProofsInSession:()=>{}};const operations={nativeVisitOwner:native,nativeVisitOwnerIs(value:unknown){return this.nativeVisitOwner===value;},enrollVisit:()=>{},acquire:()=>{},consumeVisitInSession:()=>{},advanceVisitSlot:()=>{},clearUnenrolledVisitSlot:()=>{}};
    const capability=bindVisitRuntime(native as never,operations as never,{} as never);
    const owner=new VisitFollowUpBindingOwner({model:()=>rows} as never,approvals as never,()=>capability);
    let enabled=true;const tx={session:{inTransaction:()=>true},get:async(kind:string)=>kind==='head'?{enabled,publishedRevision:policy.revision}:policy};
    Reflect.set(owner,'store',{transaction:async(_tenant:string,_id:string,fn:(value:unknown)=>unknown)=>fn(tx)});
    const request={tenantId:'tenant',internalToken:'token',binding};
    const unmounted=new VisitFollowUpBindingOwner({model:()=>({})} as never,approvals as never);
    expect(await unmounted.read(request)).toEqual({data:null});
    expect(await owner.read(request)).toEqual({data:binding});expect(await owner.read(request)).toEqual({data:binding});
    const choices={tenantId:'tenant',internalToken:'token',actorId:'staff',actorType:'user',permissionId:'alerts.response_policies.read',allowedCameraIds:['camera-a'],siteId:'site',registryId:'camera-a'};
    expect(await owner.choices(choices)).toMatchObject({available:true,items:[{binding,label:'Visitor source · Response policy'}],limited:false});
    await expect(owner.choices({...choices,allowedCameraIds:['other']})).rejects.toThrow();
    expect(await owner.read({...request,tenantId:'foreign'})).toEqual({data:null});
    expect(await owner.read({...request,binding:{...binding,sourceRevision:2}})).toEqual({data:null});
    enabled=false;expect(await owner.read(request)).toEqual({data:null});enabled=true;
    approvals.current.mockResolvedValueOnce({...approval,definition:{...approval.definition,kind:'coverage_observation'}});
    expect(await owner.read(request)).toEqual({data:null});
    await expect(owner.read({...request,internalToken:'wrong'})).rejects.toThrow();
  }finally{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;if(oldGate===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=oldGate;}
});
