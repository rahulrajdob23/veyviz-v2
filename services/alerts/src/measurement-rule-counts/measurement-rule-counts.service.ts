import {ServiceUnavailableException,ConflictException} from '@nestjs/common';
import {RuleMilestoneReceiptV1Schema,type RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {CountIntakeProofSchema,CountScopeSchema,EffectPageSchema,PolicyChildReceiptSchema,countScope,scopeKey,sequenceKey,ownerHash,
  verifiedMilestone,verifyDecision,materializerInputs,type CountStore,type CountAuthority,type CountEffectOwner,type CountMaterializer,type CountPolicyChild,
  type CountScope,type CountTransaction,type IntakeRow,type CountHead,type CountProgress,type PolicyProgress} from './measurement-rule-counts.contract';

const emptyHead=():CountHead=>({highestReceived:0,receivedThrough:0,appliedThrough:0,countMilestoneThrough:0,policyThrough:0,decisionThrough:0,qualifyingThrough:0});
const unavailable=(reason:string)=>new ServiceUnavailableException(reason);
/** Internal coordinator only. Root owns the single authenticated message handler and its genuine ports. */
export class MeasurementRuleCountsService{
  constructor(private readonly store:CountStore,private readonly authority?:CountAuthority,private readonly effects?:CountEffectOwner,
    private readonly materializer?:CountMaterializer,private readonly policy?:CountPolicyChild){}

  async accept(raw:unknown,context:unknown,now=Date.now()){
    const milestone=verifiedMilestone(raw),scope=countScope(milestone);
    if(!this.authority)throw unavailable('count_intake_authority_unavailable');
    let sourceProof:unknown;
    try{sourceProof=await this.authority.verify(milestone,context);}catch{throw unavailable('count_intake_authority_unavailable');}
    const parsedProof=CountIntakeProofSchema.safeParse(sourceProof);
    if(!parsedProof.success)throw unavailable('count_intake_authority_unavailable');
    const proof=parsedProof.data;
    if(ownerHash(countScope(proof))!==ownerHash(scope)||proof.milestoneId!==milestone.milestoneId||proof.payloadHash!==milestone.payloadHash||proof.validUntil<=now)
      throw unavailable('count_intake_authority_unavailable');
    let duplicate=false;
    try{
      const commit=()=>this.transaction(scope,async tx=>{
        if(!tx.session||!await this.authority!.assertInSession(tx,proof))throw unavailable('count_intake_current_authority_unavailable');
        const existing=await tx.get<IntakeRow>('milestone_input',milestone.milestoneId);
        if(existing){this.sameInput(existing,milestone);duplicate=true;return;}
        const position=await tx.get<{id:string;hash:string}>('milestone_input',sequenceKey(milestone.operationSequence));
        if(position&&(position.id!==milestone.milestoneId||position.hash!==milestone.payloadHash))throw new ConflictException('count_milestone_sequence_conflict');
        if(milestone.operationSequence===1&&milestone.kind!=='opened')throw new ConflictException('count_opening_boundary_unavailable');
        await tx.append('milestone_input',milestone.milestoneId,{milestone,hash:milestone.payloadHash});
        await tx.append('milestone_input',sequenceKey(milestone.operationSequence),{id:milestone.milestoneId,hash:milestone.payloadHash});
        await tx.append('count_progress',milestone.milestoneId,{status:'pending',decisionThrough:0} satisfies CountProgress);
        await tx.append('policy_dispatch',milestone.milestoneId,{status:'pending'} satisfies PolicyProgress);
        const head=await tx.get<CountHead>('count_progress','head')??emptyHead();
        await tx.put('count_progress','head',{...head,highestReceived:Math.max(head.highestReceived,milestone.operationSequence)});
        await this.advance(tx,scope);
      });
      if(this.authority.withCurrent)await this.authority.withCurrent(proof,commit);else await commit();
    }catch(error){
      if(error instanceof ConflictException||error instanceof ServiceUnavailableException)throw error;
      // A lost commit reply is decided only by fresh exact input + both-obligation readback below.
    }
    return this.receipt(scope,milestone,duplicate);
  }

  /** Bounded explicit recovery port; root schedules current authorized source scopes, never an unbounded tenant scan. */
  async reconcile(rawScope:unknown){
    const scope=CountScopeSchema.parse(rawScope);
    await this.transaction(scope,tx=>this.advance(tx,scope));
    const next=await this.transaction(scope,async tx=>{
      const head=await tx.get<CountHead>('count_progress','head')??emptyHead();
      const read=async(position:number)=>{
        if(position>head.receivedThrough)return undefined;
        const ref=await tx.get<{id:string}>('milestone_input',sequenceKey(position));
        const input=ref?await tx.get<IntakeRow>('milestone_input',ref.id):null;
        if(!input)throw unavailable('count_intake_reference_unavailable');
        this.sameInput(input,input.milestone);
        return input.milestone;
      };
      return {count:await read(head.countMilestoneThrough+1),policy:await read(head.policyThrough+1)};
    });
    if(!next.count&&!next.policy){if(this.policy?.reconcileOwned)try{await this.policy.reconcileOwned(scope);}catch{/* The owned obligation remains pending for recovery. */}
      return {status:'idle' as const};}
    // Independent children: policy coverage/transport cannot suppress verified count progress.
    if(next.count)await this.reconcileCount(scope,next.count);
    if(next.policy)await this.reconcilePolicy(scope,next.policy);
    if(this.policy?.reconcileOwned)try{await this.policy.reconcileOwned(scope);}catch{/* The owned obligation remains pending for recovery. */}
    await this.transaction(scope,tx=>this.advance(tx,scope));
    return this.receipt(scope,(next.count??next.policy)!,true);
  }

  private transaction<T>(scope:CountScope,work:(tx:CountTransaction)=>Promise<T>){return this.store.transaction(scope.tenantId,scopeKey(scope),work);}
  private sameInput(row:IntakeRow,milestone:RuleMilestoneV1){
    const parsed=verifiedMilestone(row.milestone);
    if(row.hash!==milestone.payloadHash||ownerHash(parsed)!==ownerHash(milestone))throw new ConflictException('count_milestone_identity_conflict');
  }
  private async advance(tx:CountTransaction,scope:CountScope){
    const head=await tx.get<CountHead>('count_progress','head')??emptyHead();
    for(let step=0;step<32;step++){
      const position=await tx.get<{id:string;hash:string}>('milestone_input',sequenceKey(head.receivedThrough+1));if(!position)break;
      const input=await tx.get<IntakeRow>('milestone_input',position.id);
      const counts=await tx.get<CountProgress>('count_progress',position.id),policy=await tx.get<PolicyProgress>('policy_dispatch',position.id);
      if(!input||input.hash!==position.hash||!counts||!policy)throw unavailable('count_intake_obligations_unavailable');
      this.sameInput(input,input.milestone);
      if(input.milestone.operationSequence!==head.receivedThrough+1)throw new ConflictException('count_milestone_order_conflict');
      if(head.receivedThrough===0)head.openingDecision=input.milestone.checkpoint.decisionThrough;
      head.receivedThrough++;
    }
    for(const child of ['count','policy'] as const){
      const field=child==='count'?'countMilestoneThrough':'policyThrough';
      for(let step=0;step<32&&head[field]<head.receivedThrough;step++){
        const ref=await tx.get<{id:string}>('milestone_input',sequenceKey(head[field]+1));if(!ref)break;
        const progress=await tx.get<{status:string}>(child==='count'?'count_progress':'policy_dispatch',ref.id);
        if(progress?.status!==(child==='count'?'complete':'owned'))break;
        head[field]++;
      }
    }
    head.appliedThrough=Math.min(head.countMilestoneThrough,head.policyThrough);
    const child=await tx.get<{pending?:boolean}>('policy_child','head');
    const childPending=child?.pending===true;
    await tx.put('count_progress','head',{...head,scope,status:head.appliedThrough<head.highestReceived||childPending?'pending':'complete',
      dueAt:Date.now()+(childPending&&head.appliedThrough>=head.highestReceived?30000:0)});return head;
  }
  private async receipt(scope:CountScope,milestone:RuleMilestoneV1,duplicate:boolean){
    // The supplied store's real Mongo transaction commits majority, including this exact readback fence.
    return this.transaction(scope,async tx=>{
      if(!tx.session)throw unavailable('count_primary_majority_readback_unavailable');
      const input=await tx.get<IntakeRow>('milestone_input',milestone.milestoneId);
      const count=await tx.get<CountProgress>('count_progress',milestone.milestoneId),policy=await tx.get<PolicyProgress>('policy_dispatch',milestone.milestoneId);
      if(!input||!count||!policy)throw unavailable('count_primary_commit_unconfirmed');
      this.sameInput(input,milestone);
      const head=await tx.get<CountHead>('count_progress','head')??emptyHead(),applied=head.appliedThrough>=milestone.operationSequence;
      return RuleMilestoneReceiptV1Schema.parse({data:{contractVersion:milestone.contractVersion,...scope,milestoneId:milestone.milestoneId,
        payloadHash:milestone.payloadHash,operationSequence:milestone.operationSequence,status:applied?(duplicate?'duplicate':'accepted'):'held',
        receivedThrough:head.receivedThrough,appliedThrough:head.appliedThrough,
        ...(!applied?{reason:head.receivedThrough<milestone.operationSequence?'predecessor_pending':count.reason??policy.reason??'child_obligations_pending'}:{})}});
    });
  }
  private async reason(scope:CountScope,id:string,kind:'count_progress'|'policy_dispatch',reason:string){
    await this.transaction(scope,async tx=>{const row=await tx.get<Record<string,unknown>>(kind,id);if(row&&row.status!=='complete'&&row.status!=='owned')await tx.put(kind,id,{...row,reason});});
  }
  private async reconcileCount(scope:CountScope,milestone:RuleMilestoneV1){
    if(!this.effects||!this.materializer){await this.reason(scope,milestone.milestoneId,'count_progress','count_effect_owner_or_materializer_unavailable');return;}
    const before=await this.transaction(scope,async tx=>({head:await tx.get<CountHead>('count_progress','head')??emptyHead(),
      progress:await tx.get<CountProgress>('count_progress',milestone.milestoneId)}));
    if(before.progress?.status==='complete')return;
    try{
      if(before.head.openingDecision===undefined)throw new Error('count_original_opening_unavailable');
      const afterDecision=before.head.firstDecision===undefined?before.head.openingDecision-1:before.head.decisionThrough;
      const cp=milestone.checkpoint,page=EffectPageSchema.parse(await this.effects.page({...scope,throughDecision:cp.decisionThrough,
        episodeFirstDecision:before.head.openingDecision,afterDecision,limit:20,anchorHash:cp.payloadHash,countCutId:cp.counts.countCutId,
        ...(before.progress?.snapshotToken?{snapshotToken:before.progress.snapshotToken}:{})}));
      if(Buffer.byteLength(JSON.stringify(page))>512*1024||ownerHash(countScope(page))!==ownerHash(scope)||page.anchorHash!==cp.payloadHash||
        page.episodeFirstDecision!==before.head.openingDecision||page.throughDecision!==cp.decisionThrough||page.afterDecision!==afterDecision||page.countCutId!==cp.counts.countCutId||
        page.countCutDigest!==cp.counts.countCutDigest||page.qualifyingDecisionThrough!==cp.counts.qualifyingDecisionThrough||
        (before.progress?.snapshotToken!==undefined&&page.snapshotToken!==before.progress.snapshotToken))throw new Error('count_page_anchor_conflict');
      const verified=page.items.map(item=>verifyDecision(item,scope));
      let sequence=afterDecision;
      for(const item of verified)if(item.decisionSequence!==++sequence||sequence>cp.decisionThrough)throw new Error('count_page_gap');
      if(sequence===cp.decisionThrough&&verified.length&&ownerHash(verified[verified.length-1].checkpoint)!==ownerHash(cp))throw new Error('count_page_terminal_anchor_conflict');
      if(!verified.length&&before.head.lastDecisionHash!==cp.payloadHash)throw new Error('count_page_terminal_anchor_unavailable');
      if((page.next===null)!==(sequence===cp.decisionThrough)||page.next!==null&&page.next!==sequence||
        (page.quality.status==='complete')!==(page.next===null)||(!verified.length&&sequence<cp.decisionThrough))throw new Error('count_page_incomplete');
      const materialProof=this.authority?.verifyMaterialization?CountIntakeProofSchema.parse(await this.authority.verifyMaterialization(milestone)):undefined;
      if(materialProof&&(ownerHash(countScope(materialProof))!==ownerHash(scope)||materialProof.milestoneId!==milestone.milestoneId||
        materialProof.payloadHash!==milestone.payloadHash||materialProof.validUntil<=Date.now()||!this.authority?.withCurrent))throw unavailable('count_materialization_authority_unavailable');
      const commit=()=>this.transaction(scope,async tx=>{
        if(!tx.session)throw unavailable('count_materialization_session_unavailable');
        if(materialProof&&!await this.authority!.assertInSession(tx,materialProof))throw unavailable('count_materialization_authority_unavailable');
        const head=await tx.get<CountHead>('count_progress','head')??emptyHead();
        if(head.decisionThrough!==before.head.decisionThrough||head.qualifyingThrough!==before.head.qualifyingThrough)return;
        const progress=await tx.get<CountProgress>('count_progress',milestone.milestoneId);if(progress?.status==='complete')return;
        const qualified=head.qualifyingThrough+verified.filter(item=>item.qualifying).length;
        if(qualified>cp.counts.qualifyingDecisionThrough||page.next===null&&qualified!==cp.counts.qualifyingDecisionThrough)throw new Error('count_membership_cardinality_conflict');
        for(const item of verified){
          const receipts=[];
          for(const effect of materializerInputs(item)){
            const result=await this.materializer!.applyInSession(effect,tx.session);
            if(result.effectHash!==effect.effect.effectHash||item.qualifying&&result.detectionId!==effect.effect.detectionId)throw new Error('count_materialization_receipt_conflict');
            receipts.push({effectHash:result.effectHash,detectionId:result.detectionId??null,incidentId:result.incidentId??null});
          }
          await tx.append('count_progress',`decision:${item.decisionId}`,{decisionHash:item.checkpoint.payloadHash,bundleHash:item.originalEffects.bundleHash,
            effects:receipts,detectionId:receipts.find(receipt=>receipt.detectionId)?.detectionId??null,qualifying:item.qualifying,queueDecisionState:item.queueDecisionState,
            predicateIndexes:item.checkpoint.predicates.filter(predicate=>predicate.result==='true').map(predicate=>predicate.index),
            sourceRefs:item.checkpoint.sources.map(source=>({eventId:source.eventId,payloadHash:source.payloadHash,measurementBindingId:source.measurementBindingId}))});
        }
        await tx.put('count_progress','head',{...head,firstDecision:page.episodeFirstDecision,decisionThrough:sequence,qualifyingThrough:qualified,
          lastDecisionHash:verified.at(-1)?.checkpoint.payloadHash??head.lastDecisionHash});
        await tx.put('count_progress',milestone.milestoneId,{status:page.next===null?'complete':'pending',decisionThrough:sequence,snapshotToken:page.snapshotToken} satisfies CountProgress);
      });
      if(materialProof)await this.authority!.withCurrent!(materialProof,commit);else await commit();
    }catch{await this.reason(scope,milestone.milestoneId,'count_progress','count_effect_readback_or_commit_unconfirmed');}
  }
  private async reconcilePolicy(scope:CountScope,milestone:RuleMilestoneV1){
    if(!this.policy){await this.reason(scope,milestone.milestoneId,'policy_dispatch','count_policy_child_unavailable');return;}
    const progress=await this.transaction(scope,tx=>tx.get<PolicyProgress>('policy_dispatch',milestone.milestoneId));if(progress?.status==='owned')return;
    try{
      const receipt=PolicyChildReceiptSchema.parse(await this.policy.acceptCommitted({scope,milestone,intakeId:milestone.milestoneId,intakeHash:milestone.payloadHash}));
      if(ownerHash(countScope(receipt))!==ownerHash(scope)||receipt.intakeId!==milestone.milestoneId||receipt.intakeHash!==milestone.payloadHash)throw new Error('policy_child_receipt_conflict');
      await this.transaction(scope,async tx=>{await tx.put('policy_dispatch',milestone.milestoneId,{status:'owned',receiptId:receipt.receiptId} satisfies PolicyProgress);});
    }catch{await this.reason(scope,milestone.milestoneId,'policy_dispatch','count_policy_child_commit_unconfirmed');}
  }
}
