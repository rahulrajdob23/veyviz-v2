jest.mock('../notification-decisions/alerts-tenant-fence',()=>({touchActiveAlertsTenant:jest.fn(async()=>undefined)}));
import {MeasurementRuleCountsPolicyChild} from './measurement-rule-counts-policy-child';
import {MeasurementRuleCountsService} from './measurement-rule-counts.service';
import {countScope,scopeKey,ownerHash,type CountAuthority,type CountStore,type CountTransaction} from './measurement-rule-counts.contract';
import {decision,fixtureScope,milestone,page} from './measurement-rule-counts.test-fixtures';

// Store emulates atomic ownership only; source/camera authorization remains in the real recovery owner.
class Store implements CountStore{
  rows=new Map<string,unknown>();loseReply=false;
  async transaction<T>(tenant:string,policy:string,work:(tx:CountTransaction)=>Promise<T>){
    const rows=new Map(structuredClone([...this.rows]));const key=(kind:string,id:string)=>JSON.stringify([tenant,policy,kind,id]);
    const tx:CountTransaction={session:{} as never,get:async<T>(kind:string,id:string)=>(rows.get(key(kind,id))??null) as T|null,
      put:async(kind,id,data)=>{rows.set(key(kind,id),structuredClone(data));},append:async(kind,id,data)=>{
        const old=rows.get(key(kind,id));if(old&&ownerHash(old)!==ownerHash(data))throw new Error('immutable_conflict');rows.set(key(kind,id),structuredClone(data));}};
    const value=await work(tx);this.rows=rows;if(this.loseReply){this.loseReply=false;throw new Error('lost_reply');}return value;
  }
  read<T>(kind:string,id:string){return this.transaction(fixtureScope.tenantId,scopeKey(fixtureScope),tx=>tx.get<T>(kind,id));}
}
const authority:CountAuthority={verify:async leaf=>({version:1,...countScope(leaf),milestoneId:leaf.milestoneId,payloadHash:leaf.payloadHash,
  authorityRef:'test-only',validUntil:Date.now()+60000}),assertInSession:async()=>true};
function setup(){
  const store=new Store(),query={limit(){return this;},readConcern(){return this;},maxTimeMS(){return this;},lean(){return this;},exec:jest.fn(async():Promise<Array<{policyId:string;key:string;data:{candidate:{sourceEventId:string}}}>>=>[])};
  const connection={model:()=>({find:()=>query})},recovery={reconcile:jest.fn(async()=> 'held' as const)};
  const child=new MeasurementRuleCountsPolicyChild(connection as never,store,recovery as never);
  return {store,query,recovery,child,counts:new MeasurementRuleCountsService(store,authority,undefined,undefined,child)};
}
it('owns opening and later intake without waiting for SOURCE and leaves evaluation held until a real join exists',async()=>{
  const {store,child,counts,recovery}=setup();
  const first=milestone(decision(1,'open','false',1),1,'opened'),second=milestone(decision(2,'observe','true',2),2);
  await counts.accept(first,{});await counts.accept(second,{});await counts.reconcile(fixtureScope);await counts.reconcile(fixtureScope);
  expect(await store.read('policy_child','head')).toMatchObject({through:2,lastHash:second.payloadHash});
  expect(await store.read('policy_dispatch',first.milestoneId)).toMatchObject({status:'owned'});
  expect(await store.read('policy_dispatch',second.milestoneId)).toMatchObject({status:'owned'});
  expect(await child.reconcileOpening(fixtureScope)).toEqual({status:'held',reason:'original_source_join_unavailable'});
  expect(recovery.reconcile).not.toHaveBeenCalled();
});
it('requires the original committed scope and contiguous intake, and resolves a lost ownership reply by exact replay',async()=>{
  const {store,child,counts}=setup(),first=milestone(decision(1,'open','false',1),1,'opened'),third=milestone(decision(3,'observe','true',3),3);
  await counts.accept(first,{});await counts.accept(third,{});
  await expect(child.acceptCommitted({scope:fixtureScope,intakeId:third.milestoneId,intakeHash:third.payloadHash,milestone:third})).rejects.toThrow();
  await expect(child.acceptCommitted({scope:{...fixtureScope,registryId:'other'},intakeId:first.milestoneId,intakeHash:first.payloadHash,milestone:first})).rejects.toThrow();
  store.loseReply=true;
  await expect(child.acceptCommitted({scope:fixtureScope,intakeId:first.milestoneId,intakeHash:first.payloadHash,milestone:first})).rejects.toThrow('lost_reply');
  const reply=await child.acceptCommitted({scope:fixtureScope,intakeId:first.milestoneId,intakeHash:first.payloadHash,milestone:first});
  expect(reply).toMatchObject({owned:true,intakeHash:first.payloadHash});
  await expect(child.acceptCommitted({scope:fixtureScope,intakeId:first.milestoneId,intakeHash:'a'.repeat(64),milestone:first})).rejects.toThrow();
});

