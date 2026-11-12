import {GenericTimerOriginSchema} from '../../response-policy/response-policy-v2-generic-timer-origin';
import {GenericObservationGrantProjection} from '../../response-policy/response-policy-v2-generic-grant-projection';
import type {ClientSession,Connection,Model} from 'mongoose';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {ActionableReferenceSchema,ClosedOccurrenceSchema,TriggerSchema,reasonDigest,actionableReference,type ActionableReference,type NotificationTransaction,type Trigger,type OwnerActionableFact,type SourceActionableFact,type ClosedOccurrence} from '../notification-decisions.contract';
import type {CausalReasonCutOwner,LocalNotificationAuthorityFence} from '../notification-actionable-authority';
import type {MongoNotificationDecisionStore} from '../notification-decisions.store';
import {SourceProducerCompletionSchema,SourceCaptureRecordSchema,SOURCE_COMPLETION_KIND,SOURCE_CAPTURE_KIND,sourceControlPolicyId} from './notification-source-owner.contract';
import {PolicyCandidateSnapshotSchema,snapshotPolicyCandidatesInSession} from './notification-policy-manifest';
import type {MongoNotificationSourceOwner} from './notification-source-owner';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {isV2GenericPointNoEffectShape,isV2GenericPointInitialEffectShape,isV2GenericOrderedNoEffectShape,isV2GenericOrderedInitialEffectShape} from '../../response-policy/response-policy-v2-generic-shape';
import {isV2GenericInitialEffects,isV2GenericOrdered} from '../../response-policy/response-policy-v2-generic-capability';
import {policyHash,policyWithdrawalCutoff,type CaseState,type Head} from '../../response-policy/response-policy.contract';
import {ActionableFactSchema} from '../notification-decisions.contract';
import {CatalogEventBindingSchema,CATALOG_EVENT_BINDING_KIND} from './catalog-event-binding';
import {AlertTypeEntity} from '../../models/alert-type.model';
import {selectUniqueCatalogType,typeSemanticRevision} from '../../response-policy/alert-type-catalog-selection';
import {GenericCameraScopeProjection} from '../../response-policy/response-policy-v2-generic-camera-authority';
import {z} from 'zod';
import {GenericCaseWriteSetSchema} from '../../response-policy/response-policy-v2-generic-write-set';

const GENERIC_SOURCE_CUT_KIND='i4.generic-source-cut';

