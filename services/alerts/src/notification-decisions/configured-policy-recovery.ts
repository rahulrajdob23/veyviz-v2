import type {ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {createHash} from 'node:crypto';
import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection,Model} from 'mongoose';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {ConfiguredPolicyDecision} from './configured-policy-decision';
import {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {sourceControlPolicyId} from './source-owner/notification-source-owner.contract';

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
type Item={tenantId:string;policyId:string;key:string};
/** Retains exact enrolled decisions in bounded pages. A retained decision is not a policy result. */
export class ConfiguredPolicyRecovery {
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(private readonly connection:Connection,private readonly decisions:ConfiguredPolicyDecision,private readonly policies:PreparedPolicyMilestone){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  async reconcile(item:Item){
    const key={...item,kind:'i4.configured-policy-pending'};
    const pending=await this.rows.findOne(key).readConcern('majority').lean().exec();
    const join=pending?.data?.join,index=pending?.data?.nextIndex,unknown=pending?.data?.sawUnknown;
    if(!pending||pending.data.status!=='pending'||!join||typeof join.actionId!=='string'||typeof join.receiptHash!=='string'||
      typeof join.sourceCausalActionId!=='string'||!Number.isSafeInteger(index)||index<0||typeof unknown!=='boolean')return 'held' as const;
    // The joined candidate retains the exact registry; it is never accepted from an arbitrary browser or queue payload.
    const joined=await this.rows.findOne({...item,kind:'i4.configured-effect-pending','data.status':'joined'}).readConcern('majority').lean().exec();
    if(!joined||canonical(joined.data?.join)!==canonical(join)||typeof joined.data?.candidate?.registryId!=='string')return 'held' as const;
    const registryId=joined.data.candidate.registryId;
    const intakePolicy=`i4-configured-intake:${digest([item.tenantId,registryId,join.actionId])}`;
    const intake=await this.rows.findOne({tenantId:item.tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).readConcern('majority').lean().exec();
    const receipt=ConfiguredActionReceiptSchema.safeParse(intake?.data?.receipt);
    if(!receipt.success||receipt.data.tenantId!==item.tenantId||receipt.data.registryId!==registryId||receipt.data.actionId!==join.actionId||receipt.data.receiptHash!==join.receiptHash||
      !receipt.data.completions.length||index>receipt.data.completions.length)return 'held' as const;
    if(index===receipt.data.completions.length){
      const policyIndex=pending.data.policyIndex,retryCount=pending.data.retryCount??0;
      if(!Number.isSafeInteger(retryCount)||retryCount<0||retryCount>=6||!Number.isSafeInteger(policyIndex)||policyIndex<0)return 'held' as const;
      const snapshotKey={tenantId:item.tenantId,policyId:sourceControlPolicyId(item.tenantId),kind:'i4.policy-candidates',key:join.sourceCausalActionId};
      const beforeSnapshot=await this.rows.findOne(snapshotKey).readConcern('majority').lean().exec();
      const policyIds=await this.policies.policyIds(item.tenantId,registryId,join.sourceCausalActionId);
      if(policyIndex>policyIds.length)return 'held' as const;
      if(policyIndex<policyIds.length){
        const decisionId=joined.data.candidate.decisionId;
        if(typeof decisionId!=='string'||!receipt.data.completions.some(value=>value.decisionId===decisionId&&value.result==='true'))return 'held' as const;
        await this.policies.run(receipt.data,decisionId,{policyId:item.policyId,key:item.key,causalActionId:join.sourceCausalActionId},policyIds[policyIndex]);
      }
      const session=await this.connection.startSession();try{
        const result=await session.withTransaction(async()=>{
          await touchActiveAlertsTenant(this.connection,session,item.tenantId);
          const current=await this.rows.findOne(key).session(session).lean().exec();
          if(!current||current.data?.status!=='pending'||current.data.nextIndex!==index||current.data.policyIndex!==policyIndex||
            current.data.sawUnknown!==unknown||(current.data.retryCount??0)!==retryCount||canonical(current.data.join)!==canonical(join))return 'held' as const;
          const saved=await this.rows.findOne({tenantId:item.tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).session(session).lean().exec();
          if(canonical(saved?.data?.receipt)!==canonical(receipt.data))return 'held' as const;
          const snapshot=await this.rows.findOne(snapshotKey).session(session).lean().exec();
          const parsedSnapshot=PolicyCandidateSnapshotSchema.safeParse(snapshot?.data);
          if(canonical(snapshot?.data)!==canonical(beforeSnapshot?.data)||!parsedSnapshot.success||parsedSnapshot.data.tenantId!==item.tenantId||parsedSnapshot.data.registryId!==registryId||
            canonical([...new Set([...parsedSnapshot.data.candidates.map(value=>value.policyId),...parsedSnapshot.data.pinnedCases.map(value=>value.policyId)])].sort())!==canonical(policyIds))
            throw new ServiceUnavailableException('prepared_policy_manifest_changed');
          const nextPolicy=policyIndex+Number(policyIndex<policyIds.length),finished=nextPolicy===policyIds.length;
          // Six completed held passes at most; parking is not a successful policy result.
          // A future owned admission must create or explicitly requeue a new obligation.
          const nextRetry=retryCount+Number(policyIds.length>0),delay=Math.min(900000,30000*2**Math.max(0,nextRetry-1));
          const reason=unknown?'configured_rule_result_unknown':policyIds.length?'capture_coverage_and_clock_authority_unavailable':'prepared_policy_candidates_empty';
          const update=finished?(!policyIds.length||nextRetry===6?{$set:{'data.status':'held','data.policyIndex':0,'data.retryCount':nextRetry,'data.reason':reason},
            $unset:{'data.nextAttemptAt':1}}:{$set:{'data.status':'pending','data.policyIndex':0,'data.retryCount':nextRetry,
            'data.reason':reason,'data.nextAttemptAt':Date.now()+delay}}):{$set:{'data.policyIndex':nextPolicy,'data.nextAttemptAt':Date.now()+1000}};
          const changed=await this.rows.updateOne({_id:current._id,'data.status':'pending','data.policyIndex':policyIndex},update,{session}).exec();
          if(changed.matchedCount!==1)throw new ServiceUnavailableException('configured_policy_progress_conflict');
          return 'advanced' as const;
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        return result??'held';
      }finally{await session.endSession();}
    }
    const completion=receipt.data.completions[index];
    await this.decisions.retain(receipt.data,completion.decisionId,{policyId:item.policyId,key:item.key,causalActionId:join.sourceCausalActionId});
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,item.tenantId);
        const current=await this.rows.findOne(key).session(session).lean().exec();
        if(!current||current.data?.status!=='pending'||current.data.nextIndex!==index||current.data.sawUnknown!==unknown||canonical(current.data.join)!==canonical(join))return 'held' as const;
        const saved=await this.rows.findOne({tenantId:item.tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).session(session).lean().exec();
        if(canonical(saved?.data?.receipt)!==canonical(receipt.data))return 'held' as const;
        const sawUnknown=unknown||completion.result==='unknown',nextIndex=index+1,finished=nextIndex===receipt.data.completions.length;
        const update={$set:{'data.nextIndex':nextIndex,'data.sawUnknown':sawUnknown,'data.nextAttemptAt':Date.now()+1000,
          ...(finished?{'data.policyIndex':0}:{})}};
        const changed=await this.rows.updateOne({_id:current._id,'data.status':'pending','data.nextIndex':index,'data.sawUnknown':unknown},update,{session}).exec();
        if(changed.matchedCount!==1)throw new ServiceUnavailableException('configured_policy_progress_conflict');
        return 'advanced' as const;
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result??'held';
    }finally{await session.endSession();}
  }
}
