import type {Connection,ClientSession,Model} from 'mongoose';
import {RESPONSE_POLICY_MODEL} from '../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {occurrencePolicyId,type NotificationStore,type NotificationTransaction,type RoutingHead,type NotificationDecision} from './notification-decisions.contract';

type Row={tenantId:string;policyId:string;kind:string;key:string;data:unknown;fence?:number};
/** Uses the one actual registered Alerts owner record model; no new schema, collection or TTL. */
export class MongoNotificationDecisionStore implements NotificationStore{
  private readonly model:Model<Row>;
  constructor(private readonly connection:Connection){
    if(!connection.models[RESPONSE_POLICY_MODEL])throw new Error('notification_owner_model_unavailable');
    this.model=connection.model<Row>(RESPONSE_POLICY_MODEL);
  }
  async transaction<T>(tenantId:string,id:string,work:(tx:NotificationTransaction)=>Promise<T>):Promise<T>{
    for(let attempt=0;attempt<3;attempt++){
      const session=await this.connection.startSession();
      try{
        const result=await session.withTransaction(async()=>{
          const value=await this.inSession(tenantId,id,session,work);
          return {value,completedInTransaction:session.inTransaction()};
        },
          {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if(result===undefined)throw new Error('notification_transaction_unconfirmed');
        if(!result.completedInTransaction)throw new Error('notification_transaction_ended_by_callback');
        return result.value;
      }catch(error){if((error as {code?:number}).code!==11000||attempt===2)throw error;}
      finally{await session.endSession();}
    }
    throw new Error('notification_transaction_conflict');
  }
  async settleIfDispatched(tenantId:string,id:string,version:number){
    await this.transaction(tenantId,id,async tx=>{
      const head=await tx.get<RoutingHead>('i4.intent','head');
      if(!head||head.status!=='resolved'||head.version!==version)return;
      for(const key of head.decisionKeys){
        const decision=await tx.get<NotificationDecision>('i4.decision',key);
        if(!decision||!['queued','sending','submitted','delivered','read','retrying','test_only','failed','unknown','suppressed'].includes(decision.status)||
          (['queued','sending','submitted','delivered','read','retrying','test_only'].includes(decision.status)&&!decision.jobId))return;
      }
      // A concurrent new source fact changes version and shares this owner transaction fence.
      await this.model.updateOne({tenantId,policyId:occurrencePolicyId(id),kind:'i4.intent',key:'head','data.version':version,'data.status':'resolved'},
        {$unset:{'data.nextAttemptAt':1}},{session:tx.session}).exec();
    });
  }
  async inSession<T>(tenantId:string,id:string,session:ClientSession,work:(tx:NotificationTransaction)=>Promise<T>):Promise<T>{
    if(!session.inTransaction())throw new Error('notification_same_owner_session_required');
    const scope={tenantId,policyId:occurrencePolicyId(id)};
    // The actual driver operation rejects a foreign MongoClient session before any owner mutation.
    try{await this.model.findOne({...scope,kind:'i4.fence',key:'fence'}).select({_id:1}).session(session).maxTimeMS(3000).lean().exec();}
    catch{throw new Error('notification_same_owner_session_unavailable');}
    await touchActiveAlertsTenant(this.connection,session,tenantId);
    await this.model.updateOne({...scope,kind:'i4.fence',key:'fence'},{$inc:{fence:1},$setOnInsert:{data:{}}},{upsert:true,session}).exec();
    const kindKey=(kind:string)=>{if(!kind.startsWith('i4.'))throw new Error('notification_record_namespace_denied');return kind;};
    const tx:NotificationTransaction={session,get:async<T>(kind:string,key:string)=>{
      const row=await this.model.findOne({...scope,kind:kindKey(kind),key}).session(session).lean().exec();return row?row.data as T:null;
    },put:async(kind,key,data)=>{
      // New owner intents carry a durable due time; the partial index is separately admitted.
      const stored=kind==='i4.intent'&&key==='head'&&data&&typeof data==='object'&&!Array.isArray(data)?
        {...data,nextAttemptAt:Date.now()+30000}:data;
      if(Buffer.byteLength(JSON.stringify(stored))>512*1024)throw new Error('notification_record_bound_exceeded');
      await this.model.updateOne({...scope,kind:kindKey(kind),key},{$set:{data:stored}},{session,upsert:true,ignoreUndefined:true}).exec();
    },append:async(kind,key,data)=>{
      const old=await tx.get(kind,key);if(old!==null){if(ruleEpisodeHash(old)!==ruleEpisodeHash(data))throw new Error('notification_immutable_conflict');return;}
      await tx.put(kind,key,data);
    }};
    return work(tx);
  }
}
