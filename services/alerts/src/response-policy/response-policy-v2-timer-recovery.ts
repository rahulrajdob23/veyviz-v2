import {ServiceUnavailableException} from '@nestjs/common';
import {z} from 'zod';
import type {Connection,Model} from 'mongoose';
import {ref} from './response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {ResponsePolicyService} from './response-policy.service';

const time=z.number().int().nonnegative().safe();
const pending=z.object({version:z.literal(1),tenantId:ref,policyId:ref,caseId:ref,caseVersion:time,timerGeneration:time,
  attemptGeneration:time,status:z.literal('pending'),dueAt:time,nextAttemptAt:time}).strict();
const unavailable=()=>new ServiceUnavailableException('response_policy_v2_timer_unavailable');

/**
 * One existing durable timer obligation per invocation. The caller owns bounded scan
 * and backoff; unavailable evidence leaves the exact pending identity intact.
 */
export class ResponsePolicyV2TimerRecovery {
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(connection:Connection,private readonly service:ResponsePolicyService,private readonly clock:()=>number=Date.now){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  }
  async recover(tenantId:string,policyId:string,caseId:string){
    ref.parse(tenantId);ref.parse(policyId);ref.parse(caseId);
    const row=await this.rows.findOne({tenantId,policyId,kind:'i3.timer-due',key:caseId}).maxTimeMS(3000).lean().exec();
    if(!row)return {status:'missing' as const};
    const parsed=pending.safeParse(row.data);if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.policyId!==policyId||parsed.data.caseId!==caseId)throw unavailable();
    const due=parsed.data,now=this.clock();if(!Number.isSafeInteger(now)||now<0)throw unavailable();
    if(now<due.dueAt||now<due.nextAttemptAt)return {status:'not_due' as const};
    // advanceV2Case rereads the pinned policy, actual case version/generation/dueAt
    // and genuine evidence in its own fenced transaction; this read is not authority.
    return this.service.advanceV2Case(tenantId,policyId,caseId,{kind:'timer',expectedCaseVersion:due.caseVersion,
      timerGeneration:due.timerGeneration,dueAt:due.dueAt},now);
  }
}
