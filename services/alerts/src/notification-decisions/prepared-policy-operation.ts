import {Injectable,ServiceUnavailableException,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import {Types,type ClientSession,type Connection,type Model} from 'mongoose';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {RULE_ACTIONABLE_PIN_COMMANDS,RuleActionableOperationV1Schema,RuleActionableAcquireResultV1Schema,
  RuleActionableReleaseResultV1Schema,RuleActionableStatusResultV1Schema,ruleActionableOperationHash,
  ruleActionablePinHash,ruleActionableTerminalHash,type RuleActionableOperationV1,type RuleActionablePinV1,
  type RuleActionableTerminalV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {occurrenceId,occurrencePolicyId,TriggerSchema,decisionKey as deriveDecisionKey,type NotificationDecision,type RoutingHead} from './notification-decisions.contract';
import {DeliveryJobEntity} from '../models/delivery-job.model';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';

const unavailable=()=>new ServiceUnavailableException('prepared_policy_operation_unavailable');
type Retained={operation:RuleActionableOperationV1;state:'open'|'committed'|'aborted';terminal?:RuleActionableTerminalV1;releasePending?:boolean};

/** Durable owner operation; no provider, reason cut or current-policy authority is created here. */
@Injectable()
export class PreparedPolicyOperation implements OnModuleInit,OnModuleDestroy{
  private readonly records:Model<ResponsePolicyRecord>;private client?:ClientProxy;
  private readonly issued=new WeakMap<object,{operationHash:string;pinHash:string}>();
  private poller?:AdaptivePoller;private cursor:{time:number;id:string}|null=null;
  constructor(@InjectConnection() private readonly connection:Connection){this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private scope(operation:RuleActionableOperationV1){return {tenantId:operation.tenantId,policyId:sourceControlPolicyId(operation.tenantId),kind:'i4.actionable-operation',key:operation.operationId};}
  private checked(raw:unknown){const parsed=RuleActionableOperationV1Schema.parse(raw);if(ruleActionableOperationHash(parsed)!==parsed.inputHash)throw unavailable();return parsed;}
  private token(){const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();const value=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!value)throw unavailable();return value;}
  private owner(){return this.client??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});}
  private async attempt(session:ClientSession,operation:RuleActionableOperationV1,key:string){
    const id=`notification-occurrence:${ruleEpisodeHash([operation.tenantId,operation.sourceCausalActionId])}`;
    const scope={tenantId:operation.tenantId,policyId:occurrencePolicyId(id)};
    const headRow=await this.records.findOne({...scope,kind:'i4.intent',key:'head'}).session(session).maxTimeMS(3000).lean().exec();
    const head=headRow?.data as RoutingHead|undefined,trigger=TriggerSchema.safeParse(head?.trigger);
    if(!trigger.success||trigger.data.tenantId!==operation.tenantId||trigger.data.causalActionId!==operation.sourceCausalActionId||
      operation.heads.some(head=>!trigger.data.registryIds.includes(head.registryId))||
      occurrenceId(trigger.data)!==id||!Array.isArray(head?.decisionKeys)||!head.decisionKeys.includes(key))throw unavailable();
    const row=await this.records.findOne({...scope,kind:'i4.decision',key}).session(session).maxTimeMS(3000).lean().exec();
    const decision=row?.data as NotificationDecision|undefined;
    if(!decision||decision.tenantId!==operation.tenantId||decision.occurrenceId!==id||decision.key!==key||
      deriveDecisionKey(operation.tenantId,id,decision.recipientKey,decision.channel)!==key||
      operation.notificationAttemptHash!==ruleEpisodeHash(['i4-current-actionable',operation.tenantId,trigger.data.causalActionId,key]))throw unavailable();
    return decision;
  }
  private async transaction<T>(tenantId:string,work:(session:ClientSession)=>Promise<T>){
    const session=await this.connection.startSession();try{const result=await session.withTransaction(async()=>{
      await touchActiveAlertsTenant(this.connection,session,tenantId);return {value:await work(session),active:session.inTransaction()};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.active)throw unavailable();return result.value;
    }finally{await session.endSession();}
  }
  async enroll(raw:unknown,decisionKey:string){
    const operation=this.checked(raw),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.attempt(session,operation,decisionKey);
      const existing=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
      if(existing){if(ruleEpisodeHash(existing.data?.operation)!==ruleEpisodeHash(operation))throw unavailable();return existing.data.state;}
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});return 'open' as const;
    });
  }
  /** Never makes an Analytics call inside a Mongo transaction. */
  async acquire(raw:unknown){
    const operation=this.checked(raw),scope=this.scope(operation);
    const row=await this.records.findOne(scope).readConcern('majority').maxTimeMS(3000).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    const request={tenantId:operation.tenantId,internalToken:this.token(),operation};
    const response=RuleActionableAcquireResultV1Schema.parse(await firstValueFrom(this.owner().send({cmd:RULE_ACTIONABLE_PIN_COMMANDS.acquire},request).pipe(timeout(5000))));
    const pin=response.data,now=Date.now();
    if(pin.tenantId!==operation.tenantId||pin.operationId!==operation.operationId||pin.inputHash!==operation.inputHash||
      ruleEpisodeHash(pin.heads)!==ruleEpisodeHash(operation.heads)||ruleActionablePinHash(pin)!==pin.pinHash||
      pin.issuedAt>now||pin.validUntil<=now)throw unavailable();
    this.issued.set(pin,{operationHash:ruleEpisodeHash(operation),pinHash:ruleEpisodeHash(pin)});return pin;
  }
  /** The existing notification owner must separately fence its actual cut, trigger and recipient.
   * This operation only couples its pin to that owner's same-session decision and job. */
  async consumeInSession<T>(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,decisionKey:string,work:()=>Promise<T>){
    const operation=this.checked(raw),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||ruleActionablePinHash(pin)!==pin.pinHash||
      pin.validUntil<=Date.now())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    await this.attempt(session,operation,decisionKey);
    const result=await work(),decision=await this.attempt(session,operation,decisionKey);
    if(pin.validUntil<=Date.now()||decision.status!=='admitting'||!this.connection.models[DeliveryJobEntity.name])throw unavailable();
    const job=await this.connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findOne({tenantId:operation.tenantId,
      sourceDomain:'alerts',sourceId:decisionKey,idempotencyKey:decisionKey,channel:decision.channel,status:'queued',
      providerAcceptanceState:'not_started','i4Reference.decisionKey':decisionKey,
      'payload.notificationDecision.occurrenceId':decision.occurrenceId,'payload.notificationDecision.recipientKey':decision.recipientKey,
      'payload.notificationDecision.payloadHash':decision.payloadHash})
      .session(session).maxTimeMS(3000).lean().exec();
    if(!job)throw unavailable();
    const decisionHash=ruleEpisodeHash(decision),unsigned={status:'committed' as const,decisionHash,terminalHash:'0'.repeat(64)};
    const terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},
      {$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
    if(changed.matchedCount!==1)throw unavailable();return result;
  }
  /** A recovery abort must commit before release is requested. */
  async abort(raw:unknown){
    const operation=this.checked(raw),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const row=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
      if(!row||ruleEpisodeHash(row.data?.operation)!==ruleEpisodeHash(operation)||row.data.state==='committed')throw unavailable();
      if(row.data.state==='aborted')return row.data.terminal;
      if(row.data.state!=='open')throw unavailable();
      const abortHash=ruleEpisodeHash([operation.tenantId,operation.operationId,operation.inputHash,'recovery-abort']);
      const unsigned={status:'aborted' as const,abortHash,terminalHash:'0'.repeat(64)};
      const terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
      const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},
        {$set:{'data.state':'aborted','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();return terminal;
    });
  }
  async status(input:{tenantId:string;operationId:string;inputHash:string}){
    const scope={tenantId:input.tenantId,policyId:sourceControlPolicyId(input.tenantId),kind:'i4.actionable-operation',key:input.operationId};
    const row=await this.records.findOne(scope).readConcern('majority').maxTimeMS(3000).lean().exec();
    if(!row)return {data:null};
    const data=row.data as Retained,operation=this.checked(data.operation);
    if(operation.tenantId!==input.tenantId||operation.operationId!==input.operationId||operation.inputHash!==input.inputHash)throw unavailable();
    const result=RuleActionableStatusResultV1Schema.parse({data:{operation,status:data.state,...(data.terminal?{terminal:data.terminal}:{})}});
    if(result.data?.terminal&&ruleActionableTerminalHash(operation,result.data.terminal)!==result.data.terminal.terminalHash)throw unavailable();
    return result;
  }
  async release(raw:unknown){
    const operation=this.checked(raw),current=await this.status({tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash});
    if(!current.data||current.data.status==='open'||!current.data.terminal)throw unavailable();
    const response=RuleActionableReleaseResultV1Schema.parse(await firstValueFrom(this.owner().send({cmd:RULE_ACTIONABLE_PIN_COMMANDS.release},
      {tenantId:operation.tenantId,internalToken:this.token(),operationId:operation.operationId,inputHash:operation.inputHash,terminal:current.data.status}).pipe(timeout(5000))));
    if(response.data.tenantId!==operation.tenantId||response.data.operationId!==operation.operationId||response.data.inputHash!==operation.inputHash||response.data.terminal!==current.data.status)throw unavailable();
    await this.transaction(operation.tenantId,async session=>{
      const changed=await this.records.updateOne({...this.scope(operation),'data.state':current.data!.status,'data.terminal.terminalHash':current.data!.terminal!.terminalHash},
        {$set:{'data.releasePending':false,'data.status':'complete','data.releaseAck':response.data},$unset:{'data.nextAttemptAt':1}},{session}).exec();if(changed.matchedCount!==1)throw unavailable();
    });
  }
  /** A scheduler may call this after discovering an owned release obligation. */
  async recover(raw:unknown){
    const operation=this.checked(raw),current=await this.status({tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash});
    if(!current.data)throw unavailable();
    if(current.data.status==='open')await this.abort(operation);
    await this.release(operation);
  }
  /** Called while the workspace purge owns its uncommitted tenant fence. */
  async requireDrained(session:ClientSession,tenantId:string){
    if(!session.inTransaction())throw unavailable();
    const pending=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.actionable-operation',
      $or:[{'data.state':{$nin:['committed','aborted']}},{'data.releasePending':{$ne:false}},{'data.status':{$ne:'complete'}},
        {'data.terminal.terminalHash':{$not:/^[a-f0-9]{64}$/}},{'data.releaseAck':{$exists:false}},
        {$expr:{$or:[{$ne:['$data.state','$data.terminal.status']},{$ne:['$data.state','$data.releaseAck.terminal']},
          {$ne:['$tenantId','$data.releaseAck.tenantId']},{$ne:['$data.operation.operationId','$data.releaseAck.operationId']},
          {$ne:['$data.operation.inputHash','$data.releaseAck.inputHash']}]}}]})
      .session(session).maxTimeMS(3000).lean().exec();
    if(pending)throw new ServiceUnavailableException('prepared_policy_operation_drain_required');
  }
  /** Uses the already-admitted due index; it never builds an index at runtime. */
  async recoverPage(){
    const indexes=await this.records.collection.indexes();
    if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)))throw unavailable();
    const tail=this.cursor?{$or:[{'data.nextAttemptAt':{$gt:this.cursor.time}},
      {'data.nextAttemptAt':this.cursor.time,_id:{$gt:new Types.ObjectId(this.cursor.id)}}]}:{};
    const rows=await this.records.find({kind:'i4.actionable-operation','data.status':'pending','data.nextAttemptAt':{$lte:Date.now()},...tail})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).lean().exec();
    for(const row of rows){
      const parsed=RuleActionableOperationV1Schema.safeParse(row.data?.operation);
      try{
        if(!parsed.success||parsed.data.tenantId!==row.tenantId||row.policyId!==sourceControlPolicyId(row.tenantId)||
          parsed.data.operationId!==row.key||ruleActionableOperationHash(parsed.data)!==parsed.data.inputHash)throw unavailable();
        await this.recover(parsed.data);
      }catch{
        // Defer only this still-pending owner row; a malformed row remains a purge blocker.
        if(typeof row.tenantId==='string'&&row.tenantId)try{await this.transaction(row.tenantId,async session=>{
          await this.records.updateOne({_id:row._id,tenantId:row.tenantId,kind:'i4.actionable-operation','data.status':'pending'},
            {$set:{'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
        });}catch{/* Retain the obligation for a later page. */}
      }
    }
    const last=rows.at(-1);this.cursor=rows.length===32&&last?{time:last.data.nextAttemptAt,id:String(last._id)}:null;
    return rows.length===32;
  }
  onModuleInit(){this.poller=startAdaptivePoller({activeIntervalMs:3000,maxIdleIntervalMs:30000},async()=>{
    try{return await this.recoverPage();}catch{this.cursor=null;return false;}
  });}
  onModuleDestroy(){this.poller?.stop();this.poller=undefined;this.client?.close();}
}
