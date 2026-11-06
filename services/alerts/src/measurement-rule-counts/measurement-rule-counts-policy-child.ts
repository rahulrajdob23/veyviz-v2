import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection,Model} from 'mongoose';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import type {PredicateCountTrigger} from './predicate-count-trigger';
import {ConfiguredPolicyRecovery} from '../notification-decisions/configured-policy-recovery';
import {countScope,scopeKey,sequenceKey,ownerHash,verifiedMilestone,PolicyChildReceiptSchema,
  type CountHead,type CountPolicyChild,type CountScope,type CountStore,type IntakeRow} from './measurement-rule-counts.contract';
import type {RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';

const unavailable=()=>new ServiceUnavailableException('count_policy_child_unavailable');
type Owned={version:1;scope:CountScope;milestone:RuleMilestoneV1;intakeHash:string;receiptId:string};
/** Owns the existing durable policy obligation. Ownership is not a policy result or SOURCE. */
export class MeasurementRuleCountsPolicyChild implements CountPolicyChild{
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(private readonly connection:Connection,private readonly store:CountStore,private readonly recovery:ConfiguredPolicyRecovery,private readonly predicate?:PredicateCountTrigger){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  }
  async acceptCommitted(input:{intakeId:string;intakeHash:string;scope:CountScope;milestone:RuleMilestoneV1}){
    const milestone=verifiedMilestone(input.milestone),scope=countScope(input.scope);
    if(ownerHash(countScope(milestone))!==ownerHash(scope)||input.intakeId!==milestone.milestoneId||input.intakeHash!==milestone.payloadHash)throw unavailable();
    const receiptId=`count-policy-child:${ownerHash([scope,milestone.milestoneId,milestone.payloadHash])}`;
    const value:Owned={version:1,scope,milestone,intakeHash:input.intakeHash,receiptId};
    await this.store.transaction(scope.tenantId,scopeKey(scope),async tx=>{
      if(!tx.session)throw unavailable();
      await touchActiveAlertsTenant(this.connection,tx.session,scope.tenantId);
      const retained=await tx.get<IntakeRow>('milestone_input',milestone.milestoneId);
      const position=await tx.get<{id:string;hash:string}>('milestone_input',sequenceKey(milestone.operationSequence));
      const pending=await tx.get<{status:string}>('policy_dispatch',milestone.milestoneId);
      const countHead=await tx.get<CountHead>('count_progress','head');
      if(!retained||retained.hash!==input.intakeHash||ownerHash(retained.milestone)!==ownerHash(milestone)||
        position?.id!==milestone.milestoneId||position.hash!==input.intakeHash||!pending||!['pending','owned'].includes(pending.status)||
        !countHead||countHead.receivedThrough<milestone.operationSequence)throw unavailable();
      const old=await tx.get<Owned>('policy_child',milestone.milestoneId);
      if(old){if(ownerHash(old)!==ownerHash(value))throw unavailable();return;}
      const head=await tx.get<{through:number;lastHash:string}>('policy_child','head');
      if((head?.through??0)!==milestone.previousOperationSequence||milestone.operationSequence!==milestone.previousOperationSequence+1||
        milestone.operationSequence===1&&milestone.kind!=='opened')throw unavailable();
      if(head){const previous=await tx.get<{id:string;hash:string}>('policy_child',sequenceKey(head.through));
        const owned=previous&&await tx.get<Owned>('policy_child',previous.id);
        if(!previous||previous.hash!==head.lastHash||!owned||owned.intakeHash!==head.lastHash||owned.milestone.operationSequence!==head.through)throw unavailable();}
      await tx.append('policy_child',milestone.milestoneId,value);
      await tx.append('policy_child',sequenceKey(milestone.operationSequence),{id:milestone.milestoneId,hash:milestone.payloadHash});
      await tx.put('policy_child','head',{through:milestone.operationSequence,lastHash:milestone.payloadHash,pending:true});
    });
    return PolicyChildReceiptSchema.parse({version:1,...scope,intakeId:input.intakeId,intakeHash:input.intakeHash,owned:true,receiptId});
  }
  async reconcileOwned(scope:CountScope){
    const opening=await this.reconcileOpening(scope);
    if(this.predicate)await this.predicate.reconcile(scope);
    return opening;
  }
  /** Resume only the retained opening through the actual joined configured recovery owner. */
  async reconcileOpening(raw:CountScope){
    const scope=countScope(raw),opening=await this.store.transaction(scope.tenantId,scopeKey(scope),async tx=>{
      const sequence=await tx.get<{id:string;hash:string}>('policy_child',sequenceKey(1));
      const value=sequence&&await tx.get<Owned>('policy_child',sequence.id);
      if(!value||ownerHash(value.scope)!==ownerHash(scope)||value.intakeHash!==sequence?.hash||
        value.milestone.kind!=='opened'||value.milestone.operationSequence!==1||verifiedMilestone(value.milestone).payloadHash!==value.intakeHash)throw unavailable();
      return value.milestone;
    });
    const matches=await this.rows.find({tenantId:scope.tenantId,kind:'i4.configured-effect-pending','data.status':'joined',
      'data.candidate.registryId':scope.registryId,'data.candidate.ruleId':scope.ruleId,
      'data.candidate.operation':'open','data.candidate.decisionId':opening.checkpoint.checkpointId}).limit(2).readConcern('majority').maxTimeMS(3000).lean().exec();
    if(matches.length!==1)return {status:'held' as const,reason:'original_source_join_unavailable'};
    const item=matches[0];
    if(typeof item.policyId!=='string'||typeof item.key!=='string'||!opening.checkpoint.sources.some(source=>source.eventId===item.data?.candidate?.sourceEventId))
      return {status:'held' as const,reason:'original_source_join_unavailable'};
    // Recovery rechecks retained receipt, manifest, SOURCE, current work and policy in its actual transaction.
    const status=await this.recovery.reconcile({tenantId:scope.tenantId,policyId:item.policyId,key:item.key});
    return {status};
  }
}