/** The only closable branch here is an owner-fenced empty policy/case set. I3 candidates always hold. */
export class MongoSourceOnlyCut implements CausalReasonCutOwner,LocalNotificationAuthorityFence{
  private readonly records:Model<ResponsePolicyRecord>;
  constructor(private readonly connection:Connection,private readonly store:MongoNotificationDecisionStore,private readonly source:MongoNotificationSourceOwner,
    private readonly genericCurrent?:(session:ClientSession,tenantId:string,policyId:string,actionId:string)=>Promise<boolean>,
    private readonly genericEventCurrent?:(session:ClientSession,tenantId:string,policyId:string,caseId:string,eventId:string,eventHash:string)=>Promise<boolean>,
    private readonly genericEffectsCapability:()=>unknown=()=>null,private readonly genericOrderedCapability:()=>unknown=()=>null){
    this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  }
  supportsGeneric(connection:Connection,source:MongoNotificationSourceOwner){return this.connection===connection&&this.source===source&&!!this.genericCurrent&&!!this.genericEventCurrent;}
  private allowsGenericPolicy(policy:Parameters<typeof isV2GenericPointNoEffectShape>[0]){
    return isV2GenericPointNoEffectShape(policy)||isV2GenericPointInitialEffectShape(policy)&&isV2GenericInitialEffects(this.genericEffectsCapability(),this.connection,this)||
      isV2GenericOrdered(this.genericOrderedCapability(),this.connection)&&(isV2GenericOrderedNoEffectShape(policy)||
        isV2GenericOrderedInitialEffectShape(policy)&&isV2GenericInitialEffects(this.genericEffectsCapability(),this.connection,this));
  }
  async hasGenericOrigin(trigger:Trigger,refs:ActionableReference[]){
    const actions=refs.filter(ref=>ref.kind==='i3_actionable');if(actions.length!==1)return false;const ref=actions[0];if(ref.kind!=='i3_actionable'||ref.tenantId!==trigger.tenantId)return false;
    const kind=trigger.kind==='scheduled_transition'?'i3.generic-timer-actionable-origin':'i3.generic-actionable-origin';
    const row=await this.records.findOne({tenantId:trigger.tenantId,policyId:ref.policyId,kind,key:ref.id}).readConcern('majority').lean().exec();
    if(trigger.kind==='scheduled_transition'){const origin=GenericTimerOriginSchema.safeParse(row?.data);return origin.success&&origin.data.transitionId===trigger.transitionId&&origin.data.transitionId===trigger.causalActionId&&origin.data.actionableHash===ref.hash;}
    return row?.data?.causalActionId===trigger.causalActionId&&row.data.actionableHash===ref.hash;
  }
  async assertTriggerInSession(tx:NotificationTransaction,fact:OwnerActionableFact,trigger:Trigger){
    if(trigger.kind!=='scheduled_transition')return this.source.assertTriggerInSession(tx,fact,trigger);
    const action=ActionableFactSchema.safeParse(fact);if(!action.success||action.data.tenantId!==trigger.tenantId||trigger.registryIds.length!==1||action.data.registryIds.length!==1||action.data.registryIds[0]!==trigger.registryIds[0])return false;
    const row=await this.records.findOne({tenantId:action.data.tenantId,policyId:action.data.policyId,kind:'i3.generic-timer-actionable-origin',key:action.data.id}).session(tx.session).lean().exec();
    const origin=GenericTimerOriginSchema.safeParse(row?.data);
    if(!origin.success||origin.data.transitionId!==trigger.transitionId||origin.data.transitionId!==trigger.causalActionId||origin.data.actionableHash!==policyHash(action.data)||origin.data.policyId!==action.data.policyId||origin.data.caseId!==action.data.caseId||origin.data.stageId!==action.data.stageId)return false;
    try{const grant=new GenericObservationGrantProjection(this.connection);for(const item of origin.data.simulatedGrantRefs){if(item.registryId!==trigger.registryIds[0])return false;await grant.useInSession(tx.session,item);}return true;}catch{return false;}
  }
  async current(raw:Trigger,references:ActionableReference[],now:number){
    const parsed=TriggerSchema.safeParse(raw);if(!parsed.success)return null;
    try{return await this.store.transaction(parsed.data.tenantId,`notification-occurrence:${ruleEpisodeHash([parsed.data.tenantId,parsed.data.causalActionId])}`,
      async tx=>this.reconstruct(tx,parsed.data,references,Math.max(now,Date.now()),true));}catch{return null;}
  }
  async assertCutInSession(tx:NotificationTransaction,raw:ClosedOccurrence){
    const cut=ClosedOccurrenceSchema.safeParse(raw);if(!cut.success||cut.data.validUntil<=Date.now())return false;
    try{
      const refs=cut.data.reasons.map(reason=>ActionableReferenceSchema.parse(actionableReference('sourceActionable' in reason?reason.sourceActionable:reason.actionable)));
      const current=await this.reconstruct(tx,cut.data.trigger,refs,Date.now(),false);
      return !!current&&ruleEpisodeHash({trigger:current.trigger,reasonCut:current.reasonCut,reasons:current.reasons})===
        ruleEpisodeHash({trigger:cut.data.trigger,reasonCut:cut.data.reasonCut,reasons:cut.data.reasons});
    }catch{return false;}
  }
  private async reconstruct(tx:NotificationTransaction,trigger:Trigger,refs:ActionableReference[],now:number,seal:boolean){
    if(trigger.kind==='scheduled_transition')return this.reconstructGenericTimer(tx,trigger,refs,now,seal);
    if(trigger.kind!=='source_event'||trigger.registryIds.length!==1||refs.length<1||refs.length>3)return null;
    if(refs.some(ref=>ref.kind==='i3_actionable'))return this.reconstructGeneric(tx,trigger,refs,now,seal);
    const scope={tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId)};
    const snapshot=await this.records.findOne({...scope,kind:'i4.policy-candidates',key:trigger.causalActionId}).session(tx.session).lean().exec();
    const retained=PolicyCandidateSnapshotSchema.safeParse(snapshot?.data);
    const current=await snapshotPolicyCandidatesInSession(this.records,tx.session,trigger.tenantId,trigger.registryIds[0],trigger.causalActionId);
    if(!retained.success)return null;
    if(retained.data.candidates.length||retained.data.pinnedCases.length)return this.reconstructGenericPending(tx,trigger,refs,now,seal,retained.data,current);
    if(ruleEpisodeHash(retained.data)!==ruleEpisodeHash(current)||current.candidates.length||current.pinnedCases.length)return null;
    const row=await this.records.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:trigger.causalActionId}).session(tx.session).lean().exec();
    const receipt=SourceProducerCompletionSchema.safeParse(row?.data);
    if(!receipt.success||receipt.data.tenantId!==trigger.tenantId||receipt.data.causalActionId!==trigger.causalActionId||
      ruleEpisodeHash(receipt.data.references)!==ruleEpisodeHash(refs))return null;
    const captureRow=await this.records.findOne({...scope,kind:SOURCE_CAPTURE_KIND,key:trigger.causalActionId}).session(tx.session).lean().exec();
    const capture=SourceCaptureRecordSchema.safeParse(captureRow?.data);
    if(!capture.success||ruleEpisodeHash(capture.data)!==receipt.data.captureHash||capture.data.sourceRevision!==receipt.data.sourceRevision||
      capture.data.cutover.controlHash!==receipt.data.controlHash||
      ruleEpisodeHash(capture.data.factIds)!==ruleEpisodeHash(refs.map(ref=>ref.id)))return null;
    const reasons=[];
    for(const ref of refs){
      if(ref.kind!=='source_actionable'||ref.registryId!==trigger.registryIds[0])return null;
      const fact=await this.source.readCurrentInSession(tx.session,ref);
      if(!fact||fact.causalActionId!==trigger.causalActionId||fact.eventId!==trigger.triggerEventId)return null;
      reasons.push({id:fact.id,sourceActionable:fact});
    }
    const identity={version:1,tenantId:trigger.tenantId,causalActionId:trigger.causalActionId,snapshotHash:ruleEpisodeHash(current),
      receiptHash:ruleEpisodeHash(receipt.data),reasonDigest:reasonDigest(reasons)};
    if(seal)await tx.append('i4.source-only-cut','original',identity);
    else if(ruleEpisodeHash(await tx.get('i4.source-only-cut','original'))!==ruleEpisodeHash(identity))return null;
    const ownerRef=`i4-source-cut:${ruleEpisodeHash(identity)}`;
    return ClosedOccurrenceSchema.parse({version:1,trigger,authorityRef:ownerRef,validUntil:now+5000,
      reasonCut:{ownerRef,version:1,through:receipt.data.sourceRevision,expectedCount:reasons.length,reasonDigest:identity.reasonDigest},reasons});
  }

  /** Timer effects retain the exact selected checkpoint generations; no new SOURCE event is synthesized. */
  private async reconstructGenericTimer(tx:NotificationTransaction,trigger:Trigger,refs:ActionableReference[],now:number,seal:boolean){
    if(trigger.kind!=='scheduled_transition'||trigger.registryIds.length!==1||refs.length!==1||refs[0].kind!=='i3_actionable')return null;
    const ref=refs[0];if(ref.tenantId!==trigger.tenantId)return null;
    const scope={tenantId:trigger.tenantId,policyId:ref.policyId},actionRow=await this.records.findOne({...scope,kind:'actionable',key:ref.id}).session(tx.session).lean().exec();
    const action=ActionableFactSchema.safeParse(actionRow?.data),originRow=await this.records.findOne({...scope,kind:'i3.generic-timer-actionable-origin',key:ref.id}).session(tx.session).lean().exec(),origin=GenericTimerOriginSchema.safeParse(originRow?.data);
    if(!action.success||!origin.success||policyHash(action.data)!==ref.hash||origin.data.actionableHash!==ref.hash||origin.data.actionableId!==ref.id||
      origin.data.tenantId!==trigger.tenantId||origin.data.policyId!==ref.policyId||origin.data.transitionId!==trigger.transitionId||origin.data.transitionId!==trigger.causalActionId||
      action.data.registryIds.length!==1||action.data.registryIds[0]!==trigger.registryIds[0]||!this.genericCurrent||!await this.genericCurrent(tx.session,trigger.tenantId,ref.policyId,ref.id))return null;
    const head=await this.records.findOne({...scope,kind:'head',key:'head'}).session(tx.session).lean().exec(),state=await this.records.findOne({...scope,kind:'case',key:origin.data.caseId}).session(tx.session).lean().exec(),revision=await this.records.findOne({...scope,kind:'revision',key:String(origin.data.policyRevision)}).session(tx.session).lean().exec();
    const policy=ResponsePolicyV2Schema.safeParse(revision?.data),current=state?.data as CaseState|undefined,policyHead=head?.data as Head|undefined;
    if(!policy.success||!isV2GenericInitialEffects(this.genericEffectsCapability(),this.connection,this)||policyHash(policy.data)!==origin.data.policyHash||!policyHead?.enabled||origin.data.policyRevision<=policyWithdrawalCutoff(policyHead)||!current||
      policyHash(current)!==origin.data.caseHash||current.status!=='active'||current.revision!==origin.data.policyRevision||policy.data.location.kind!=='camera'||policy.data.location.id!==trigger.registryIds[0])return null;
    try{await new GenericCameraScopeProjection(this.connection).usePolicyInSession(tx.session,trigger.tenantId,policy.data.location.id,policy.data.location.siteId,policy.data.location.revision);
      const grant=new GenericObservationGrantProjection(this.connection);for(const item of origin.data.simulatedGrantRefs){if(item.registryId!==trigger.registryIds[0])return null;await grant.useInSession(tx.session,item);}}catch{return null;}
    const reasons=[{id:action.data.id,actionable:action.data}],identity={version:1,tenantId:trigger.tenantId,causalActionId:trigger.causalActionId,originHash:origin.data.digest,reasonDigest:reasonDigest(reasons)};
    if(seal)await tx.append(GENERIC_SOURCE_CUT_KIND,'original',identity);else if(policyHash(await tx.get(GENERIC_SOURCE_CUT_KIND,'original'))!==policyHash(identity))return null;
    const ownerRef=`i3-generic-source-cut:${policyHash(identity)}`;
    return ClosedOccurrenceSchema.parse({version:1,trigger,authorityRef:ownerRef,validUntil:now+5000,reasonCut:{ownerRef,version:1,through:origin.data.timer.generation,expectedCount:1,reasonDigest:identity.reasonDigest},reasons});
  }
  /** One generic point policy only; all other candidate or case combinations stay held. */
  private async reconstructGeneric(tx:NotificationTransaction,trigger:Trigger,refs:ActionableReference[],now:number,seal:boolean){
    const sourceRefs=refs.filter(ref=>ref.kind==='source_actionable'),actions=refs.filter(ref=>ref.kind==='i3_actionable');
    if(actions.length!==1||sourceRefs.length<1||sourceRefs.length>2)return null;
    const actionRef=actions[0];if(actionRef.kind!=='i3_actionable'||actionRef.tenantId!==trigger.tenantId)return null;
    const scope={tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId)};
    const snapshotRow=await this.records.findOne({...scope,kind:'i4.policy-candidates',key:trigger.causalActionId}).session(tx.session).lean().exec();
    const retained=PolicyCandidateSnapshotSchema.safeParse(snapshotRow?.data);if(!retained.success)return null;
    const current=await snapshotPolicyCandidatesInSession(this.records,tx.session,trigger.tenantId,trigger.registryIds[0],trigger.causalActionId);
    if(retained.data.candidates.length!==1||retained.data.candidates[0].policyId!==actionRef.policyId)return null;
    const completionRow=await this.records.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:trigger.causalActionId}).session(tx.session).lean().exec();
    const completion=SourceProducerCompletionSchema.safeParse(completionRow?.data);
    if(!completion.success||completion.data.tenantId!==trigger.tenantId||ruleEpisodeHash(completion.data.references)!==ruleEpisodeHash(sourceRefs))return null;
    const sourceFacts=[];for(const ref of sourceRefs){if(ref.kind!=='source_actionable')return null;const fact=await this.source.readCurrentInSession(tx.session,ref);
      if(!fact||fact.causalActionId!==trigger.causalActionId||fact.eventId!==trigger.triggerEventId)return null;sourceFacts.push({ref,fact});}
    const exacts=sourceFacts.filter(value=>value.fact.edge==='exact_type');if(exacts.length!==1)return null;
    const {ref:exact,fact:occurrence}=exacts[0];
    const actionRow=await this.records.findOne({tenantId:trigger.tenantId,policyId:actionRef.policyId,kind:'actionable',key:actionRef.id}).session(tx.session).lean().exec();
    const parsed=ActionableFactSchema.safeParse(actionRow?.data);if(!parsed.success||policyHash(parsed.data)!==actionRef.hash||
      !this.genericCurrent||!await this.genericCurrent(tx.session,trigger.tenantId,actionRef.policyId,actionRef.id))return null;const action=parsed.data;
    const originRow=await this.records.findOne({tenantId:trigger.tenantId,policyId:actionRef.policyId,kind:'i3.generic-actionable-origin',key:action.id}).session(tx.session).lean().exec();
    const origin=originRow?.data as {version?:number;tenantId?:string;policyId?:string;policyRevision?:number;policyHash?:string;caseId?:string;stageId?:string;causalActionId?:string;sourceFactId?:string;sourceFactHash?:string;actionableHash?:string}|undefined;
    const caseRow=await this.records.findOne({tenantId:trigger.tenantId,policyId:actionRef.policyId,kind:'case',key:action.caseId}).session(tx.session).lean().exec();
    const headRow=await this.records.findOne({tenantId:trigger.tenantId,policyId:actionRef.policyId,kind:'head',key:'head'}).session(tx.session).lean().exec();
    const revisionRow=await this.records.findOne({tenantId:trigger.tenantId,policyId:actionRef.policyId,kind:'revision',key:String(action.policyRevision)}).session(tx.session).lean().exec();
    const policy=ResponsePolicyV2Schema.safeParse(revisionRow?.data),state=caseRow?.data as CaseState|undefined,head=headRow?.data as Head|undefined;
    const originalPinned=retained.data.pinnedCases.filter(item=>item.policyId===action.policyId&&item.caseId===action.caseId&&item.revision===action.policyRevision);
    if(originalPinned.length>1)return null;
    const chosenHash=originalPinned[0]?.policyHash??retained.data.candidates[0].policyHash;
    if(!policy.success||!state||!head?.enabled||state.status!=='active'||state.revision<=policyWithdrawalCutoff(head)||state.revision!==action.policyRevision||
      !this.allowsGenericPolicy(policy.data)||policyHash(policy.data)!==chosenHash||
      origin?.version!==1||origin.tenantId!==trigger.tenantId||origin.policyId!==action.policyId||origin.policyRevision!==action.policyRevision||
      origin.policyHash!==policyHash(policy.data)||origin.caseId!==action.caseId||origin.stageId!==action.stageId||origin.causalActionId!==trigger.causalActionId||
      origin.sourceFactId!==exact.id||origin.sourceFactHash!==exact.hash||origin.actionableHash!==actionRef.hash)return null;
    const witness=state.v2?.committedStages[action.stageId];if(!witness||state.v2?.contestedStages.includes(action.stageId)||
      policyHash([...new Set(witness.factIds)].sort())!==policyHash([...action.factIds].sort())||
      current.pinnedCases.length!==1||current.pinnedCases.some(item=>item.policyId!==action.policyId||item.caseId!==action.caseId||item.revision!==action.policyRevision)||
      retained.data.pinnedCases.some(item=>item.policyId!==action.policyId||item.caseId!==action.caseId||item.revision!==action.policyRevision))return null;
    const eventReceipt=await this.records.findOne({tenantId:trigger.tenantId,policyId:action.policyId,kind:'v2.event-receipt',key:policyHash([exact.id])}).session(tx.session).lean().exec();
    const event=eventReceipt?.data as {caseId?:string;revision?:number;factId?:string;payloadHash?:string;beforeVersion?:number;resultVersion?:number}|undefined;
    if(!event||event.caseId!==action.caseId||event.revision!==action.policyRevision||event.factId!==exact.id||event.payloadHash!==exact.hash||
      !Number.isSafeInteger(event.beforeVersion)||!Number.isSafeInteger(event.resultVersion)||event.resultVersion!==event.beforeVersion!+1||event.resultVersion!>state.version)return null;
    if(!await this.genericWriteSet(tx,trigger,action.policyId,action.caseId,action.policyRevision,exact.id,exact.hash,retained.data))return null;
    const reasons: Array<{id:string;sourceActionable:typeof occurrence}|{id:string;actionable:typeof action}>=[];
    for(const {fact} of sourceFacts)reasons.push({id:fact.id,sourceActionable:fact});
    reasons.push({id:action.id,actionable:action});
    const identity={version:1,tenantId:trigger.tenantId,causalActionId:trigger.causalActionId,snapshotHash:ruleEpisodeHash(retained.data),
      receiptHash:ruleEpisodeHash(completion.data),eventReceiptHash:policyHash(event),actionableHash:actionRef.hash,reasonDigest:reasonDigest(reasons)};
    if(seal)await tx.append(GENERIC_SOURCE_CUT_KIND,'original',identity);else if(ruleEpisodeHash(await tx.get(GENERIC_SOURCE_CUT_KIND,'original'))!==ruleEpisodeHash(identity))return null;
    const ownerRef=`i3-generic-source-cut:${ruleEpisodeHash(identity)}`;
    return ClosedOccurrenceSchema.parse({version:1,trigger,authorityRef:ownerRef,validUntil:now+5000,
      reasonCut:{ownerRef,version:1,through:completion.data.sourceRevision,expectedCount:reasons.length,reasonDigest:identity.reasonDigest},reasons});
  }

  /** SOURCE delivery while an evaluated generic point is durably waiting for another point. */
  private async reconstructGenericPending(tx:NotificationTransaction,trigger:Trigger,refs:ActionableReference[],now:number,seal:boolean,
    retained:ReturnType<typeof PolicyCandidateSnapshotSchema.parse>,current:ReturnType<typeof PolicyCandidateSnapshotSchema.parse>){
    if(!this.genericEventCurrent||retained.candidates.length!==1||refs.some(ref=>ref.kind!=='source_actionable'))return null;
    const policyId=retained.candidates[0].policyId,scope={tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId)};
    const completionRow=await this.records.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:trigger.causalActionId}).session(tx.session).lean().exec();
    const completion=SourceProducerCompletionSchema.safeParse(completionRow?.data);
    if(!completion.success||ruleEpisodeHash(completion.data.references)!==ruleEpisodeHash(refs))return null;
    const sources=[];for(const reference of refs){if(reference.kind!=='source_actionable')return null;const fact=await this.source.readCurrentInSession(tx.session,reference);
      if(!fact||fact.causalActionId!==trigger.causalActionId||fact.eventId!==trigger.triggerEventId)return null;sources.push({reference,fact});}
    const matches=sources.filter(item=>item.fact.edge==='exact_type');if(matches.length!==1)return null;const exact=matches[0];
    const notApplicable=await this.reconstructNotApplicable(tx,trigger,retained,current,completion.data,sources,exact,now,seal);
    if(notApplicable!==undefined)return notApplicable;
    const receiptRow=await this.records.findOne({tenantId:trigger.tenantId,policyId,kind:'v2.event-receipt',key:policyHash([exact.reference.id])}).session(tx.session).lean().exec();
    const receipt=receiptRow?.data as {caseId?:string;revision?:number;factId?:string;payloadHash?:string;resultVersion?:number}|undefined;
    if(!receipt?.caseId||!Number.isSafeInteger(receipt.revision)||receipt.factId!==exact.reference.id||receipt.payloadHash!==exact.reference.hash)return null;
    const policyRow=await this.records.findOne({tenantId:trigger.tenantId,policyId,kind:'revision',key:String(receipt.revision)}).session(tx.session).lean().exec();
    const policy=ResponsePolicyV2Schema.safeParse(policyRow?.data),pinned=retained.pinnedCases.filter(item=>item.policyId===policyId&&item.caseId===receipt.caseId&&item.revision===receipt.revision);
    if(!policy.success||!this.allowsGenericPolicy(policy.data)||pinned.length>1||policyHash(policy.data)!==(pinned[0]?.policyHash??retained.candidates[0].policyHash)||
      current.pinnedCases.length!==1||current.pinnedCases[0].policyId!==policyId||current.pinnedCases[0].caseId!==receipt.caseId||current.pinnedCases[0].revision!==receipt.revision||
      retained.pinnedCases.some(item=>item.policyId!==policyId||item.caseId!==receipt.caseId||item.revision!==receipt.revision))return null;
    const origin=await this.records.findOne({tenantId:trigger.tenantId,policyId,kind:'i3.generic-actionable-origin','data.causalActionId':trigger.causalActionId}).session(tx.session).lean().exec();
    if(origin||!await this.genericWriteSet(tx,trigger,policyId,receipt.caseId,receipt.revision!,exact.reference.id,exact.reference.hash,retained)||
      !await this.genericEventCurrent(tx.session,trigger.tenantId,policyId,receipt.caseId,exact.reference.id,exact.reference.hash))return null;
    const reasons=sources.map(({fact})=>({id:fact.id,sourceActionable:fact}));
    const identity={version:1,tenantId:trigger.tenantId,causalActionId:trigger.causalActionId,snapshotHash:ruleEpisodeHash(retained),
      receiptHash:ruleEpisodeHash(completion.data),eventReceiptHash:policyHash(receipt),reasonDigest:reasonDigest(reasons)};
    if(seal)await tx.append(GENERIC_SOURCE_CUT_KIND,'original',identity);else if(ruleEpisodeHash(await tx.get(GENERIC_SOURCE_CUT_KIND,'original'))!==ruleEpisodeHash(identity))return null;
    const ownerRef=`i3-generic-source-cut:${ruleEpisodeHash(identity)}`;
    return ClosedOccurrenceSchema.parse({version:1,trigger,authorityRef:ownerRef,validUntil:now+5000,
      reasonCut:{ownerRef,version:1,through:completion.data.sourceRevision,expectedCount:reasons.length,reasonDigest:identity.reasonDigest},reasons});
  }

  /** Immutable SOURCE/policy/catalog-bound mismatch; it never creates or changes a policy case. */
  private async reconstructNotApplicable(tx:NotificationTransaction,trigger:Trigger,retained:ReturnType<typeof PolicyCandidateSnapshotSchema.parse>,
    current:ReturnType<typeof PolicyCandidateSnapshotSchema.parse>,completion:ReturnType<typeof SourceProducerCompletionSchema.parse>,
    sources:Array<{reference:ActionableReference;fact:SourceActionableFact}>,exact:{reference:ActionableReference;fact:SourceActionableFact},now:number,seal:boolean){
    const candidate=retained.candidates[0],pinned=retained.pinnedCases.filter(item=>item.policyId===candidate.policyId);
    if(pinned.length>1)return null;const selected=pinned[0]??candidate;
    const scope={tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId)};
    const row=await this.records.findOne({...scope,kind:'i3.generic-not-applicable',key:policyHash([exact.reference.id,candidate.policyId,selected.revision])}).session(tx.session).lean().exec();
    if(!row)return undefined;
    const hash=z.string().regex(/^[a-f0-9]{64}$/),ref=z.string().min(1).max(200);
    const parsed=z.object({version:z.literal(1),tenantId:ref,registryId:ref,policyId:ref,revision:z.number().int().positive().safe(),policyHash:hash,
      sourceId:ref,sourceHash:hash,bindingHash:hash,snapshotHash:hash,digest:hash}).strict().safeParse(row.data);
    if(!parsed.success)return null;const {digest,...body}=parsed.data;
    if(policyHash(body)!==digest||body.tenantId!==trigger.tenantId||body.registryId!==trigger.registryIds[0]||body.policyId!==candidate.policyId||
      body.revision!==selected.revision||body.policyHash!==selected.policyHash||body.sourceId!==exact.reference.id||body.sourceHash!==exact.reference.hash||
      body.snapshotHash!==policyHash(retained)||policyHash(retained.candidates)!==policyHash(current.candidates)||
      policyHash(retained.pinnedCases)!==policyHash(current.pinnedCases))return null;
    if(retained.caseHash!==current.caseHash&&(!pinned[0]||!await this.validGenericCaseProgression(tx,trigger,candidate.policyId,pinned[0].caseId,selected.revision,retained.caseHash,current.caseHash)))return null;
    const bindingRow=await this.records.findOne({...scope,kind:CATALOG_EVENT_BINDING_KIND,key:exact.reference.id}).session(tx.session).lean().exec();
    const binding=CatalogEventBindingSchema.safeParse(bindingRow?.data);if(!binding.success)return null;
    const {digest:bindingDigest,...bindingBody}=binding.data;
    if(bindingDigest!==body.bindingHash||ruleEpisodeHash(bindingBody)!==bindingDigest||binding.data.sourceFactId!==exact.reference.id||
      binding.data.sourceFactHash!==exact.reference.hash||binding.data.tenantId!==trigger.tenantId||binding.data.registryId!==trigger.registryIds[0])return null;
    const policyRow=await this.records.findOne({tenantId:trigger.tenantId,policyId:candidate.policyId,kind:'revision',key:String(selected.revision)}).session(tx.session).lean().exec();
    const policy=ResponsePolicyV2Schema.safeParse(policyRow?.data);
    if(!policy.success||!this.allowsGenericPolicy(policy.data)||policyHash(policy.data)!==body.policyHash||policy.data.location.kind!=='camera'||
      policy.data.location.siteId!==binding.data.siteId||policy.data.selectors.some(selector=>selector.kind==='alert_type'&&selector.sourceId===binding.data.catalogKey))return null;
    const types=await this.connection.model<AlertTypeEntity>(AlertTypeEntity.name).find({tenantId:trigger.tenantId,key:binding.data.catalogKey}).limit(1001).session(tx.session).lean().exec();
    const chosen=selectUniqueCatalogType(types,trigger.tenantId,binding.data.catalogKey,binding.data.selectionContext);
    if(!chosen||chosen.schedule||typeSemanticRevision(chosen)!==binding.data.catalogSemanticRevision)return null;
    try{await new GenericCameraScopeProjection(this.connection).usePolicyInSession(tx.session,trigger.tenantId,binding.data.registryId,policy.data.location.siteId,policy.data.location.revision);}catch{return null;}
    const reasons=sources.map(({fact})=>({id:fact.id,sourceActionable:fact}));
    const identity={version:1,tenantId:trigger.tenantId,causalActionId:trigger.causalActionId,snapshotHash:policyHash(retained),receiptHash:policyHash(completion),
      dispositionHash:digest,reasonDigest:reasonDigest(reasons)};
    if(seal)await tx.append(GENERIC_SOURCE_CUT_KIND,'original',identity);else if(policyHash(await tx.get(GENERIC_SOURCE_CUT_KIND,'original'))!==policyHash(identity))return null;
    const ownerRef=`i3-generic-source-cut:${policyHash(identity)}`;
    return ClosedOccurrenceSchema.parse({version:1,trigger,authorityRef:ownerRef,validUntil:now+5000,
      reasonCut:{ownerRef,version:1,through:completion.sourceRevision,expectedCount:reasons.length,reasonDigest:identity.reasonDigest},reasons});
  }

  /** Only exact, receipted writes to the already-pinned case may advance a delayed SOURCE cut. */
  private async validGenericCaseProgression(tx:NotificationTransaction,trigger:Trigger,policyId:string,caseId:string,revision:number,from:string,to:string){
    const rows=await this.records.find({tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId),kind:'i3.generic-case-write-set',
      'data.policyId':policyId,'data.registryId':trigger.registryIds[0],'data.revision':revision}).limit(129).session(tx.session).lean().exec();
    if(rows.length>128)return false;let cursor=from,lastCaseHash:string|undefined;const seen=new Set<string>();
    while(cursor!==to){
      const next=rows.filter(row=>row.data?.beforeCaseSetHash===cursor&&!seen.has(row.key));if(next.length!==1)return false;
      const parsed=GenericCaseWriteSetSchema.safeParse(next[0].data);if(!parsed.success)return false;const link=parsed.data;
      if(next[0].key!==policyHash([link.eventRef,policyId])||link.tenantId!==trigger.tenantId||link.registryId!==trigger.registryIds[0]||
        link.policyId!==policyId||link.caseId!==caseId||link.revision!==revision||lastCaseHash!==undefined&&link.beforeCaseHash!==lastCaseHash)return false;
      const receipt=await this.records.findOne({tenantId:trigger.tenantId,policyId,kind:'v2.event-receipt',key:policyHash([link.eventRef])}).session(tx.session).lean().exec();
      if(receipt?.data?.caseId!==caseId||receipt.data.revision!==revision||receipt.data.factId!==link.eventRef||receipt.data.payloadHash!==link.eventHash)return false;
      seen.add(next[0].key);if(seen.size>128)return false;cursor=link.afterCaseSetHash;lastCaseHash=link.afterCaseHash;
    }
    const row=await this.records.findOne({tenantId:trigger.tenantId,policyId,kind:'case',key:caseId}).session(tx.session).lean().exec();
    return !!row&&lastCaseHash===policyHash(row.data);
  }

  private async genericWriteSet(tx:NotificationTransaction,trigger:Trigger,policyId:string,caseId:string,revision:number,eventRef:string,eventHash:string,
    snapshot:ReturnType<typeof PolicyCandidateSnapshotSchema.parse>){
    const row=await this.records.findOne({tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId),kind:'i3.generic-case-write-set',
      key:policyHash([eventRef,policyId])}).session(tx.session).lean().exec();
    const parsed=GenericCaseWriteSetSchema.safeParse(row?.data);if(!parsed.success)return false;const value=parsed.data;
    return value.tenantId===trigger.tenantId&&value.registryId===trigger.registryIds[0]&&value.policyId===policyId&&value.caseId===caseId&&value.revision===revision&&
      value.eventRef===eventRef&&value.eventHash===eventHash&&value.beforeSnapshotHash===policyHash(snapshot);
  }
}
