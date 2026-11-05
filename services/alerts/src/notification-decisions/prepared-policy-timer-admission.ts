import {Injectable,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {Connection,Model} from 'mongoose';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {PreparedPolicyTimer} from './prepared-policy-timer';
import {NotificationRuntime} from './notification-runtime';

/** Internal owner admission only. It never creates an index or backfills old cases. */
@Injectable()
export class PreparedPolicyTimerAdmission implements OnModuleInit,OnModuleDestroy{
  private readonly rows:Model<ResponsePolicyRecord>;private readonly timer:PreparedPolicyTimer;private poller?:AdaptivePoller;
  constructor(@InjectConnection() connection:Connection,runtime:NotificationRuntime,operation:PreparedPolicyOperation){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
    // This timer is not separately registered as a provider: there is exactly one poller.
    this.timer=new PreparedPolicyTimer(connection,runtime,operation,runtime.nativeTimerEvidenceOwner(),runtime.resolutionExecutionCapability());
  }
  async runOnce(){
    try{
      const indexes=await this.rows.collection.indexes();
      if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&
        JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)))return {status:'held' as const,reason:'timer_pending_index_unavailable' as const};
      // The page rechecks the index and each evaluation rechecks/fences the exact
      // current due case, native proof and active SOURCE lineage in its transaction.
      return {status:'processed' as const,hasMore:await this.timer.page()};
    }catch{return {status:'held' as const,reason:'timer_owner_unavailable' as const};}
  }
  onModuleInit(){this.poller=startAdaptivePoller({activeIntervalMs:3000,maxIdleIntervalMs:30000},async()=>{
    const result=await this.runOnce();return result.status==='processed'&&result.hasMore;
  });}
  onModuleDestroy(){this.poller?.stop();this.poller=undefined;this.timer.onModuleDestroy();}
}
