import {PolicyNotificationRoutes,policyRouteRef} from './policy-notification-routes';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {policy} from '../response-policy/response-policy.test-fixtures';
const route=()=>({version:1 as const,tenantId:'tenant',policyId:'east-policy',stageId:'medium',routeRef:policyRouteRef('tenant','east-policy','medium','recipient'),recipientId:'recipient',principalId:'principal',revision:1,
  consent:'opted_in' as const,enabled:true,registryIds:['camera-a'],typeKeys:['person_down'],severities:['medium' as const],purposes:['operational' as const],quietHours:{timezone:'UTC',blocked:[]}});
function setup(){
  const row=route(),book={tenantId:'tenant',routingAuthorityRef:'owner',routingRevision:2,recipients:[{id:'recipient',label:'contact@example.invalid',contact:'contact@example.invalid',channel:'email' as const,i4Binding:{principalId:'principal',consent:'opted_in' as 'opted_in'|'opted_out'}}]};
  const query=(value:unknown)=>({sort(){return this;},limit(){return this;},readConcern(){return this;},session(){return this;},lean(){return this;},exec:async()=>value});
  const model={find:jest.fn(()=>query([{key:row.routeRef,data:row}])),findOne:jest.fn(()=>query({data:row})),updateOne:jest.fn(()=>query({matchedCount:1}))};
  const routing={readVersioned:jest.fn(async()=>book),assertVersionInSession:jest.fn(async()=>true)};
  const owner=new PolicyNotificationRoutes({model:()=>model} as never,routing as never,{} as never,{} as never);
  return {owner,row,book,model,routing};
}
it('provides contact-free configuration choices and preserves read/edit access after consent revocation',async()=>{
  const {owner,row,book}=setup(),result=await owner.configurationChoices('tenant','east-policy','medium',new Set(['camera-a']));
  expect(result.recipients[0].label).toBe('Email recipient 1');expect(JSON.stringify(result)).not.toMatch(/contact@example|https?:/);
  const selected=policy();selected.stages[0].routeRefs=[row.routeRef];book.recipients[0].i4Binding.consent='opted_out';
  expect(await owner.allows(selected,new Set(['camera-a']),false)).toBe(true);
  expect(await owner.allows(selected,new Set(['camera-a']),true)).toBe(false);
  expect((await owner.configurationChoices('tenant','east-policy','medium',new Set(['foreign']))).routes).toEqual([]);
});
it('rejects a stale routing revision and replays only the same actor and immutable configuration',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const {owner,row,model}=setup(),payload={tenantId:'tenant',internalToken:'fixture-token',actorId:'admin',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:['camera-a']};
  Reflect.set(owner,'policies',{transaction:async(_tenant:string,_policy:string,work:(tx:unknown)=>Promise<unknown>)=>work({session:{},get:async()=>({actorId:'admin',routeHash:ruleEpisodeHash(row)}),append:jest.fn()})});
  try{
    await expect(owner.save(payload,row,0,1)).rejects.toThrow('notification_policy_route_conflict');
    await expect(owner.save(payload,row,0,2)).resolves.toEqual({routeRef:row.routeRef,revision:1});expect(model.updateOne).not.toHaveBeenCalled();
    await expect(owner.save({...payload,actorId:'other'},row,0,2)).rejects.toThrow('notification_policy_route_conflict');
  }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
});
