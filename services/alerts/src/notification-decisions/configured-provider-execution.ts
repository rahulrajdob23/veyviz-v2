import {GenericTimerOriginSchema} from '../response-policy/response-policy-v2-generic-timer-origin';
import {GenericObservationGrantProjection} from '../response-policy/response-policy-v2-generic-grant-projection';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {Types,type ClientSession,type Connection,type Model} from 'mongoose';
import {RuleActionableOperationV1Schema,RuleActionableCutOperationV1Schema,ruleActionableOperationHash,ruleActionablePinHash,ruleActionableTerminalHash,type RuleActionableOperationV1,type RuleActionableCutOperationV1,type RuleActionablePinV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {deliveryStorageIdempotencyKey,hashDeliveryRecipient} from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import {DeliveryJobEntity} from '../models/delivery-job.model';
import {DeliveryAttemptEntity} from '../models/delivery-attempt.model';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import type {NotificationRoutingService} from '../services/notification-routing.service';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {I4DeliveryReferenceSchema} from './notification-recipient-authority';
import {sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {RecipientSchema,eligibleReasons,intentPayload,type NotificationDecision,type RoutingHead,type RecipientOwner,type Recipient,type ClosedOccurrence} from './notification-decisions.contract';
import type {ConfiguredCurrentAuthority} from './configured-current-authority';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
import type {HistoricalConfiguredExecution,HistoricalExecutionSeal} from './historical-configured-execution';
import {GenericProviderOperationSchema,genericProviderOperationHash,genericProviderOperationMatches,type GenericProviderOperation} from './generic-provider-operation';

const ref=z.string().min(1).max(250),hash=z.string().regex(/^[a-f0-9]{64}$/);
const bindingSchema=z.object({version:z.literal(1),tenantId:ref,jobId:z.string().regex(/^[a-f0-9]{24}$/),claimToken:ref,
  attemptNumber:z.number().int().positive().safe(),providerRequestKey:ref,channel:z.enum(['email','whatsapp']),provider:z.enum(['smtp','twilio']),
  recipientHash:z.string().regex(/^sha256:[a-f0-9]{64}$/),referenceHash:hash,jobPayloadHash:hash,decisionKey:hash,decisionHash:hash,
  notificationPayloadHash:hash,occurrenceId:ref,expiresAt:z.number().int().positive().safe(),previousExecutionHash:hash}).strict();
const markerSchema=z.object({version:z.literal(1),operationId:ref,inputHash:hash,claimToken:ref,state:z.enum(['executing','returned']),
  outcome:z.enum(['accepted','rejected','indeterminate','not_invoked']).optional()}).strict().refine(value=>value.state==='returned'?value.outcome!==undefined:value.outcome===undefined);
export type ConfiguredProviderBinding=z.infer<typeof bindingSchema>;
type Binding=ConfiguredProviderBinding;
type Operation=RuleActionableOperationV1|RuleActionableCutOperationV1;
type Outcome='accepted'|'rejected'|'indeterminate'|'not_invoked';
type Job=DeliveryJobEntity&{_id?:unknown};
type Prepared={operation:Operation;binding:Binding;pin:RuleActionablePinV1;current:{token:object;cut:ClosedOccurrence};recipient:Recipient;cutSeal?:HistoricalExecutionSeal;
  used:boolean;began:boolean;returned:boolean;physicalInvoked:boolean;session?:ClientSession};
const genericOperationSchema=GenericProviderOperationSchema;
type GenericOperation=GenericProviderOperation;
type GenericPrepared={operation:GenericOperation;binding:Binding;current:{token:object;cut:ClosedOccurrence};recipient:Recipient;
  used:boolean;began:boolean;returned:boolean;physicalInvoked:boolean};
const configuredJobPayloadSchema=z.object({policyExecutionVersion:z.literal(1),recipientKey:ref,occurrenceId:ref,payloadHash:hash}).strict();
const unavailable=()=>new Error('notification_provider_execution_unavailable');
const cutHash=(cut:ClosedOccurrence)=>ruleEpisodeHash({trigger:cut.trigger,reasonCut:cut.reasonCut,reasons:cut.reasons});

/** One physical claimed attempt. No API here enqueues a job or sends/retries a provider. */
export class ConfiguredProviderExecution{
  private readonly rows:Model<ResponsePolicyRecord>;private readonly jobs:Model<DeliveryJobEntity>;private readonly attempts:Model<DeliveryAttemptEntity>;private readonly store:MongoNotificationDecisionStore;
  private readonly issued=new WeakMap<object,Prepared>();private readonly active=new Map<string,Prepared>();private cursor:{time:number;id:string}|null=null;
  private readonly genericActive=new Map<string,GenericPrepared>();
  constructor(private readonly connection:Connection,private readonly current:ConfiguredCurrentAuthority,private readonly recipients:RecipientOwner,
    private readonly routing:NotificationRoutingService,private readonly operations:PreparedPolicyOperation,private readonly historical?:HistoricalConfiguredExecution){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);
    this.attempts=connection.model<DeliveryAttemptEntity>(DeliveryAttemptEntity.name);this.store=new MongoNotificationDecisionStore(connection);
  }
  supportsGenericExecution(connection:Connection,current:ConfiguredCurrentAuthority){return this.connection===connection&&this.current===current&&current.supportsGeneric();}
  private scope(operation:Operation|GenericOperation){return {tenantId:operation.tenantId,policyId:sourceControlPolicyId(operation.tenantId),kind:'kind' in operation?'i4.generic-provider-operation':'i4.actionable-operation',key:operation.operationId};}
  private operation(raw:unknown):Operation{
    if(this.historical&&raw&&typeof raw==='object'&&'purpose' in raw&&raw.purpose==='configured_cut')return RuleActionableCutOperationV1Schema.parse(raw);
    return RuleActionableOperationV1Schema.parse(raw);
  }
  private assertBinding(operation:Operation,binding:Binding,seal:unknown){
    if('purpose' in operation){if(!this.historical)throw unavailable();this.historical.assertProvider(operation,binding,seal);}
    else if(operation.notificationAttemptHash!==ruleEpisodeHash(binding))throw unavailable();
  }
  private assertTerminal(operation:Operation,binding:Binding,seal:unknown,terminal:unknown){
    if('purpose' in operation){
      if(!this.historical||ruleEpisodeHash(this.historical.committedTerminal(operation,binding,seal))!==ruleEpisodeHash(terminal))throw unavailable();
    }
  }
  private claimKey(job:Job){return ruleEpisodeHash([job.tenantId,String(job._id),job.claimToken]);}
  private async transaction<T>(tenantId:string,work:(session:ClientSession)=>Promise<T>,recovery=false){
    const session=await this.connection.startSession();try{const result=await session.withTransaction(async()=>{
      await touchActiveAlertsTenant(this.connection,session,tenantId,{allowQuiescing:recovery});return {value:await work(session),active:session.inTransaction()};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});if(!result?.active)throw unavailable();return result.value;}finally{await session.endSession();}
  }
  private async previous(job:any,session?:ClientSession){
    if(job.i4Execution===undefined)return;
    const marker=markerSchema.parse(job.i4Execution);
    if(marker.version!==1||marker.state!=='returned'||!marker.outcome||!['rejected','not_invoked'].includes(marker.outcome)||typeof marker.operationId!=='string')throw unavailable();
    const query=this.rows.findOne({tenantId:job.tenantId,policyId:sourceControlPolicyId(job.tenantId),kind:'i4.actionable-operation',key:marker.operationId});
    const row=await(session?query.session(session):query).lean().exec(),data=row?.data;
    const operation=this.operation(data?.operation);
    const previousBinding=bindingSchema.parse(data?.providerExecution?.binding);
    this.assertBinding(operation,previousBinding,data?.providerExecution?.cutSeal);this.assertTerminal(operation,previousBinding,data?.providerExecution?.cutSeal,data?.terminal);
    if(data?.state!=='committed'||data.status!=='complete'||data.releasePending!==false||data.releaseAck?.terminal!=='committed'||
      data.releaseAck.operationId!==operation.operationId||data.releaseAck.inputHash!==operation.inputHash||data.releaseAck.tenantId!==operation.tenantId||
      operation.inputHash!==marker.inputHash||ruleActionableOperationHash(operation)!==operation.inputHash||ruleActionableTerminalHash(operation,data.terminal)!==data.terminal?.terminalHash||
      data.providerExecution?.binding?.jobId!==String(job._id)||data.providerExecution.binding.claimToken!==marker.claimToken||
      data.providerExecution.phase!=='returned'||data.providerExecution.outcome!==marker.outcome)throw unavailable();
  }
  private async claim(raw:Job,session?:ClientSession){
    const query=this.jobs.findOne({_id:String(raw._id),tenantId:raw.tenantId,status:'sending',claimToken:raw.claimToken});
    if(session)query.session(session);
    const job=await query.lean<Job|null>().exec();
    const reference=I4DeliveryReferenceSchema.parse(job?.i4Reference),parsedPayload=configuredJobPayloadSchema.safeParse(job?.payload?.notificationDecision),
      payload=parsedPayload.success?parsedPayload.data:null;
    if(!job||!payload||payload.policyExecutionVersion!==1||job.sourceDomain!=='alerts'||job.sourceId!==reference.decisionKey||
      job.sourceDomain!==raw.sourceDomain||job.sourceId!==raw.sourceId||job.idempotencyKey!==raw.idempotencyKey||job.channel!==raw.channel||job.provider!==raw.provider||job.recipientHash!==raw.recipientHash||job.providerRequestKey!==raw.providerRequestKey||
      job.attemptCount!==raw.attemptCount||job.providerAcceptanceState!=='pending'||!job.claimToken||!job.providerRequestKey||
      !['smtp','twilio'].includes(job.provider)||new Date(job.expiresAt).getTime()<=Date.now()||
      ruleEpisodeHash(job.payload)!==ruleEpisodeHash(raw.payload)||ruleEpisodeHash(reference)!==ruleEpisodeHash(raw.i4Reference)||
      payload.recipientKey!==reference.recipientId||typeof payload.occurrenceId!=='string'||typeof payload.payloadHash!=='string'||
      job.idempotencyKey!==deliveryStorageIdempotencyKey({tenantId:job.tenantId,sourceDomain:'alerts',sourceId:job.sourceId,channel:job.channel,recipientHash:job.recipientHash}))throw unavailable();
    await this.previous(job,session);return {job,reference,payload};
  }
  private identity(job:any,decision:NotificationDecision):Binding{
    return bindingSchema.parse({version:1,tenantId:job.tenantId,jobId:String(job._id),claimToken:job.claimToken,attemptNumber:job.attemptCount,
      providerRequestKey:job.providerRequestKey,channel:job.channel,provider:job.provider,recipientHash:job.recipientHash,referenceHash:ruleEpisodeHash(job.i4Reference),
      jobPayloadHash:ruleEpisodeHash(job.payload),decisionKey:decision.key,decisionHash:ruleEpisodeHash(decision),notificationPayloadHash:decision.payloadHash,
      occurrenceId:decision.occurrenceId,expiresAt:new Date(job.expiresAt).getTime(),previousExecutionHash:ruleEpisodeHash(job.i4Execution??null)});
  }
  private async prepare(raw:Job){
    const {job,reference,payload}=await this.claim(raw);
    const state=await this.store.transaction(job.tenantId,payload.occurrenceId,async tx=>({head:await tx.get<RoutingHead>('i4.intent','head'),decision:await tx.get<NotificationDecision>('i4.decision',reference.decisionKey)}));
    const decision=state.decision;
    if(!state.head||state.head.status!=='resolved'||!decision||!['admitting','queued','sending','retrying'].includes(decision.status)||
      decision.occurrenceId!==payload.occurrenceId||decision.recipientKey!==reference.recipientId||decision.channel!==job.channel||decision.payloadHash!==payload.payloadHash||
      decision.recipient.recipientRef!==reference.principalId||decision.recipient.revision!==reference.routingRevision)throw unavailable();
    if(ruleEpisodeHash([...reference.registryIds].sort())!==ruleEpisodeHash([...decision.payload.registryIds].sort()))throw unavailable();
    const fresh=await this.current.prepareProviderCurrent(state.head.trigger,state.head.references),parsedRecipient=RecipientSchema.safeParse(await this.recipients.current(fresh.cut,decision.recipient,Date.now())),recipient=parsedRecipient.success?parsedRecipient.data:null;
    if(!recipient||cutHash(fresh.cut)!==decision.cutHash||ruleEpisodeHash(intentPayload(fresh.cut,eligibleReasons(fresh.cut,recipient,Date.now())))!==decision.payloadHash||
      ruleEpisodeHash([recipient.tenantId,recipient.recipientKey,recipient.recipientRef,recipient.channel,recipient.revision])!==
      ruleEpisodeHash([decision.tenantId,decision.recipientKey,decision.recipient.recipientRef,decision.channel,decision.recipient.revision]))throw unavailable();
    const binding=this.identity(job,decision),fact=fresh.cut.reasons.find(reason=>'actionable' in reason);
    if(!fact||!('actionable' in fact))throw unavailable();
    let operation:Operation,cutSeal:HistoricalExecutionSeal|undefined;
    if(this.historical){const issued=this.current.prepareHistoricalProvider(fresh.token,binding,this.historical);operation=issued.operation;cutSeal=issued.seal;}
    else{
    const body={version:1 as const,tenantId:job.tenantId,operationId:`configured-provider:${randomUUID()}`,inputHash:'0'.repeat(64),sourceCausalActionId:fresh.cut.trigger.causalActionId,
      policyId:fact.actionable.policyId,caseId:fact.actionable.caseId,notificationAttemptHash:ruleEpisodeHash(binding),heads:fresh.heads};
    operation=RuleActionableOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
    }
    await this.transaction(job.tenantId,async session=>{
      const actual=await this.claim(raw,session);
      await this.store.inSession(job.tenantId,payload.occurrenceId,session,async tx=>{
        if(ruleEpisodeHash(this.identity(actual.job,(await tx.get<NotificationDecision>('i4.decision',decision.key))!))!==ruleEpisodeHash(binding))throw unavailable();
        await this.rows.create([{...this.scope(operation),data:{operation,state:'open',status:'pending',releasePending:false,nextAttemptAt:Date.now()+30000,
          providerExecution:{phase:'prepared',binding,reason:'i4_provider_claim_prepared',...(cutSeal?{cutSeal}:{})}}}],{session});
      });
    });
    try{const pin=await this.operations.acquire(operation),token={};this.issued.set(token,{operation,binding,pin,current:fresh,recipient,...(cutSeal?{cutSeal}:{}),used:false,began:false,returned:false,physicalInvoked:false});return token;}
    catch(error){try{await this.operations.abort(operation);await this.operations.release(operation);}catch{/* Durable recovery retains authentic release responsibility. */}throw error;}
  }
  private async begin(raw:Job,cap:Prepared){
    await this.operations.revalidateExistingPin(cap.operation,cap.pin);
    await this.transaction(cap.binding.tenantId,session=>this.store.inSession(cap.binding.tenantId,cap.binding.occurrenceId,session,async tx=>{
      if(cap.session&&cap.session!==session)throw unavailable();cap.session??=session;
      const row=await this.rows.findOne(this.scope(cap.operation)).session(session).lean().exec(),actual=await this.claim(raw,session);
      this.assertBinding(cap.operation,cap.binding,row?.data?.providerExecution?.cutSeal);
      if(cap.cutSeal&&ruleEpisodeHash(cap.cutSeal)!==ruleEpisodeHash(row?.data?.providerExecution?.cutSeal))throw unavailable();
      const decision=await tx.get<NotificationDecision>('i4.decision',cap.binding.decisionKey);
      if(!decision||row?.data?.state!=='open'||row.data.providerExecution?.phase!=='prepared'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(cap.operation)||
        ruleEpisodeHash(this.identity(actual.job,decision))!==ruleEpisodeHash(cap.binding)||cap.pin.validUntil<=Date.now()||ruleActionablePinHash(cap.pin)!==cap.pin.pinHash||
        !await this.current.assertCutInSession(tx,cap.current.cut)||!await this.recipients.assertInSession(tx,cap.current.cut,undefined,cap.recipient)||
        !await this.routing.assertVersionInSession(session,{tenantId:cap.binding.tenantId,routingAuthorityRef:cap.recipient.authorityRef,routingRevision:cap.recipient.revision}))throw unavailable();
      const book=await this.routing.readVersioned(cap.binding.tenantId),item=book?.recipients.find(item=>item.id===decision.recipientKey&&item.channel===decision.channel);
      if(!item||item.i4Binding?.consent!=='opted_in'||item.i4Binding.principalId!==decision.recipient.recipientRef||
        hashDeliveryRecipient(item.channel==='whatsapp'?item.contact.replace(/^whatsapp:/i,'').replace(/^\+/,''):item.contact)!==actual.job.recipientHash)throw unavailable();
      if(cap.operation.simulatedGrantRefs){const grant=new GenericObservationGrantProjection(this.connection);for(const item of cap.operation.simulatedGrantRefs){if(item.tenantId!==cap.binding.tenantId||!cap.operation.registryIds.includes(item.registryId))throw unavailable();await grant.useInSession(session,item);}}
      const marker={version:1,operationId:cap.operation.operationId,inputHash:cap.operation.inputHash,claimToken:cap.binding.claimToken,state:'executing'};
      const changed=await this.jobs.updateOne({_id:actual.job._id,tenantId:cap.binding.tenantId,status:'sending',claimToken:cap.binding.claimToken,payload:{$eq:actual.job.payload},
        i4Execution:actual.job.i4Execution===undefined?{$exists:false}:{$eq:actual.job.i4Execution}},{$set:{i4Execution:marker}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();
      const owner=await this.rows.updateOne({...this.scope(cap.operation),'data.state':'open','data.providerExecution.phase':'prepared'},
        {$set:{'data.status':'executing','data.providerExecution.phase':'executing','data.providerExecution.reason':'i4_provider_effect_in_flight','data.nextAttemptAt':Date.now()+30000}},{session}).exec();
      if(owner.matchedCount!==1)throw unavailable();
    }));cap.began=true;
  }
  private async outcome(session:ClientSession,operation:Pick<GenericOperation,'operationId'|'inputHash'>,binding:Binding,returned:boolean,physicalInvoked?:boolean):Promise<Outcome|null>{
    const job=await this.jobs.findOne({_id:binding.jobId,tenantId:binding.tenantId}).session(session).lean().exec();
    const marker=markerSchema.safeParse(job?.i4Execution);
    if(!job||!marker.success||job.sourceId!==binding.decisionKey||job.channel!==binding.channel||job.provider!==binding.provider||job.recipientHash!==binding.recipientHash||
      job.providerRequestKey!==binding.providerRequestKey||ruleEpisodeHash(job.i4Reference)!==binding.referenceHash||
      job.i4Execution?.operationId!==operation.operationId||job.i4Execution.inputHash!==operation.inputHash||job.i4Execution.claimToken!==binding.claimToken)return null;
    const attempt=await this.attempts.findOne({tenantId:binding.tenantId,deliveryJobId:binding.jobId,attemptNumber:binding.attemptNumber,claimToken:binding.claimToken,
      providerRequestKey:binding.providerRequestKey,sourceId:binding.decisionKey,recipientHash:binding.recipientHash}).session(session).lean().exec();
    const authenticated=job.providerCallbackAuthenticated===true&&typeof job.providerCallbackKeyId==='string'&&job.providerCallbackKeyId.length>0&&
      job.providerCallbackAt != null&&Number.isFinite(new Date(job.providerCallbackAt).getTime());
    if(job.status==='sent'&&job.providerAcceptanceState==='accepted'&&((attempt?.status==='sent'&&attempt.providerAcceptanceState==='accepted')||
      (authenticated&&['accepted','delivered','read'].includes(job.providerCallbackState??''))))return 'accepted';
    if(!returned)return null;
    if(physicalInvoked===false&&['retry_scheduled','retry_dead'].includes(job.status)&&['not_started','rejected'].includes(job.providerAcceptanceState??''))return 'not_invoked';
    if(['retry_scheduled','retry_dead'].includes(job.status)&&job.providerAcceptanceState==='indeterminate'&&attempt?.status==='failed'&&attempt.providerAcceptanceState==='indeterminate')return 'indeterminate';
    if(['retry_scheduled','retry_dead'].includes(job.status)&&job.providerAcceptanceState==='rejected'&&attempt?.status==='failed'&&attempt.providerAcceptanceState==='rejected')return 'rejected';
    if(!attempt&&binding.expiresAt>Date.now()&&['retry_scheduled','retry_dead'].includes(job.status)&&job.providerAcceptanceState==='not_started')return 'not_invoked';
    return null;
  }
  private async finish(operation:Operation,privateReturned:boolean,physicalInvoked?:boolean){
    return this.transaction(operation.tenantId,async session=>{
      const scope=this.scope(operation),row=await this.rows.findOne(scope).session(session).lean().exec(),binding=bindingSchema.parse(row?.data?.providerExecution?.binding);
      if(row?.data?.state!=='open'||row.data.providerExecution.phase!=='executing'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
      this.assertBinding(operation,binding,row.data.providerExecution.cutSeal);
      const returned=privateReturned||row.data.providerExecution.returnReceipt?.bindingHash===ruleEpisodeHash(binding);
      const invoked=physicalInvoked??row.data.providerExecution.returnReceipt?.physicalInvoked;
      const outcome=await this.outcome(session,operation,binding,returned,invoked);
      if(privateReturned)await this.rows.updateOne(scope,{$set:{'data.providerExecution.returnReceipt':{bindingHash:ruleEpisodeHash(binding),returnedAt:Date.now(),physicalInvoked:physicalInvoked===true}}},{session}).exec();
      if(!outcome){await this.rows.updateOne(scope,{$set:{'data.providerExecution.reason':'i4_provider_effect_unconfirmed','data.nextAttemptAt':Date.now()+30000}},{session}).exec();return false;}
      const decisionRow=await this.rows.findOne({tenantId:binding.tenantId,policyId:`i4-occurrence:${ruleEpisodeHash(binding.occurrenceId)}`,kind:'i4.decision',key:binding.decisionKey}).session(session).lean().exec();
      if(!decisionRow)throw unavailable();
      const unsigned={status:'committed' as const,decisionHash:ruleEpisodeHash(decisionRow.data),terminalHash:'0'.repeat(64)};
      const terminal='purpose' in operation?this.historical!.committedTerminal(operation,binding,row.data.providerExecution.cutSeal):
        {...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
      const marker=await this.jobs.updateOne({_id:binding.jobId,tenantId:binding.tenantId,'i4Execution.operationId':operation.operationId,'i4Execution.inputHash':operation.inputHash,
        'i4Execution.claimToken':binding.claimToken,'i4Execution.state':'executing'},{$set:{'i4Execution.state':'returned','i4Execution.outcome':outcome}},{session}).exec();
      if(marker.matchedCount!==1)throw unavailable();
      await this.rows.updateOne({...scope,'data.state':'open'},{$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,
        'data.providerExecution.phase':'returned','data.providerExecution.outcome':outcome,'data.providerExecution.reason':outcome==='indeterminate'?'i4_provider_effect_unconfirmed':'i4_provider_owner_outcome_retained','data.nextAttemptAt':Date.now()+30000}},{session}).exec();
      return true;
    },true);
  }
  private async parkUnknown(operation:Operation){
    await this.transaction(operation.tenantId,async session=>{
      await this.rows.updateOne({...this.scope(operation),'data.state':'committed','data.releasePending':false,'data.providerExecution.outcome':'indeterminate'},
        {$set:{'data.status':'reconciliation','data.nextAttemptAt':Date.now()+30000,'data.providerExecution.reason':'i4_provider_effect_unconfirmed'}},{session}).exec();
    },true);
  }
  private async reconcileReturned(operation:Operation){
    return this.transaction(operation.tenantId,async session=>{
      const scope=this.scope(operation),row=await this.rows.findOne(scope).session(session).lean().exec(),data=row?.data;
      if(data?.state!=='committed'||data.releasePending!==false||data.providerExecution?.phase!=='returned'||data.providerExecution.outcome!=='indeterminate'||
        ruleActionableTerminalHash(operation,data.terminal)!==data.terminal?.terminalHash)throw unavailable();
      const binding=bindingSchema.parse(data.providerExecution.binding),job=await this.jobs.findOne({_id:binding.jobId,tenantId:binding.tenantId}).session(session).lean().exec();
      this.assertBinding(operation,binding,data.providerExecution.cutSeal);this.assertTerminal(operation,binding,data.providerExecution.cutSeal,data.terminal);
      const authenticated=job?.providerCallbackAuthenticated===true&&typeof job.providerCallbackKeyId==='string'&&job.providerCallbackKeyId.length>0&&job.providerCallbackAt != null&&Number.isFinite(new Date(job.providerCallbackAt).getTime());
      if(!authenticated||await this.outcome(session,operation,binding,false)!=='accepted'){
        await this.rows.updateOne(scope,{$set:{'data.nextAttemptAt':Date.now()+30000,'data.providerExecution.reason':job?'i4_provider_effect_unconfirmed':'i4_provider_owner_record_expired'}},{session}).exec();return false;
      }
      const changed=await this.jobs.updateOne({_id:binding.jobId,tenantId:binding.tenantId,'i4Execution.operationId':operation.operationId,'i4Execution.outcome':'indeterminate'},
        {$set:{'i4Execution.outcome':'accepted'}},{session}).exec();if(changed.matchedCount!==1)throw unavailable();
      await this.rows.updateOne(scope,{$set:{'data.status':'complete','data.providerExecution.outcome':'accepted','data.providerExecution.reason':'i4_provider_authenticated_outcome_retained',
        'data.providerExecution.reconciliationHash':ruleEpisodeHash([job.providerRequestKey,job.providerCallbackState,job.providerCallbackAt,job.providerCallbackKeyId])},$unset:{'data.nextAttemptAt':1}},{session}).exec();
      return true;
    },true);
  }
  private async genericClaim(raw:Job,session?:ClientSession){
    const q=this.jobs.findOne({_id:String(raw._id),tenantId:raw.tenantId,status:'sending',claimToken:raw.claimToken});
    const job=await(session?q.session(session):q).lean<Job|null>().exec();
    const reference=I4DeliveryReferenceSchema.parse(job?.i4Reference);
    const payload=z.object({policyExecutionVersion:z.literal(2),recipientKey:ref,occurrenceId:ref,payloadHash:hash}).strict().parse(job?.payload?.notificationDecision);
    if(!job||job.sourceDomain!=='alerts'||job.sourceDomain!==raw.sourceDomain||job.sourceId!==reference.decisionKey||job.sourceId!==raw.sourceId||job.idempotencyKey!==raw.idempotencyKey||
      job.channel!==raw.channel||job.provider!==raw.provider||job.recipientHash!==raw.recipientHash||job.providerRequestKey!==raw.providerRequestKey||
      job.attemptCount!==raw.attemptCount||job.providerAcceptanceState!=='pending'||!job.claimToken||!job.providerRequestKey||
      !['smtp','twilio'].includes(job.provider)||new Date(job.expiresAt).getTime()<=Date.now()||
      ruleEpisodeHash(job.payload)!==ruleEpisodeHash(raw.payload)||ruleEpisodeHash(reference)!==ruleEpisodeHash(raw.i4Reference)||
      payload.recipientKey!==reference.recipientId||job.idempotencyKey!==deliveryStorageIdempotencyKey({tenantId:job.tenantId,sourceDomain:'alerts',sourceId:job.sourceId,channel:job.channel,recipientHash:job.recipientHash}))throw unavailable();
    if(job.i4Execution!==undefined){
      const marker=markerSchema.parse(job.i4Execution),query=this.rows.findOne({tenantId:job.tenantId,policyId:sourceControlPolicyId(job.tenantId),kind:'i4.generic-provider-operation',key:marker.operationId});
      const previous=await(session?query.session(session):query).lean().exec(),op=genericOperationSchema.parse(previous?.data?.operation),binding=bindingSchema.parse(previous?.data?.providerExecution?.binding);
      const terminalBody={version:1,tenantId:op.tenantId,operationId:op.operationId,inputHash:op.inputHash,bindingHash:ruleEpisodeHash(binding),outcome:marker.outcome};
      if(marker.state!=='returned'||!['rejected','not_invoked'].includes(marker.outcome??'')||!previous||previous.data?.state!=='committed'||previous.data.status!=='complete'||
        previous.data.providerExecution?.phase!=='returned'||previous.data.providerExecution.outcome!==marker.outcome||previous.data.providerExecution.bindingHash!==ruleEpisodeHash(binding)||previous.data.providerExecution.cutHash!==op.cutHash||op.tenantId!==job.tenantId||op.operationId!==marker.operationId||op.inputHash!==marker.inputHash||
        !genericProviderOperationMatches(op,binding)||
        ruleEpisodeHash(previous.data.localTerminal)!==ruleEpisodeHash({...terminalBody,terminalHash:ruleEpisodeHash(terminalBody)})||
        binding.jobId!==String(job._id)||binding.claimToken!==marker.claimToken)throw unavailable();
    }
    return {job,reference,payload};
  }
  private async prepareGeneric(raw:Job):Promise<GenericPrepared>{
    const {job,reference,payload}=await this.genericClaim(raw);
    const state=await this.store.transaction(job.tenantId,payload.occurrenceId,async tx=>({head:await tx.get<RoutingHead>('i4.intent','head'),decision:await tx.get<NotificationDecision>('i4.decision',reference.decisionKey)}));
    const decision=state.decision;if(!state.head||state.head.status!=='resolved'||!decision||!['admitting','queued','sending','retrying'].includes(decision.status)||
      decision.occurrenceId!==payload.occurrenceId||decision.recipientKey!==reference.recipientId||decision.channel!==job.channel||decision.payloadHash!==payload.payloadHash||
      decision.recipient.recipientRef!==reference.principalId||decision.recipient.revision!==reference.routingRevision||
      ruleEpisodeHash([...reference.registryIds].sort())!==ruleEpisodeHash([...decision.payload.registryIds].sort()))throw unavailable();
    const current=await this.current.prepareGenericProviderCurrent(state.head.trigger,state.head.references);
    try{
      const parsed=RecipientSchema.safeParse(await this.recipients.current(current.cut,decision.recipient,Date.now())),recipient=parsed.success?parsed.data:null;
      if(!recipient||cutHash(current.cut)!==decision.cutHash||ruleEpisodeHash(intentPayload(current.cut,eligibleReasons(current.cut,recipient,Date.now())))!==decision.payloadHash||
        ruleEpisodeHash([recipient.tenantId,recipient.recipientKey,recipient.recipientRef,recipient.channel,recipient.revision])!==ruleEpisodeHash([decision.tenantId,decision.recipientKey,decision.recipient.recipientRef,decision.channel,decision.recipient.revision]))throw unavailable();
      const binding=this.identity(job,decision),operationId=`generic-provider:${randomUUID()}`,registryIds=[...new Set(decision.payload.registryIds)].sort();
      let simulatedGrantRefs:ReturnType<typeof GenericTimerOriginSchema.parse>['simulatedGrantRefs']|undefined;
      if(current.cut.trigger.kind==='scheduled_transition'){const selected=eligibleReasons(current.cut,recipient,Date.now()).filter(reason=>'actionable' in reason);if(selected.length!==1||!('actionable' in selected[0]))throw unavailable();
        const action=selected[0].actionable,row=await this.rows.findOne({tenantId:job.tenantId,policyId:action.policyId,kind:'i3.generic-timer-actionable-origin',key:action.id}).readConcern('majority').lean().exec(),origin=GenericTimerOriginSchema.safeParse(row?.data);
        if(!origin.success||origin.data.transitionId!==current.cut.trigger.transitionId||origin.data.actionableHash!==ruleEpisodeHash(action))throw unavailable();simulatedGrantRefs=origin.data.simulatedGrantRefs;}
      const base={version:2 as const,kind:'generic_provider' as const,tenantId:job.tenantId,operationId,cutHash:cutHash(current.cut),registryIds,...(simulatedGrantRefs?{simulatedGrantRefs}:{})};
      return {operation:GenericProviderOperationSchema.parse({...base,inputHash:genericProviderOperationHash(base,binding)}),binding,current,recipient,used:false,began:false,returned:false,physicalInvoked:false};
    }catch(error){this.current.releaseGenericProviderCurrent(current.token);throw error;}
  }
  private async beginGeneric(raw:Job,cap:GenericPrepared){
    await this.transaction(cap.binding.tenantId,session=>this.store.inSession(cap.binding.tenantId,cap.binding.occurrenceId,session,async tx=>{
      const actual=await this.genericClaim(raw,session),decision=await tx.get<NotificationDecision>('i4.decision',cap.binding.decisionKey),head=await tx.get<RoutingHead>('i4.intent','head');
      if(!decision||!head||head.status!=='resolved'||head.cutHash!==cutHash(cap.current.cut)||decision.cutHash!==head.cutHash||
        ruleEpisodeHash(this.identity(actual.job,decision))!==ruleEpisodeHash(cap.binding)||ruleEpisodeHash([...new Set(decision.payload.registryIds)].sort())!==ruleEpisodeHash(cap.operation.registryIds)||
        !genericProviderOperationMatches(cap.operation,cap.binding)||!await this.current.assertGenericProviderInSession(cap.current.token,tx,cap.current.cut)||
        !await this.recipients.assertInSession(tx,cap.current.cut,undefined,cap.recipient)||!await this.routing.assertVersionInSession(session,{tenantId:cap.binding.tenantId,routingAuthorityRef:cap.recipient.authorityRef,routingRevision:cap.recipient.revision}))throw unavailable();
      const book=await this.routing.readVersioned(cap.binding.tenantId),item=book?.recipients.find(item=>item.id===decision.recipientKey&&item.channel===decision.channel);
      if(!item||item.i4Binding?.consent!=='opted_in'||item.i4Binding.principalId!==decision.recipient.recipientRef||
        hashDeliveryRecipient(item.channel==='whatsapp'?item.contact.replace(/^whatsapp:/i,'').replace(/^\+/,''):item.contact)!==actual.job.recipientHash)throw unavailable();
      if(cap.operation.simulatedGrantRefs){const grant=new GenericObservationGrantProjection(this.connection);for(const item of cap.operation.simulatedGrantRefs){if(item.tenantId!==cap.binding.tenantId||!cap.operation.registryIds.includes(item.registryId))throw unavailable();await grant.useInSession(session,item);}}
      const marker={version:1,operationId:cap.operation.operationId,inputHash:cap.operation.inputHash,claimToken:cap.binding.claimToken,state:'executing'};
      const changed=await this.jobs.updateOne({_id:actual.job._id,tenantId:cap.binding.tenantId,status:'sending',claimToken:cap.binding.claimToken,payload:{$eq:actual.job.payload},
        i4Execution:actual.job.i4Execution===undefined?{$exists:false}:{$eq:actual.job.i4Execution}},{$set:{i4Execution:marker}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();
      await this.rows.create([{...this.scope(cap.operation),data:{operation:cap.operation,state:'open',status:'executing',releasePending:false,nextAttemptAt:Date.now()+30000,
        providerExecution:{phase:'executing',binding:cap.binding,bindingHash:ruleEpisodeHash(cap.binding),cutHash:cutHash(cap.current.cut),reason:'generic_provider_effect_in_flight'}}}],{session});
    }));cap.began=true;
  }
  private async finishGeneric(operation:GenericOperation,returned:boolean,physicalInvoked?:boolean){
    return this.transaction(operation.tenantId,async session=>{
      const scope=this.scope(operation),row=await this.rows.findOne(scope).session(session).lean().exec(),binding=bindingSchema.parse(row?.data?.providerExecution?.binding);
      if(row?.data?.state!=='open'||row.data.providerExecution?.phase!=='executing'||row.data.providerExecution.bindingHash!==ruleEpisodeHash(binding)||row.data.providerExecution.cutHash!==operation.cutHash||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation)||
        !genericProviderOperationMatches(operation,binding))throw unavailable();
      const retainedReturn=row.data.providerExecution.returnReceipt;
      const actualReturned=returned||retainedReturn?.bindingHash===ruleEpisodeHash(binding);
      const actualInvoked=physicalInvoked??retainedReturn?.physicalInvoked;
      const result=await this.outcome(session,operation,binding,actualReturned,actualInvoked);
      if(returned)await this.rows.updateOne(scope,{$set:{'data.providerExecution.returnReceipt':{bindingHash:ruleEpisodeHash(binding),returnedAt:Date.now(),physicalInvoked:physicalInvoked===true}}},{session}).exec();
      if(!result){await this.rows.updateOne(scope,{$set:{'data.status':'reconciliation','data.nextAttemptAt':Date.now()+30000,'data.providerExecution.reason':'generic_provider_effect_unconfirmed'}},{session}).exec();return false;}
      const changed=await this.jobs.updateOne({_id:binding.jobId,tenantId:binding.tenantId,'i4Execution.operationId':operation.operationId,'i4Execution.inputHash':operation.inputHash,
        'i4Execution.claimToken':binding.claimToken,'i4Execution.state':'executing'},{$set:{'i4Execution.state':'returned','i4Execution.outcome':result}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();
      const terminalBody={version:1,tenantId:binding.tenantId,operationId:operation.operationId,inputHash:operation.inputHash,bindingHash:ruleEpisodeHash(binding),outcome:result};
      const terminal=await this.rows.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash,'data.providerExecution.phase':'executing'},
        {$set:{'data.state':'committed','data.status':result==='indeterminate'?'reconciliation':'complete',
          'data.providerExecution.phase':'returned','data.providerExecution.outcome':result,'data.localTerminal':{...terminalBody,terminalHash:ruleEpisodeHash(terminalBody)},'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
      if(terminal.matchedCount!==1)throw unavailable();return true;
    });
  }
  /** Root invokes this around the existing provider body and its real owner persistence. */
  async execute(raw:Job,invoke:()=>Promise<void>):Promise<'invoked'|'held'|'reconcile'>{
    if((raw.payload?.notificationDecision as {policyExecutionVersion?:unknown}|undefined)?.policyExecutionVersion===2)return this.executeGeneric(raw,invoke);
    if(this.active.has(this.claimKey(raw))||this.genericActive.has(this.claimKey(raw)))return 'reconcile';
    if(raw.i4Execution!==undefined)try{await this.previous(raw);}catch{return 'reconcile';}
    let token:object;try{token=await this.prepare(raw);}catch{
      try{const actual=await this.jobs.findOne({_id:String(raw._id),tenantId:raw.tenantId}).lean().exec();
        if(actual?.i4Execution!==undefined)await this.previous(actual);
      }catch{return 'reconcile';}return 'held';
    }
    const cap=this.issued.get(token)!;let invoked=false;
    try{
      return await this.current.withProviderCurrent(cap.current.token,cap.operation,async()=>{
        if(cap.used||this.active.has(this.claimKey(raw)))throw unavailable();cap.used=true;
        if(cap.pin.validUntil<=Date.now()||cap.current.cut.validUntil<=Date.now())throw unavailable();
        this.active.set(this.claimKey(raw),cap);
        invoked=true;
        try{await invoke();}finally{cap.returned=true;}
        return 'invoked' as const;
      });
    }catch(error){if(!invoked)return 'held';throw error;}
    finally{
      this.issued.delete(token);
      this.active.delete(this.claimKey(raw));
      if(!cap.began)try{const durable=await this.rows.findOne({...this.scope(cap.operation),'data.operation.inputHash':cap.operation.inputHash}).lean().exec();
        cap.began=durable?.data?.providerExecution?.phase==='executing';}catch{/* Unknown begin commit remains protected by the durable abort guard. */}
      if(cap.began){
        // Never abort an executing operation or turn a missing response into no effect.
        try{if(cap.returned&&await this.finish(cap.operation,true,cap.physicalInvoked)){await this.operations.release(cap.operation);await this.parkUnknown(cap.operation);}}catch{/* Minimal unresolved operation blocks recovery/purge; no resend. */}
      }else try{await this.operations.abort(cap.operation);await this.operations.release(cap.operation);}catch{/* Exact durable operation retains the release obligation. */}
    }
  }
  /** Called at the existing guard's final fence, before the actual attempt row/provider call. */
  async assess(raw:Job):Promise<'eligible'|'unavailable'>{
    const generic=this.genericActive.get(this.claimKey(raw));
    if(generic){if(!generic.used||generic.began||generic.returned||generic.current.cut.validUntil<=Date.now())return 'unavailable';
      try{await this.beginGeneric(raw,generic);return 'eligible';}catch{return 'unavailable';}}
    const cap=this.active.get(this.claimKey(raw));if(!cap||!cap.used||cap.began||cap.returned||cap.pin.validUntil<=Date.now()||cap.current.cut.validUntil<=Date.now())return 'unavailable';
    try{await this.begin(raw,cap);return 'eligible';}catch{return 'unavailable';}
  }
  /** Synchronous private-capability consumption at the actual adapter invocation boundary. */
  beforeProviderCall(raw:Job){
    const generic=this.genericActive.get(this.claimKey(raw));
    if(generic){if(!generic.used||!generic.began||generic.returned||generic.physicalInvoked||generic.current.cut.validUntil<=Date.now()||generic.binding.expiresAt<=Date.now()||
      generic.recipient.validUntil<=Date.now()||generic.binding.jobPayloadHash!==ruleEpisodeHash(raw.payload)||generic.binding.providerRequestKey!==raw.providerRequestKey)throw unavailable();
      generic.physicalInvoked=true;return;}
    const cap=this.active.get(this.claimKey(raw));
    if(!cap||!cap.used||!cap.began||cap.returned||cap.physicalInvoked||cap.pin.validUntil<=Date.now()||cap.current.cut.validUntil<=Date.now()||
      cap.recipient.validUntil<=Date.now()||cap.binding.jobPayloadHash!==ruleEpisodeHash(raw.payload)||cap.binding.providerRequestKey!==raw.providerRequestKey)throw unavailable();
    cap.physicalInvoked=true;
  }
  async recover(raw:unknown){
    const generic=genericOperationSchema.safeParse(raw);
    if(generic.success)return this.recoverGeneric(generic.data);
    const operation=this.operation(raw);if(ruleActionableOperationHash(operation)!==operation.inputHash)throw unavailable();
    const row=await this.rows.findOne(this.scope(operation)).lean().exec();
    if(row?.data?.state==='committed'&&row.data.providerExecution?.outcome==='indeterminate'){
      if(row.data.releasePending!==false)await this.operations.release(operation);return this.reconcileReturned(operation);
    }
    const complete=await this.finish(operation,false);if(complete){await this.operations.release(operation);await this.parkUnknown(operation);}return complete;
  }
  async reconcile(job:Job){
    const actual=await this.jobs.findOne({_id:String(job._id),tenantId:job.tenantId}).lean().exec(),marker=actual?.i4Execution;
    if(!marker||typeof marker.operationId!=='string')return;
    const kind=(actual?.payload?.notificationDecision as {policyExecutionVersion?:unknown}|undefined)?.policyExecutionVersion===2?'i4.generic-provider-operation':'i4.actionable-operation';
    const row=await this.rows.findOne({tenantId:job.tenantId,policyId:sourceControlPolicyId(job.tenantId),kind,key:marker.operationId}).lean().exec();
    if(row?.data?.providerExecution&&row.data.operation?.tenantId===job.tenantId&&row.data.operation.operationId===marker.operationId&&row.data.operation.inputHash===marker.inputHash)await this.recover(row.data.operation);
  }
  private async executeGeneric(raw:Job,invoke:()=>Promise<void>):Promise<'invoked'|'held'|'reconcile'>{
    const key=this.claimKey(raw);if(this.active.has(key)||this.genericActive.has(key))return 'reconcile';
    let cap:GenericPrepared;try{cap=await this.prepareGeneric(raw);}catch{return raw.i4Execution!==undefined?'reconcile':'held';}
    let invoked=false;
    try{
      if(cap.current.cut.validUntil<=Date.now())return 'held';cap.used=true;this.genericActive.set(key,cap);invoked=true;
      try{await invoke();}finally{cap.returned=true;}
      return 'invoked';
    }catch(error){if(!invoked)return 'held';throw error;}
    finally{
      this.genericActive.delete(key);this.current.releaseGenericProviderCurrent(cap.current.token);
      if(!cap.began)try{const row=await this.rows.findOne({...this.scope(cap.operation),'data.operation.inputHash':cap.operation.inputHash}).lean().exec();cap.began=row?.data?.providerExecution?.phase==='executing';}catch{/* An unknown begin commit must not be treated as no effect. */}
      if(cap.began)try{await this.finishGeneric(cap.operation,cap.returned,cap.physicalInvoked);}catch{/* Durable marker prevents a second physical request. */}
    }
  }
  private async recoverGeneric(operation:GenericOperation){
    const row=await this.rows.findOne(this.scope(operation)).lean().exec();
    if(row?.data?.state==='open')return this.finishGeneric(operation,false);
    if(row?.data?.state!=='committed'||row.data.status!=='reconciliation'||row.data.providerExecution?.outcome!=='indeterminate')return false;
    return this.transaction(operation.tenantId,async session=>{
      const current=await this.rows.findOne(this.scope(operation)).session(session).lean().exec(),binding=bindingSchema.parse(current?.data?.providerExecution?.binding);
      const priorTerminal={version:1,tenantId:binding.tenantId,operationId:operation.operationId,inputHash:operation.inputHash,bindingHash:ruleEpisodeHash(binding),outcome:'indeterminate'};
      if(current?.data?.state!=='committed'||current.data.providerExecution?.outcome!=='indeterminate'||current.data.providerExecution.bindingHash!==ruleEpisodeHash(binding)||current.data.providerExecution.cutHash!==operation.cutHash||ruleEpisodeHash(current.data.operation)!==ruleEpisodeHash(operation)||
        ruleEpisodeHash(current.data.localTerminal)!==ruleEpisodeHash({...priorTerminal,terminalHash:ruleEpisodeHash(priorTerminal)})||
        !genericProviderOperationMatches(operation,binding))throw unavailable();
      const job=await this.jobs.findOne({_id:binding.jobId,tenantId:binding.tenantId}).session(session).lean().exec();
      if(job?.providerCallbackAuthenticated!==true||typeof job.providerCallbackKeyId!=='string'||!job.providerCallbackKeyId||job.providerCallbackAt==null||
        !Number.isFinite(new Date(job.providerCallbackAt).getTime())||await this.outcome(session,operation,binding,false)!=='accepted'){
        await this.rows.updateOne(this.scope(operation),{$set:{'data.nextAttemptAt':Date.now()+30000}},{session}).exec();return false;}
      const changed=await this.jobs.updateOne({_id:binding.jobId,tenantId:binding.tenantId,'i4Execution.operationId':operation.operationId,
        'i4Execution.inputHash':operation.inputHash,'i4Execution.claimToken':binding.claimToken,'i4Execution.state':'returned','i4Execution.outcome':'indeterminate'},{$set:{'i4Execution.outcome':'accepted'}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();
      const terminalBody={version:1,tenantId:binding.tenantId,operationId:operation.operationId,inputHash:operation.inputHash,bindingHash:ruleEpisodeHash(binding),outcome:'accepted'};
      await this.rows.updateOne(this.scope(operation),{$set:{'data.status':'complete','data.providerExecution.outcome':'accepted',
        'data.localTerminal':{...terminalBody,terminalHash:ruleEpisodeHash(terminalBody)}},$unset:{'data.nextAttemptAt':1}},{session}).exec();return true;
    });
  }
  async recoverPage(){
    const indexes=await this.rows.collection.indexes();if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)))throw unavailable();
    const tail=this.cursor?{$or:[{'data.nextAttemptAt':{$gt:this.cursor.time}},{'data.nextAttemptAt':this.cursor.time,_id:{$gt:new Types.ObjectId(this.cursor.id)}}]}:{};
    const rows=await this.rows.find({kind:{$in:['i4.actionable-operation','i4.generic-provider-operation']},'data.status':{$in:['executing','reconciliation']},'data.nextAttemptAt':{$lte:Date.now()},...tail})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).lean().exec();
    for(const row of rows)try{
      if(row.policyId!==sourceControlPolicyId(row.tenantId)||row.data?.operation?.tenantId!==row.tenantId||row.data.operation.operationId!==row.key||
        (row.kind==='i4.generic-provider-operation')!==genericOperationSchema.safeParse(row.data.operation).success)throw unavailable();
      await this.recover(row.data.operation);
    }catch{
      if(typeof row.tenantId==='string'&&row.tenantId)try{await this.transaction(row.tenantId,async session=>{
        await this.rows.updateOne({_id:row._id,tenantId:row.tenantId,kind:row.kind,'data.status':{$in:['executing','reconciliation']}},
          {$set:{'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
      });}catch{/* Preserve corrupt/unknown owner rows as drain blockers; never call a provider. */}
    }
    const last=rows.at(-1);this.cursor=rows.length===32&&last?{time:last.data.nextAttemptAt,id:String(last._id)}:null;return rows.length===32;
  }
}
