import {MeasurementRuleCountsService} from './measurement-rule-counts.service';
import {decision,milestone,page,fixtureScope,effectOf} from './measurement-rule-counts.test-fixtures';
import {countScope,scopeKey,verifyDecision,ownerHash,type CountStore,type CountTransaction,type CountAuthority,type CountHead,type VerifiedCountEffect} from './measurement-rule-counts.contract';

// Atomic in-memory fixture for protocol assertions only; real Mongo assertions live separately.
class Store implements CountStore{
  rows=new Map<string,unknown>();failBeforePolicy=false;loseReply=false;
  async transaction<T>(tenant:string,policy:string,work:(tx:CountTransaction)=>Promise<T>):Promise<T>{
    const snapshot=new Map(structuredClone([...this.rows])),key=(kind:string,id:string)=>JSON.stringify([tenant,policy,kind,id]);
    const tx:CountTransaction={session:{} as never,get:async<T>(kind:string,id:string)=>(snapshot.get(key(kind,id))??null) as T|null,
      put:async(kind,id,data)=>{snapshot.set(key(kind,id),structuredClone(data));},append:async(kind,id,data)=>{
        if(kind==='policy_dispatch'&&this.failBeforePolicy)throw new Error('before second obligation');
        const old=snapshot.get(key(kind,id));if(old&&ownerHash(old)!==ownerHash(data))throw new Error('fixture immutable conflict');snapshot.set(key(kind,id),structuredClone(data));}};
    const result=await work(tx);this.rows=snapshot;if(this.loseReply){this.loseReply=false;throw new Error('lost commit reply');}return result;
  }
  read<T>(kind:string,key:string){return this.transaction(fixtureScope.tenantId,scopeKey(fixtureScope),tx=>tx.get<T>(kind,key));}
}
const authority:CountAuthority={verify:async leaf=>({version:1,...countScope(leaf),milestoneId:leaf.milestoneId,payloadHash:leaf.payloadHash,
  authorityRef:'fixture-only',validUntil:Date.now()+60000}),assertInSession:async()=>true};

it('records both obligations before held ACK, and unknown primary commit is settled by exact durable readback',async()=>{
  const store=new Store(),leaf=milestone(decision(1,'open','unknown',1),1,'opened'),service=new MeasurementRuleCountsService(store,authority);
  store.failBeforePolicy=true;await expect(service.accept(leaf,{})).rejects.toMatchObject({status:503});expect(store.rows.size).toBe(0);
  store.failBeforePolicy=false;store.loseReply=true;
  expect((await service.accept(leaf,{})).data).toMatchObject({status:'held',receivedThrough:1,appliedThrough:0});
  expect(await store.read('count_progress',leaf.milestoneId)).toMatchObject({status:'pending'});
  expect(await store.read('policy_dispatch',leaf.milestoneId)).toMatchObject({status:'pending'});
  const size=store.rows.size;await service.accept(leaf,{});expect(store.rows.size).toBe(size);
  const changed=structuredClone(leaf);changed.checkpoint.counts.qualifyingDecisionThrough=9;
  await expect(service.accept(changed,{})).rejects.toThrow('digest');
});

it('a higher sequence cannot become the contiguous watermark; absent effect reader gives no materializer call',async()=>{
  const store=new Store(),first=milestone(decision(1,'open','unknown',1),1,'opened'),third=milestone(decision(3,'observe','true',3),3);
  const apply=jest.fn(),service=new MeasurementRuleCountsService(store,authority,undefined,{applyInSession:apply});
  expect((await service.accept(third,{})).data).toMatchObject({status:'held',receivedThrough:0,appliedThrough:0});
  expect(await store.read('count_progress','head')).toMatchObject({highestReceived:3,receivedThrough:0,status:'pending'});
  expect((await service.accept(first,{})).data.receivedThrough).toBe(1);
  await service.reconcile(fixtureScope);expect(apply).not.toHaveBeenCalled();
  expect(await store.read('count_progress',first.milestoneId)).toMatchObject({reason:'count_effect_owner_or_materializer_unavailable'});
});

it('requires current scoped authority even for replay; caller body cannot install a ready flag',async()=>{
  const store=new Store(),leaf=milestone(decision(1,'open','true',1),1,'opened');
  await expect(new MeasurementRuleCountsService(store).accept(leaf,{ready:true})).rejects.toMatchObject({status:503});expect(store.rows.size).toBe(0);
  const wrong:CountAuthority={...authority,verify:async(input,context)=>({...((await authority.verify(input,context)) as object),tenantId:'other-tenant'})};
  await expect(new MeasurementRuleCountsService(store,wrong).accept(leaf,{})).rejects.toMatchObject({status:503});expect(store.rows.size).toBe(0);
  await new MeasurementRuleCountsService(store,authority).accept(leaf,{});
  const withdrawn:CountAuthority={...authority,assertInSession:async()=>false};
  await expect(new MeasurementRuleCountsService(store,withdrawn).accept(leaf,{})).rejects.toMatchObject({status:503});
});

