import {ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection,Model} from 'mongoose';
import {ResponsePolicySchema,ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {AlertEntity} from '../models/alert.model';
import {ActionableReferenceSchema,type SourceActionableReference} from '../notification-decisions/notification-decisions.contract';
import {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {CatalogEventBindingSchema,CATALOG_EVENT_BINDING_KIND,validCatalogEventBinding} from '../notification-decisions/source-owner/catalog-event-binding';
import {PolicyCandidateSnapshotSchema} from '../notification-decisions/source-owner/notification-policy-manifest';
import {SourceFactRecordSchema,SOURCE_FACT_KIND,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {locationKey,policyHash,policyWithdrawalCutoff,ref,type CaseState,type Head} from './response-policy.contract';

const unavailable=()=>new ServiceUnavailableException('response_policy_v2_source_unavailable');

/**
 * Enrolls only an already committed Alerts SOURCE. A source reference is a lookup key,
 * never authority: the actual source owner and immutable catalog binding are reread in
 * the same transaction. No timestamp, clock, coverage or business decision is inferred.
 */
export class ResponsePolicyV2SourceEnrollment {
  private readonly rows:Model<ResponsePolicyRecord>;
  private readonly alerts:Model<AlertEntity>;
  private readonly store:MongoResponsePolicyStore;
  constructor(private readonly connection:Connection,private readonly source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>,private readonly clock:()=>number=Date.now){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
    this.alerts=connection.model<AlertEntity>(AlertEntity.name);
    this.store=new MongoResponsePolicyStore(connection);
  }

  /** Filter the SOURCE owner's immutable candidate snapshot; V1 is never enrolled here. */
  async enqueueSnapshotInSession(session:ClientSession,rawReference:unknown,rawSnapshot:unknown){
    const parsed=ActionableReferenceSchema.safeParse(rawReference),snapshot=PolicyCandidateSnapshotSchema.safeParse(rawSnapshot);
    if(!parsed.success||parsed.data.kind!=='source_actionable'||!snapshot.success||!session.inTransaction()||
      Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
    const reference=parsed.data as SourceActionableReference,current=await this.source.readCurrentInSession(session,reference);
    if(!current||current.edge!=='exact_type'||current.origin||snapshot.data.tenantId!==reference.tenantId||
      snapshot.data.registryId!==reference.registryId||snapshot.data.causalActionId!==current.causalActionId)throw unavailable();
    const scope={tenantId:reference.tenantId,policyId:sourceControlPolicyId(reference.tenantId)};
    const retained=await this.rows.findOne({...scope,kind:'i4.policy-candidates',key:current.causalActionId}).session(session).lean().exec();
    if(!retained||policyHash(retained.data)!==policyHash(snapshot.data))throw unavailable();
    const binding=CatalogEventBindingSchema.safeParse((await this.rows.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:reference.id}).session(session).lean().exec())?.data);
    if(!binding.success||binding.data.sourceFactId!==reference.id||binding.data.sourceFactHash!==reference.hash||
      binding.data.tenantId!==reference.tenantId||binding.data.registryId!==reference.registryId)throw unavailable();
    const ids=new Set<string>();
    for(const candidate of [...snapshot.data.candidates,...snapshot.data.pinnedCases]){
      const row=await this.rows.findOne({tenantId:reference.tenantId,policyId:candidate.policyId,kind:'revision',key:String(candidate.revision)}).session(session).lean().exec();
      const policy=ResponsePolicySchema.safeParse(row?.data);
      if(!policy.success||policy.data.tenantId!==reference.tenantId||policy.data.policyId!==candidate.policyId||
        policy.data.revision!==candidate.revision||policyHash(policy.data)!==candidate.policyHash)throw unavailable();
      if(policy.data.schemaVersion==='responsePolicyV2'&&policy.data.location.siteId===binding.data.siteId&&
        policy.data.selectors.some(selector=>selector.kind==='alert_type'&&selector.sourceId===binding.data.catalogKey&&
          selector.sourceRevision===binding.data.catalogSemanticRevision&&selector.domainClass===binding.data.domainClass&&selector.registryIds.includes(reference.registryId)))ids.add(candidate.policyId);
    }
    const keys:string[]=[];for(const policyId of [...ids].sort())keys.push(await this.enqueueInSession(session,reference,policyId));
    return keys;
  }

  /** Original SOURCE transaction durably schedules enrollment; this row grants no authority. */
  async enqueueInSession(session:ClientSession,rawReference:unknown,rawPolicyId:unknown){
    const parsed=ActionableReferenceSchema.safeParse(rawReference),policyId=ref.safeParse(rawPolicyId);
    if(!parsed.success||parsed.data.kind!=='source_actionable'||!policyId.success||!session.inTransaction()||
      Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
    const reference=parsed.data as SourceActionableReference;
    const current=await this.source.readCurrentInSession(session,reference);
    if(!current||current.edge!=='exact_type'||current.origin)throw unavailable();
    const scope={tenantId:reference.tenantId,policyId:sourceControlPolicyId(reference.tenantId),kind:'i3.v2-source-pending',key:policyHash([reference.id,policyId.data])};
    const immutable={version:1,policyId:policyId.data,reference},prior=await this.rows.findOne(scope).session(session).lean().exec();
    if(prior){if(policyHash(prior.data?.immutable)!==policyHash(immutable)||!['pending','complete'].includes(prior.data?.status))throw unavailable();return scope.key;}
    const now=this.clock();if(!Number.isSafeInteger(now)||now<0)throw unavailable();
    await this.rows.create([{...scope,data:{immutable,status:'pending',attempt:0,nextAttemptAt:now}}],{session,ordered:true});return scope.key;
  }

  /** Bound each turn; a failed row backs off so another tenant's work can progress. */
  async recoverPage(limit=25){
    if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw unavailable();
    const now=this.clock();if(!Number.isSafeInteger(now)||now<0)throw unavailable();
    const rows=await this.rows.find({kind:'i3.v2-source-pending','data.status':'pending','data.nextAttemptAt':{$lte:now}})
      .sort({'data.nextAttemptAt':1,_id:1}).limit(limit).select({tenantId:1,key:1,'data.attempt':1}).maxTimeMS(3000).lean().exec();
    let completed=0,deferred=0;
    for(const row of rows){
      const attempt=row.data?.attempt,validAttempt=Number.isSafeInteger(attempt)&&attempt>=0&&attempt<=1000000;
      try{if(!validAttempt)throw unavailable();await this.recoverPending(row.tenantId,row.key);completed++;}
      catch{const current=this.clock(),delay=validAttempt?Math.min(300000,1000*2**Math.min(attempt,8)):300000;
        if(!Number.isSafeInteger(current)||!Number.isSafeInteger(current+delay))throw unavailable();
        await this.rows.updateOne({_id:row._id,kind:'i3.v2-source-pending','data.status':'pending','data.nextAttemptAt':{$lte:now}},
          {$set:{...(validAttempt?{'data.attempt':Math.min(attempt+1,1000000)}:{}),'data.nextAttemptAt':current+delay,
            'data.recoveryReason':validAttempt?'source_unavailable':'malformed_pending_record'}},{maxTimeMS:3000}).exec();deferred++;}
    }
    return {processed:rows.length,completed,deferred};
  }

  /** Idempotent recovery commits case enrollment and pending completion in one owner transaction. */
  async recoverPending(tenantId:string,key:string){
    ref.parse(tenantId);ref.parse(key);const scope={tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i3.v2-source-pending',key};
    const session=await this.connection.startSession();
    try{const result=await session.withTransaction(async()=>{
      const row=await this.rows.findOne(scope).session(session).lean().exec();
      if(!row||!row.data||typeof row.data!=='object')throw unavailable();
      const data=row.data as {immutable?:{version?:unknown;policyId?:unknown;reference?:unknown};status?:unknown;result?:unknown};
      if(data.immutable?.version!==1||!ref.safeParse(data.immutable.policyId).success)throw unavailable();
      const reference=ActionableReferenceSchema.safeParse(data.immutable.reference);
      if(!reference.success||reference.data.kind!=='source_actionable'||reference.data.tenantId!==tenantId||
        key!==policyHash([reference.data.id,data.immutable.policyId]))throw unavailable();
      if(data.status==='complete')return {status:'complete' as const};
      if(data.status!=='pending')throw unavailable();
      const enrolled=await this.enrollInSession(session,data.immutable.reference,data.immutable.policyId);
      const updated=await this.rows.updateOne({...scope,'data.status':'pending','data.immutable':data.immutable},
        {$set:{'data.status':'complete','data.result':enrolled}},{session}).exec();
      if(updated.modifiedCount!==1)throw unavailable();return enrolled;
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      if(!result)throw unavailable();return result;
    }finally{await session.endSession();}
  }

  /** Called by the owner recovery loop after the SOURCE transaction commits. */
  async enrollCommitted(rawReference:unknown,rawPolicyId:unknown){
    const session=await this.connection.startSession();
    try{const result=await session.withTransaction(async()=>({value:await this.enrollInSession(session,rawReference,rawPolicyId)}),
      {readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      if(!result)throw unavailable();return result.value;
    }finally{await session.endSession();}
  }

  private async enrollInSession(session:ClientSession,rawReference:unknown,rawPolicyId:unknown){
    const parsed=ActionableReferenceSchema.safeParse(rawReference),policyId=ref.safeParse(rawPolicyId);
    if(!parsed.success||parsed.data.kind!=='source_actionable'||!policyId.success||!session.inTransaction()||
      Reflect.get(session,'client')!==this.connection.getClient())throw unavailable();
    const reference=parsed.data as SourceActionableReference,tenantId=reference.tenantId;
    const current=await this.source.readCurrentInSession(session,reference);
    if(!current||current.edge!=='exact_type'||current.origin||current.tenantId!==tenantId||current.registryId!==reference.registryId)throw unavailable();
    const partition={tenantId,policyId:sourceControlPolicyId(tenantId)};
    const rawFact=await this.rows.findOne({...partition,kind:SOURCE_FACT_KIND,key:current.id}).session(session).lean().exec();
    const rawBinding=await this.rows.findOne({...partition,kind:CATALOG_EVENT_BINDING_KIND,key:current.id}).session(session).lean().exec();
    const rawSnapshot=await this.rows.findOne({...partition,kind:'i4.policy-candidates',key:current.causalActionId}).session(session).lean().exec();
    const alerts=await this.alerts.find({tenantId,id:current.eventId,incidentId:current.incidentId,cameraId:current.registryId}).limit(2).session(session).lean().exec();
    const fact=SourceFactRecordSchema.safeParse(rawFact?.data),binding=CatalogEventBindingSchema.safeParse(rawBinding?.data),snapshot=PolicyCandidateSnapshotSchema.safeParse(rawSnapshot?.data);
    if(!fact.success||!binding.success||!snapshot.success||alerts.length!==1||snapshot.data.tenantId!==tenantId||
      snapshot.data.registryId!==current.registryId||snapshot.data.causalActionId!==current.causalActionId||policyHash(fact.data.fact)!==policyHash(current))throw unavailable();
    const alert=alerts[0];
    if(typeof alert.siteId!=='string'||typeof alert.category!=='string'||!Number.isSafeInteger(alert.incidentJournalRevision)||
      !validCatalogEventBinding(binding.data,fact.data,{tenantId,registryId:current.registryId,siteId:alert.siteId,eventId:current.eventId,
        incidentId:current.incidentId,typeKey:alert.type,category:alert.category,sourceRevision:alert.incidentJournalRevision!,occurredAt:alert.ts,severity:alert.severity,
        agentId:alert.agentId,floorId:alert.floorId,zoneId:alert.zoneId}))throw unavailable();
    return this.store.inSession(tenantId,policyId.data,session,async tx=>{
      const head=await tx.get<Head>('head','head');if(!head?.enabled||!Number.isSafeInteger(head.revision))throw unavailable();
      const candidates=[...snapshot.data.candidates,...snapshot.data.pinnedCases].filter(item=>item.policyId===policyId.data);
      const locations=new Set<string>();
      for(const candidate of candidates){const candidatePolicy=ResponsePolicyV2Schema.safeParse(await tx.get('revision',String(candidate.revision)));
        if(!candidatePolicy.success||policyHash(candidatePolicy.data)!==candidate.policyHash)throw unavailable();locations.add(locationKey(candidatePolicy.data.location));}
      if(locations.size!==1)throw unavailable();
      const canonicalLocation=[...locations][0],associationKey=policyHash([canonicalLocation,'location']);
      const association=await tx.get<{caseId:string;revision:number;generation:number}>('v2.active-case',associationKey);
      let previous=association?await tx.get<CaseState>('case',association.caseId):null;
      if(association&&(!Number.isSafeInteger(association.generation)||association.generation<1||!previous||
        previous.id!==association.caseId||previous.revision!==association.revision||previous.locationKey!==canonicalLocation))throw unavailable();
      const active=association&&previous?.status==='active'?association:null;
      const pinned=active?snapshot.data.pinnedCases.filter(item=>item.policyId===policyId.data&&item.caseId===active.caseId&&item.revision===active.revision):[];
      const choices=pinned.length?pinned:snapshot.data.candidates.filter(item=>item.policyId===policyId.data&&(!active||item.revision===active.revision));
      if(choices.length!==1)throw unavailable();
      const selected=choices[0],revision=selected.revision;
      if(revision<=policyWithdrawalCutoff(head)||revision>head.revision)throw unavailable();
      const policy=ResponsePolicyV2Schema.safeParse(await tx.get<unknown>('revision',String(revision)));
      if(!policy.success||policy.data.tenantId!==tenantId||policy.data.policyId!==policyId.data||policy.data.revision!==revision||
        policy.data.state!=='published'||policy.data.location.siteId!==binding.data.siteId||policyHash(policy.data)!==selected.policyHash||!policy.data.selectors.some(selector=>selector.kind==='alert_type'&&
          selector.sourceId===binding.data.catalogKey&&selector.sourceRevision===binding.data.catalogSemanticRevision&&selector.domainClass===binding.data.domainClass&&selector.registryIds.includes(current.registryId)))throw unavailable();
      const generation=active?.generation??(association?.generation??0)+1;
      const caseId=active?.caseId??`response-v2-case:${policyHash([tenantId,policyId.data,canonicalLocation,'location',generation])}`;
      let state=await tx.get<CaseState>('case',caseId);
      if(state){if(state.id!==caseId||state.tenantId!==tenantId||state.policyId!==policyId.data||state.revision!==revision||state.status!=='active'||
        state.locationKey!==locationKey(policy.data.location))throw unavailable();
        if(!state.registryIds.includes(current.registryId)){state={...state,registryIds:[...state.registryIds,current.registryId].sort(),version:state.version+1};await tx.put('case',caseId,state);}}
      else{
        if(active||(await tx.activeCases(129)).length>=128)throw unavailable();
        const now=this.clock();if(!Number.isSafeInteger(now)||now<0)throw unavailable();
        state={id:caseId,tenantId,policyId:policyId.data,revision,locationKey:locationKey(policy.data.location),openedAt:now,updatedAt:now,
          status:'active',version:0,facts:[],stages:{},registryIds:[current.registryId],acknowledged:false,timerGeneration:0};
        await tx.put('case',caseId,state);await tx.put('v2.active-case',associationKey,{caseId,revision,generation});
      }
      const enrollment={version:1,caseId,revision,incidentId:current.incidentId,registryId:current.registryId,
        factId:current.id,factHash:reference.hash,catalogBindingHash:binding.data.digest,clockState:'unknown' as const};
      await tx.append('v2.source-enrollment',current.id,enrollment);
      const rechecked=await this.source.readCurrentInSession(session,reference);
      if(!rechecked||policyHash(rechecked)!==policyHash(current))throw unavailable();
      return {caseId,revision,eventRef:current.id,status:'awaiting_owner_clock' as const};
    });
  }
}