it('dispatches the retained opening only to the joined configured recovery owner',async()=>{
  const {child,counts,query,recovery}=setup(),first=milestone(decision(1,'open','false',1),1,'opened');
  await counts.accept(first,{});await counts.reconcile(fixtureScope);
  query.exec.mockResolvedValue([{policyId:'source-owner',key:'joined-key',data:{candidate:{sourceEventId:'source-1'}}}]);
  recovery.reconcile.mockResolvedValue('held');
  expect(await child.reconcileOpening(fixtureScope)).toEqual({status:'held'});
  expect(recovery.reconcile).toHaveBeenCalledWith({tenantId:fixtureScope.tenantId,policyId:'source-owner',key:'joined-key'});
  query.exec.mockResolvedValue([{policyId:'source-owner',key:'joined-key',data:{candidate:{sourceEventId:'different-frame'}}}]);
  recovery.reconcile.mockClear();expect(await child.reconcileOpening(fixtureScope)).toMatchObject({status:'held'});
  expect(recovery.reconcile).not.toHaveBeenCalled();
});

it('keeps the existing recovery head pending after count and child ownership complete',async()=>{
  const {store,child}=setup(),items=[decision(1,'open','false',1),decision(2,'observe','true',2)];
  const leaves=[milestone(items[0],1,'opened'),milestone(items[1],2)];
  const effects={page:async(request:{throughDecision:number;afterDecision:number})=>page(leaves[request.throughDecision-1],
    items.filter(item=>item.decisionSequence>request.afterDecision&&item.decisionSequence<=request.throughDecision),request.afterDecision)};
  const materializer={applyInSession:async(input:import('./measurement-rule-counts.contract').VerifiedCountEffect)=>
    ({created:true,detectionId:input.effect.detectionId,effectHash:input.effect.effectHash})};
  const counts=new MeasurementRuleCountsService(store,authority,effects,materializer,child);
  for(const leaf of leaves)await counts.accept(leaf,{});
  for(let index=0;index<3;index++)await counts.reconcile(fixtureScope);
  const head=await store.read<{appliedThrough:number;status:string;dueAt:number}>('count_progress','head');
  expect(head).toMatchObject({appliedThrough:2,status:'pending'});
  expect(head!.dueAt).toBeGreaterThan(Date.now());
});

it('keeps one private authority lease across a driver retry and rechecks each transaction callback',async()=>{
  const store=new Store(),retryStore:CountStore={transaction:(tenant,scope,work)=>store.transaction(tenant,scope,async tx=>{await work(tx);return work(tx);})};
  let active=false,checks=0,wraps=0;
  const retryAuthority:CountAuthority={...authority,withCurrent:async(_proof,work)=>{wraps++;active=true;try{return await work();}finally{active=false;}},
    assertInSession:async()=>{checks++;return active;}};
  const leaf=milestone(decision(1,'open','false',1),1,'opened');
  await new MeasurementRuleCountsService(retryStore,retryAuthority).accept(leaf,{});
  expect(wraps).toBe(1);expect(checks).toBe(2);
});