it('independent count progress continues beyond32 milestones with policy unavailable; it is never the policy/action watermark',async()=>{
  const store=new Store(),items=Array.from({length:40},(_,index)=>decision(index+1,index?'observe':'open',index%2?'false':'true',index+1));
  const leaves=items.map((item,index)=>milestone(item,index+1,index?'evidence':'opened'));
  const effects={page:jest.fn(async(request:{throughDecision:number;afterDecision:number})=>page(leaves[request.throughDecision-1],
    items.filter(item=>item.decisionSequence>request.afterDecision&&item.decisionSequence<=request.throughDecision),request.afterDecision))};
  const materializer={applyInSession:jest.fn(async(input:VerifiedCountEffect)=>({created:true,detectionId:input.effect.detectionId,effectHash:input.effect.effectHash}))};
  const service=new MeasurementRuleCountsService(store,authority,effects,materializer);
  for(const leaf of leaves)await service.accept(leaf,{});
  for(let attempt=0;attempt<40;attempt++)await service.reconcile(fixtureScope);
  expect(materializer.applyInSession).toHaveBeenCalledTimes(40);
  expect(await store.read<CountHead>('count_progress','head')).toMatchObject({receivedThrough:40,countMilestoneThrough:40,policyThrough:0,
    appliedThrough:0,decisionThrough:40,qualifyingThrough:40});
});

it('validates the nested legacy DTO and exact per-decision queue proof; later truth cannot change earlier unknown',()=>{
  const unknown=decision(1,'open','unknown',1),nonqueue=decision(2,'observe','false',2),queue=decision(3,'observe','true',3);
  expect(verifyDecision(unknown,fixtureScope).queueDecisionState).toBe('unknown');
  expect(verifyDecision(nonqueue,fixtureScope).queueDecisionState).toBe('verified_nonqueue');
  expect(verifyDecision(queue,fixtureScope).queueProvenance).toMatchObject({classification:'verified_queue',value:6});
  expect(verifyDecision(unknown,fixtureScope).queueProvenance.classification).toBe('unknown');
  const forged=structuredClone(queue);(effectOf(forged).legacyPayload as Record<string,unknown>).ready=true;
  const {effectHash:_hash,...effect}=effectOf(forged);effectOf(forged).effectHash=ownerHash(effect);
  const {bundleHash:_bundle,...bundle}=forged.originalEffects;forged.originalEffects.bundleHash=ownerHash(bundle);
  expect(()=>verifyDecision(forged,fixtureScope)).toThrow();
  expect(()=>verifyDecision(queue,{...fixtureScope,registryId:'other-camera'})).toThrow('scope');
  expect(()=>verifyDecision(decision(4,'no_effect','unknown',3),fixtureScope)).not.toThrow();
});

it('uses genuine opening decision50 as the episode baseline, never rule-generation prefix1 or a reordered latest cut',async()=>{
  const store=new Store(),item=decision(50,'open','true',1),leaf=milestone(item,1,'opened');
  const reader={page:jest.fn(async(request:{afterDecision:number;episodeFirstDecision:number})=>{
    expect(request).toMatchObject({afterDecision:49,episodeFirstDecision:50});return page(leaf,[item],49,50);
  })};
  const service=new MeasurementRuleCountsService(store,authority,reader,{applyInSession:async input=>({created:true,effectHash:input.effect.effectHash,detectionId:input.effect.detectionId})});
  await service.accept(leaf,{});expect(await store.read<CountHead>('count_progress','head')).toMatchObject({openingDecision:50,decisionThrough:0});
  expect(await store.read<CountHead>('count_progress','head')).not.toHaveProperty('firstDecision');
  await service.reconcile(fixtureScope);
  expect(await store.read<CountHead>('count_progress','head')).toMatchObject({firstDecision:50,decisionThrough:50,qualifyingThrough:1});
});

it('bounds original operations to2 and holds a cross-episode close instead of relabeling it into a new opening',()=>{
  const item=decision(1,'open','true',1),foreign=decision(49,'close','unknown',1,{...fixtureScope,episodeId:'ep-camera-old'});
  item.originalEffects.effects.push(effectOf(foreign));
  const {bundleHash:_hash,...content}=item.originalEffects;item.originalEffects.bundleHash=ownerHash(content);
  expect(()=>verifyDecision(item,fixtureScope)).toThrow('scope');
  item.originalEffects.effects.push(effectOf(foreign));
  expect(()=>verifyDecision(item,fixtureScope)).toThrow();
});

it('cannot label a missing captured detection or lifecycle payload as no_effect even after all supplied hashes are recomputed',()=>{
  const positive=decision(1,'open','true',1);
  positive.originalEffects.state='no_effect';positive.originalEffects.effects=[];
  const {bundleHash:_old,...empty}=positive.originalEffects;positive.originalEffects.bundleHash=ownerHash(empty);
  expect(()=>verifyDecision(positive,fixtureScope)).toThrow('missing');
  const close=decision(2,'close','unknown',1);delete effectOf(close).legacyPayload;
  const {effectHash:_effect,...content}=effectOf(close);effectOf(close).effectHash=ownerHash(content);
  const {bundleHash:_bundle,...bundle}=close.originalEffects;close.originalEffects.bundleHash=ownerHash(bundle);
  expect(()=>verifyDecision(close,fixtureScope)).toThrow();
});
