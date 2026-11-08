import {ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection,Model} from 'mongoose';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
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
    if(prior){if(policyHash(prior.data?.immutable)!==policyHash(immutable))throw unavailable();return scope.key;}
    await this.rows.create([{...scope,data:{immutable,status:'pending'}}],{session,ordered:true});return scope.key;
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
      const associationKey=policyHash([current.incidentId]),association=await tx.get<{caseId:string;revision:number}>('v2.incident-case',associationKey);
      const pinned=association?snapshot.data.pinnedCases.filter(item=>item.policyId===policyId.data&&item.caseId===association.caseId&&item.revision===association.revision):[];
      const choices=pinned.length?pinned:snapshot.data.candidates.filter(item=>item.policyId===policyId.data&&(!association||item.revision===association.revision));
      if(choices.length!==1)throw unavailable();
      const selected=choices[0],revision=selected.revision;
      if(revision<=policyWithdrawalCutoff(head)||revision>head.revision)throw unavailable();
      const policy=ResponsePolicyV2Schema.safeParse(await tx.get<unknown>('revision',String(revision)));
      if(!policy.success||policy.data.tenantId!==tenantId||policy.data.policyId!==policyId.data||policy.data.revision!==revision||
        policy.data.state!=='published'||policy.data.location.siteId!==binding.data.siteId||policyHash(policy.data)!==selected.policyHash||!policy.data.selectors.some(selector=>selector.kind==='alert_type'&&
          selector.sourceId===binding.data.catalogKey&&selector.sourceRevision===binding.data.catalogSemanticRevision&&selector.domainClass===binding.data.domainClass&&selector.registryIds.includes(current.registryId)))throw unavailable();
      const caseId=association?.caseId??`response-v2-case:${policyHash([tenantId,policyId.data,revision,current.incidentId,locationKey(policy.data.location)])}`;
      let state=await tx.get<CaseState>('case',caseId);
      if(state){if(state.id!==caseId||state.tenantId!==tenantId||state.policyId!==policyId.data||state.revision!==revision||state.status!=='active'||
        state.locationKey!==locationKey(policy.data.location)||!state.registryIds.includes(current.registryId))throw unavailable();}
      else{
        if(association||(await tx.activeCases(129)).length>=128)throw unavailable();
        const now=this.clock();if(!Number.isSafeInteger(now)||now<0)throw unavailable();
        state={id:caseId,tenantId,policyId:policyId.data,revision,locationKey:locationKey(policy.data.location),openedAt:now,updatedAt:now,
          status:'active',version:0,facts:[],stages:{},registryIds:[current.registryId],acknowledged:false,timerGeneration:0};
        await tx.put('case',caseId,state);await tx.append('v2.incident-case',associationKey,{caseId,revision});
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
