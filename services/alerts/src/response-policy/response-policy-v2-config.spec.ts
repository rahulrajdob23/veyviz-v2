import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyService} from './response-policy.service';
import {policy as legacy} from './response-policy.test-fixtures';

describe('V2 policy configuration seam (model doubles only)',()=>{
  const v2=():ResponsePolicyV2=>{const {windowMs:unused,...base}=legacy();void unused;return {...base,schemaVersion:'responsePolicyV2',state:'draft',
    selectors:[{id:'a',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
    stages:[{id:'medium',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'a'}},routeRefs:[]}],clear:'manual'};};
  const memory=()=>{
    let rows=new Map<string,unknown>();return {read:(kind:string,key:string)=>structuredClone(rows.get(`${kind}:${key}`)),seed:(kind:string,key:string,value:unknown)=>rows.set(`${kind}:${key}`,structuredClone(value)),
      store:{transaction:async(_t:string,_p:string,work:(tx:any)=>Promise<unknown>)=>{const copy=structuredClone(rows),tx={get:async(kind:string,key:string)=>structuredClone(copy.get(`${kind}:${key}`)??null),put:async(kind:string,key:string,value:unknown)=>{copy.set(`${kind}:${key}`,structuredClone(value));},append:async(kind:string,key:string,value:unknown)=>{const k=`${kind}:${key}`;if(copy.has(k))throw Error('immutable conflict');copy.set(k,structuredClone(value));}};const result=await work(tx);rows=copy;return result;}}};
  };
  const authority=()=>({authorizePolicy:jest.fn(async()=>true),authorizePolicyV2:jest.fn(async()=>true),validatePublication:jest.fn(async()=>true),validatePublicationV2:jest.fn(async()=>true),
    validateFollowUpChange:jest.fn(async()=>true),validateFollowUpPublication:jest.fn(async()=>true),validateFollowUpChangeV2:jest.fn(async()=>true),validateFollowUpPublicationV2:jest.fn(async()=>true)});
  it('saves and idempotently replays a new V2 draft without a second store',async()=>{
    const db=memory(),auth=authority(),service=new ResponsePolicyService(db.store as never,auth as never),p=v2();
    const first=await service.savePolicy(p,0,'human','command');expect(await service.savePolicy(p,0,'human','command')).toEqual(first);
    expect(db.read('revision','1')).toEqual(p);expect(db.read('head','head')).toMatchObject({revision:1,enabled:false});
  });
  it('denies an existing-ID schema migration after authorizing both versions',async()=>{
    const db=memory(),auth=authority(),service=new ResponsePolicyService(db.store as never,auth as never),old={...legacy(),state:'draft' as const};
    db.seed('head','head',{revision:1,enabled:false});db.seed('revision','1',old);
    await expect(service.savePolicy({...v2(),revision:2},1,'human','command')).rejects.toThrow('response_policy_version_migration_required');
    expect(auth.authorizePolicy).toHaveBeenCalled();expect(auth.authorizePolicyV2).toHaveBeenCalled();
    db.seed('revision','1',v2());await expect(service.savePolicy({...old,revision:2},1,'human','other-command')).rejects.toThrow('response_policy_version_migration_required');
  });
  it('authorizes a historical V1 revision and its current V2 revision separately',async()=>{
    const db=memory(),auth=authority(),service=new ResponsePolicyService(db.store as never,auth as never),old={...legacy(),state:'draft' as const},current={...v2(),revision:2};
    db.seed('head','head',{revision:2,enabled:false});db.seed('revision','1',old);db.seed('revision','2',current);
    expect(await service.readPolicy(current.tenantId,current.policyId,'human',1)).toEqual(old);expect(auth.authorizePolicy).toHaveBeenCalled();expect(auth.authorizePolicyV2).toHaveBeenCalled();
    auth.authorizePolicyV2.mockResolvedValueOnce(false);await expect(service.readPolicy(current.tenantId,current.policyId,'human',1)).rejects.toThrow('response_policy_denied');
  });
  it('denies V2 publish without its authority port and previews only empty hypothetical evidence',async()=>{
    const db=memory(),auth=authority(),service=new ResponsePolicyService(db.store as never,{...auth,validatePublicationV2:undefined} as never),p=v2();
    await expect(service.savePolicy({...p,state:'published'},0,'human','command')).rejects.toThrow('response_policy_unavailable');
    await expect(service.previewForActor('human',p,[{forged:true}],p.effectiveFrom)).rejects.toThrow('response_policy_v2_preview_facts_unavailable');
    const preview=await service.previewForActor('human',p,[],p.effectiveFrom);expect(preview.externalEffects).toBe(0);expect(preview.decisions).toEqual([]);expect(preview.reasons[0].state).toBe('unknown');
  });
  it('keeps existing V1 draft save and replay on the V1 authority',async()=>{
    const db=memory(),auth=authority(),service=new ResponsePolicyService(db.store as never,auth as never),p={...legacy(),state:'draft' as const};
    const first=await service.savePolicy(p,0,'human','command');expect(await service.savePolicy(p,0,'human','command')).toEqual(first);expect(auth.authorizePolicy).toHaveBeenCalled();expect(auth.authorizePolicyV2).not.toHaveBeenCalled();
  });
  it('withdraws an authorized published V2 revision and denies missing V2 authority',async()=>{
    const db=memory(),auth=authority(),p={...v2(),state:'published' as const};db.seed('head','head',{revision:1,publishedRevision:1,enabled:true});db.seed('revision','1',p);
    await expect(new ResponsePolicyService(db.store as never,{...auth,authorizePolicyV2:undefined} as never).withdraw(p.tenantId,p.policyId,'human',1)).rejects.toThrow('response_policy_denied');
    expect(await new ResponsePolicyService(db.store as never,auth as never).withdraw(p.tenantId,p.policyId,'human',1)).toMatchObject({revision:1,enabled:false});
  });
});
