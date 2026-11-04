import {createHash} from 'node:crypto';
import {ServiceUnavailableException} from '@nestjs/common';
import type {Connection,Model} from 'mongoose';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {ConfiguredPolicyDecision} from './configured-policy-decision';

const canonical=(value:unknown):string=>Array.isArray(value)?`[${value.map(canonical).join(',')}]`:value&&typeof value==='object'?
  `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`:JSON.stringify(value)??'null';
const digest=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex');
type Item={tenantId:string;policyId:string;key:string};
/** Retains exact enrolled decisions in bounded pages. A retained decision is not a policy result. */
export class ConfiguredPolicyRecovery {
  private readonly rows:Model<any>;
  constructor(private readonly connection:Connection,private readonly decisions:ConfiguredPolicyDecision){this.rows=connection.model(RESPONSE_POLICY_MODEL);}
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
      !receipt.data.completions.length||index>=receipt.data.completions.length)return 'held' as const;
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
        const update=finished?{$set:{'data.status':'held','data.nextIndex':nextIndex,'data.sawUnknown':sawUnknown,
          'data.reason':sawUnknown?'configured_rule_result_unknown':'capture_coverage_and_clock_authority_unavailable'},$unset:{'data.nextAttemptAt':1}}:
          {$set:{'data.nextIndex':nextIndex,'data.sawUnknown':sawUnknown,'data.nextAttemptAt':Date.now()+1000}};
        const changed=await this.rows.updateOne({_id:current._id,'data.status':'pending','data.nextIndex':index,'data.sawUnknown':unknown},update,{session}).exec();
        if(changed.matchedCount!==1)throw new ServiceUnavailableException('configured_policy_progress_conflict');
        return finished?'held' as const:'advanced' as const;
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return result??'held';
    }finally{await session.endSession();}
  }
}
