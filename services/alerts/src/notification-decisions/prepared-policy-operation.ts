import {RuleActionableVisitOperationV1Schema,type RuleActionableVisitOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {RuleActionableNativeSourceOperationV1Schema,type RuleActionableNativeSourceOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {ResponsePolicySchema} from '@veyviz/contracts/dist/response-policy-v2';
import {Injectable,ServiceUnavailableException,type OnModuleDestroy,type OnModuleInit} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import {Types,type ClientSession,type Connection,type Model} from 'mongoose';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {RULE_ACTIONABLE_PIN_COMMANDS,RuleActionableOperationV1Schema,RuleActionableOwnedOperationV1Schema,RuleActionableTimerOperationV1Schema,RuleActionableCutOperationV1Schema,RuleActionableHealthOperationV1Schema,RuleActionableLedgerOperationV1Schema,RuleActionablePredicateTransitionOperationV1Schema,RuleActionableOwnedTerminalV1Schema,RuleActionableAcquireResultV1Schema,
  RuleActionableReleaseResultV1Schema,RuleActionableStatusResultV1Schema,ruleActionableOperationHash,
  ruleActionablePinHash,ruleActionableTerminalHash,type RuleActionableOperationV1,type RuleActionableOwnedOperationV1,type RuleActionableTimerOperationV1,type RuleActionablePinV1,
  type RuleActionableOwnedTerminalV1,type RuleActionableCutOperationV1,type RuleActionableHealthOperationV1,type RuleActionableLedgerOperationV1,type RuleActionablePredicateTransitionOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {RESPONSE_POLICY_MODEL,RESPONSE_POLICY_COLLECTION,MongoResponsePolicyStore,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyV1Schema,PolicyFactSchema,ExternalHistoricalCoverageProofSchema,policyHash,policyWithdrawalCutoff,type CaseState,type Head,type PolicyTransaction} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {occurrenceId,occurrencePolicyId,TriggerSchema,ClosedOccurrenceSchema,ActionableReferenceSchema,decisionKey as deriveDecisionKey,type NotificationDecision,type RoutingHead,type ClosedOccurrence,type NotificationTransaction} from './notification-decisions.contract';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {DeliveryJobEntity} from '../models/delivery-job.model';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
import {ConfiguredPolicyProgress,PolicyProgressIdentitySchema} from './configured-policy-progress';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {SOURCE_COMPLETION_KIND} from './source-owner/notification-source-owner.contract';
import {ActionableFactSchema} from './notification-decisions.contract';
import {hashDeliveryRecipient,deliveryStorageIdempotencyKey} from '@veyviz/shared/dist/domain/delivery-outbox-hash';
import {NotificationRoutingService} from '../services/notification-routing.service';
import {NotificationRoutingEntity} from '../models/notification-routing.model';
import {AlertTypeEntity} from '../models/alert-type.model';

const unavailable=()=>new ServiceUnavailableException('prepared_policy_operation_unavailable');
type Retained={operation:RuleActionableOwnedOperationV1;state:'open'|'committed'|'aborted';terminal?:RuleActionableOwnedTerminalV1;releasePending?:boolean};
export interface NativeTimerEnrollmentOwner{
  assertInSession(session:ClientSession,operation:RuleActionableTimerOperationV1,phase:'enroll'|'consume'):Promise<boolean>;
}
export interface NativeHealthEnrollmentOwner{
  assertHealthInSession(session:ClientSession,operation:RuleActionableHealthOperationV1,phase:'enroll'|'consume'):Promise<boolean>;
}
export interface NativeVisitEnrollmentOwner{assertVisitInSession(session:ClientSession,operation:RuleActionableVisitOperationV1,phase:'enroll'|'consume'):Promise<boolean>;}
export interface NativeLedgerEnrollmentOwner{
  assertLedgerInSession(session:ClientSession,operation:RuleActionableLedgerOperationV1,phase:'enroll'|'consume'):Promise<boolean>;
}
export interface NativePredicateEnrollmentOwner{
  assertPredicateInSession(session:ClientSession,operation:RuleActionablePredicateTransitionOperationV1,phase:'enroll'|'consume'):Promise<boolean>;
}
export interface NativeSourceEnrollmentOwner{
  assertNativeSourceInSession(session:ClientSession,operation:RuleActionableNativeSourceOperationV1,phase:'enroll'|'consume'):Promise<boolean>;
  nativeSourceResultHashInSession(session:ClientSession,operation:RuleActionableNativeSourceOperationV1,result:unknown):Promise<string|null>;
}
export interface HistoricalAdmissionOwner{
  assertInSession(tx:NotificationTransaction,operation:RuleActionableCutOperationV1,decisionKey:string,cut:ClosedOccurrence):Promise<boolean>;
}

/** Durable owner operation; no provider, reason cut or current-policy authority is created here. */
@Injectable()
export class PreparedPolicyOperation implements OnModuleInit,OnModuleDestroy{
  private readonly records:Model<ResponsePolicyRecord>;private client?:ClientProxy;
  private readonly issued=new WeakMap<object,{operationHash:string;pinHash:string;cutLease?:boolean;session?:ClientSession}>();
  private poller?:AdaptivePoller;private cursor:{time:number;id:string}|null=null;
  private nativeTimerOwner?:NativeTimerEnrollmentOwner;
  private nativeHealthOwner?:NativeHealthEnrollmentOwner;
  private nativeLedgerOwner?:NativeLedgerEnrollmentOwner;
  private nativeVisitOwner?:NativeVisitEnrollmentOwner;
  private nativePredicateOwner?:NativePredicateEnrollmentOwner;
  private nativeSourceOwner?:NativeSourceEnrollmentOwner;
  private historicalAdmissionOwner?:HistoricalAdmissionOwner;
  constructor(@InjectConnection() private readonly connection:Connection){this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  registerNativeTimerEvidenceOwner(owner:NativeTimerEnrollmentOwner){
    if(this.nativeTimerOwner)throw unavailable();this.nativeTimerOwner=owner;
  }
  registerNativeHealthEvidenceOwner(owner:NativeHealthEnrollmentOwner){if(this.nativeHealthOwner)throw unavailable();this.nativeHealthOwner=owner;}
  registerNativeVisitEvidenceOwner(owner:NativeVisitEnrollmentOwner){if(this.nativeVisitOwner)throw unavailable();this.nativeVisitOwner=owner;}
  nativeVisitOwnerIs(owner:NativeVisitEnrollmentOwner){return this.nativeVisitOwner===owner;}
  registerNativeLedgerEvidenceOwner(owner:NativeLedgerEnrollmentOwner){if(this.nativeLedgerOwner)throw unavailable();this.nativeLedgerOwner=owner;}
  registerNativePredicateEvidenceOwner(owner:NativePredicateEnrollmentOwner){if(this.nativePredicateOwner)throw unavailable();this.nativePredicateOwner=owner;}
  registerNativeSourceEvidenceOwner(owner:NativeSourceEnrollmentOwner){if(this.nativeSourceOwner)throw unavailable();this.nativeSourceOwner=owner;}
  registerHistoricalAdmissionOwner(owner:HistoricalAdmissionOwner){if(this.historicalAdmissionOwner)throw unavailable();this.historicalAdmissionOwner=owner;}
  private scope(operation:RuleActionableOwnedOperationV1){return {tenantId:operation.tenantId,policyId:sourceControlPolicyId(operation.tenantId),kind:'i4.actionable-operation',key:operation.operationId};}
  private checked(raw:unknown){const parsed=RuleActionableOwnedOperationV1Schema.parse(raw);if(ruleActionableOperationHash(parsed)!==parsed.inputHash)throw unavailable();return parsed;}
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
  private async transaction<T>(tenantId:string,work:(session:ClientSession)=>Promise<T>,recovery=false){
    const session=await this.connection.startSession();try{const result=await session.withTransaction(async()=>{
      await touchActiveAlertsTenant(this.connection,session,tenantId,{allowQuiescing:recovery});return {value:await work(session),active:session.inTransaction()};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.active)throw unavailable();return result.value;
    }finally{await session.endSession();}
  }
  async enroll(raw:unknown,decisionKey:string){
    const operation=RuleActionableOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.attempt(session,operation,decisionKey);
      const existing=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
      if(existing){if(ruleEpisodeHash(existing.data?.operation)!==ruleEpisodeHash(operation))throw unavailable();return existing.data.state;}
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});return 'open' as const;
    });
  }
  private async nativeSourceCase(session:ClientSession,operation:RuleActionableNativeSourceOperationV1,phase:'enroll'|'consume'){
    const scope={tenantId:operation.tenantId,policyId:operation.policyId};
    const headRow=await this.records.findOne({...scope,kind:'head',key:'head'}).session(session).lean().exec();
    const revisionRow=await this.records.findOne({...scope,kind:'revision',key:String(operation.policyRevision)}).session(session).lean().exec();
    const association=await this.records.findOne({...scope,kind:'v2.active-case',key:operation.associationKey}).session(session).lean().exec();
    const slot=await this.records.findOne({...scope,kind:'native-source-evaluation-slot',key:operation.milestoneId}).session(session).lean().exec();
    const head=headRow?.data as Head|undefined,policy=ResponsePolicySchema.safeParse(revisionRow?.data);
    if(operation.operationId!==`native-source-evaluation:${policyHash([operation.tenantId,operation.policyId,operation.milestoneId,operation.attemptGeneration])}`||
      !head?.enabled||operation.policyRevision<=policyWithdrawalCutoff(head)||!policy.success||policy.data.schemaVersion!=='responsePolicyV2'||
      policy.data.tenantId!==operation.tenantId||policy.data.policyId!==operation.policyId||policyHash(policy.data)!==operation.policyHash||
      slot?.data?.attemptGeneration!==operation.attemptGeneration||slot.data.inputHash!==operation.inputHash||policyHash(slot.data.operation)!==policyHash(operation)||
      !this.nativeSourceOwner||!await this.nativeSourceOwner.assertNativeSourceInSession(session,operation,phase))throw unavailable();
    if(operation.priorCase.state==='absent'){if(association)throw unavailable();}
    else{
      const prior=operation.priorCase,state=await this.records.findOne({...scope,kind:'case',key:prior.caseId}).session(session).lean().exec();
      if(!association||policyHash(association.data)!==prior.associationHash||!state||policyHash(state.data)!==prior.caseHash||
        state.data?.id!==prior.caseId||state.data?.version!==prior.caseVersion)throw unavailable();
    }
  }
  async enrollNativeSource(raw:unknown){
    const operation=RuleActionableNativeSourceOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.nativeSourceCase(session,operation,'enroll');const existing=await this.records.findOne(scope).session(session).lean().exec();
      if(existing){if(policyHash(existing.data?.operation)!==policyHash(operation))throw unavailable();return existing.data.state;}
      const fenced=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'native-source-evaluation-slot',key:operation.milestoneId,
        'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{fence:1}},{session});
      if(fenced.matchedCount!==1)throw unavailable();
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});return 'open' as const;
    });
  }
  async consumeNativeSourceInSession<T>(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,work:()=>Promise<T>){
    const operation=RuleActionableNativeSourceOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.session&&issued.session!==session||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||
      ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now())throw unavailable();
    issued.session??=session;
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).lean().exec();
    if(row?.data?.state!=='open'||policyHash(row.data.operation)!==policyHash(operation))throw unavailable();
    await this.nativeSourceCase(session,operation,'consume');const result=await work();
    const evaluationHash=await this.nativeSourceOwner?.nativeSourceResultHashInSession(session,operation,result);
    if(!evaluationHash||!/^[a-f0-9]{64}$/.test(evaluationHash)||pin.validUntil<=Date.now()||
      !await this.nativeSourceOwner!.assertNativeSourceInSession(session,operation,'consume'))throw unavailable();
    const unsigned={status:'committed' as const,evaluationHash,terminalHash:'0'.repeat(64)},terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},
      {$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session});
    if(changed.matchedCount!==1)throw unavailable();return result;
  }
  async clearUnenrolledNativeSourceSlot(raw:unknown){
    const operation=RuleActionableNativeSourceOperationV1Schema.parse(this.checked(raw));
    return this.transaction(operation.tenantId,async session=>{
      if(await this.records.findOne(this.scope(operation)).session(session).lean().exec()||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const changed=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'native-source-evaluation-slot',key:operation.milestoneId,
        'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{'data.attemptGeneration':1,fence:1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  async advanceNativeSourceSlot(raw:unknown){
    const operation=RuleActionableNativeSourceOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const record=await this.records.findOne(scope).session(session).lean().exec(),ack=RuleActionableReleaseResultV1Schema.safeParse({data:record?.data?.releaseAck}),terminal=RuleActionableOwnedTerminalV1Schema.safeParse(record?.data?.terminal);
      if(!record||!['aborted','committed'].includes(record.data?.state)||record.data.releasePending!==false||record.data.status!=='complete'||policyHash(record.data.operation)!==policyHash(operation)||!terminal.success||terminal.data.status!==record.data.state||
        ruleActionableTerminalHash(operation,terminal.data)!==terminal.data.terminalHash||!ack.success||ack.data.data.tenantId!==operation.tenantId||ack.data.data.operationId!==operation.operationId||ack.data.data.inputHash!==operation.inputHash||ack.data.data.terminal!==record.data.state||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const slot={tenantId:operation.tenantId,policyId:operation.policyId,kind:'native-source-evaluation-slot',key:operation.milestoneId};
      const existing=await this.records.findOne(slot).session(session).lean().exec();
      if(existing?.data?.attemptGeneration===operation.attemptGeneration+1&&!existing.data.inputHash&&!existing.data.operation)return true;
      const changed=await this.records.updateOne({...slot,'data.attemptGeneration':operation.attemptGeneration,'data.inputHash':operation.inputHash},{$inc:{'data.attemptGeneration':1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  private async healthCase(session:ClientSession,operation:RuleActionableHealthOperationV1,phase:'enroll'|'consume'){
    const scope={tenantId:operation.tenantId,policyId:operation.policyId};
    const headRow=await this.records.findOne({...scope,kind:'head',key:'head'}).session(session).lean().exec();
    const caseRow=await this.records.findOne({...scope,kind:'case',key:operation.caseId}).session(session).lean().exec();
    const revisionRow=await this.records.findOne({...scope,kind:'revision',key:String(operation.policyRevision)}).session(session).lean().exec();
    const slot=await this.records.findOne({...scope,kind:'health-evaluation-slot',key:operation.healthFactId}).session(session).lean().exec();
    const key=operation.healthFactId.startsWith('coverage-policy-fact:')?operation.healthFactId.slice('coverage-policy-fact:'.length):'';
    const evidence=await this.records.findOne({...scope,kind:'health-evidence',key}).session(session).lean().exec();
    const head=headRow?.data as Head|undefined,state=caseRow?.data as CaseState|undefined,policy=ResponsePolicyV1Schema.safeParse(revisionRow?.data),
      fact=PolicyFactSchema.safeParse(evidence?.data?.fact),proof=ExternalHistoricalCoverageProofSchema.safeParse(evidence?.data?.proof),reference=ActionableReferenceSchema.safeParse(evidence?.data?.reference);
    if(!head?.enabled||head.publishedRevision!==operation.policyRevision||operation.policyRevision<=policyWithdrawalCutoff(head)||!state||state.status!=='active'||
      state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||state.version!==operation.caseVersion||
      policyHash(state.facts)!==operation.factSnapshotHash||!policy.success||policyHash(policy.data)!==operation.policyHash||
      !fact.success||fact.data.id!==operation.healthFactId||policyHash(fact.data)!==operation.healthFactHash||fact.data.kind!=='external_alert'||fact.data.status!=='observed_interval'||
      !proof.success||policyHash(proof.data)!==operation.healthProofHash||proof.data.factHash!==operation.healthFactHash||proof.data.monitorRevision!==operation.sourceApprovalHash||
      !reference.success||reference.data.kind!=='source_actionable'||reference.data.id!==operation.sourceReferenceId||reference.data.hash!==operation.sourceReferenceHash||
      slot?.data?.attemptGeneration!==operation.attemptGeneration||slot.data.inputHash!==operation.inputHash||policyHash(slot.data.operation)!==policyHash(operation)||
      !this.nativeHealthOwner||!await this.nativeHealthOwner.assertHealthInSession(session,operation,phase))throw unavailable();
  }
  async enrollHealth(raw:unknown){
    const operation=RuleActionableHealthOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.healthCase(session,operation,'enroll');const existing=await this.records.findOne(scope).session(session).lean().exec();
      if(existing){if(policyHash(existing.data?.operation)!==policyHash(operation))throw unavailable();return existing.data.state;}
      const fenced=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'health-evaluation-slot',key:operation.healthFactId,'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{fence:1}},{session});
      if(fenced.matchedCount!==1)throw unavailable();
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});return 'open' as const;
    });
  }
  async clearUnenrolledHealthSlot(raw:unknown){
    const operation=RuleActionableHealthOperationV1Schema.parse(this.checked(raw));
    return this.transaction(operation.tenantId,async session=>{
      if(await this.records.findOne(this.scope(operation)).session(session).lean().exec()||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const changed=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'health-evaluation-slot',key:operation.healthFactId,
        'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{'data.attemptGeneration':1,fence:1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  async advanceHealthSlot(raw:unknown){
    const operation=RuleActionableHealthOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const record=await this.records.findOne(scope).session(session).lean().exec(),ack=RuleActionableReleaseResultV1Schema.safeParse({data:record?.data?.releaseAck}),terminal=RuleActionableOwnedTerminalV1Schema.safeParse(record?.data?.terminal);
      if(record?.data?.state!=='aborted'||record.data.releasePending!==false||record.data.status!=='complete'||policyHash(record.data.operation)!==policyHash(operation)||!terminal.success||terminal.data.status!=='aborted'||
        ruleActionableTerminalHash(operation,terminal.data)!==terminal.data.terminalHash||!ack.success||ack.data.data.tenantId!==operation.tenantId||ack.data.data.operationId!==operation.operationId||ack.data.data.inputHash!==operation.inputHash||ack.data.data.terminal!=='aborted'||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const slot={tenantId:operation.tenantId,policyId:operation.policyId,kind:'health-evaluation-slot',key:operation.healthFactId};
      const existing=await this.records.findOne(slot).session(session).lean().exec();
      if(existing?.data?.attemptGeneration===operation.attemptGeneration+1&&!existing.data.inputHash&&!existing.data.operation)return true;
      const changed=await this.records.updateOne({...slot,'data.attemptGeneration':operation.attemptGeneration,'data.inputHash':operation.inputHash},{$inc:{'data.attemptGeneration':1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  private async ledgerCase(session:ClientSession,operation:RuleActionableLedgerOperationV1,phase:'enroll'|'consume'){
    const scope={tenantId:operation.tenantId,policyId:operation.policyId};
    const headRow=await this.records.findOne({...scope,kind:'head',key:'head'}).session(session).lean().exec();
    const caseRow=await this.records.findOne({...scope,kind:'case',key:operation.caseId}).session(session).lean().exec();
    const revisionRow=await this.records.findOne({...scope,kind:'revision',key:String(operation.policyRevision)}).session(session).lean().exec();
    const slot=await this.records.findOne({...scope,kind:'ledger-evaluation-slot',key:operation.ledgerFactId}).session(session).lean().exec();
    const key=operation.ledgerFactId.startsWith('ledger-deadline-fact:')?operation.ledgerFactId.slice('ledger-deadline-fact:'.length):'';
    const evidence=await this.records.findOne({...scope,kind:'i3.ledger-historical-evidence',key}).session(session).lean().exec();
    const head=headRow?.data as Head|undefined,state=caseRow?.data as CaseState|undefined,policy=ResponsePolicyV1Schema.safeParse(revisionRow?.data),
      fact=PolicyFactSchema.safeParse(evidence?.data?.fact),reference=ActionableReferenceSchema.safeParse(evidence?.data?.reference);
    if(!head?.enabled||head.publishedRevision!==operation.policyRevision||operation.policyRevision<=policyWithdrawalCutoff(head)||!state||state.status!=='active'||
      state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||state.version!==operation.caseVersion||
      policyHash(state.facts)!==operation.factSnapshotHash||!policy.success||policyHash(policy.data)!==operation.policyHash||
      !fact.success||fact.data.id!==operation.ledgerFactId||policyHash(fact.data)!==operation.ledgerFactHash||fact.data.kind!=='ledger_overdue'||fact.data.status!=='observed_occurrence'||
      fact.data.historicalOccurrence?.receiptKey!==operation.ledgerReceiptKey||fact.data.historicalOccurrence?.receiptHash!==operation.ledgerReceiptHash||
      evidence?.data?.caseId!==operation.caseId||evidence?.data?.parentFactId!==operation.nativeParentFactId||evidence?.data?.parentFactHash!==operation.nativeParentFactHash||
      !reference.success||reference.data.kind!=='source_actionable'||reference.data.id!==operation.sourceReferenceId||reference.data.hash!==operation.sourceReferenceHash||
      slot?.data?.attemptGeneration!==operation.attemptGeneration||slot.data.inputHash!==operation.inputHash||policyHash(slot.data.operation)!==policyHash(operation)||
      !this.nativeLedgerOwner||!await this.nativeLedgerOwner.assertLedgerInSession(session,operation,phase))throw unavailable();
  }
  async enrollLedger(raw:unknown){
    const operation=RuleActionableLedgerOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.ledgerCase(session,operation,'enroll');const existing=await this.records.findOne(scope).session(session).lean().exec();
      if(existing){if(policyHash(existing.data?.operation)!==policyHash(operation))throw unavailable();return existing.data.state;}
      const fenced=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'ledger-evaluation-slot',key:operation.ledgerFactId,'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{fence:1}},{session});
      if(fenced.matchedCount!==1)throw unavailable();
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});return 'open' as const;
    });
  }
  async clearUnenrolledLedgerSlot(raw:unknown){
    const operation=RuleActionableLedgerOperationV1Schema.parse(this.checked(raw));
    return this.transaction(operation.tenantId,async session=>{
      if(await this.records.findOne(this.scope(operation)).session(session).lean().exec()||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const changed=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'ledger-evaluation-slot',key:operation.ledgerFactId,
        'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{'data.attemptGeneration':1,fence:1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  async advanceLedgerSlot(raw:unknown){
    const operation=RuleActionableLedgerOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const record=await this.records.findOne(scope).session(session).lean().exec(),ack=RuleActionableReleaseResultV1Schema.safeParse({data:record?.data?.releaseAck}),terminal=RuleActionableOwnedTerminalV1Schema.safeParse(record?.data?.terminal);
      if(record?.data?.state!=='aborted'||record.data.releasePending!==false||record.data.status!=='complete'||policyHash(record.data.operation)!==policyHash(operation)||!terminal.success||terminal.data.status!=='aborted'||
        ruleActionableTerminalHash(operation,terminal.data)!==terminal.data.terminalHash||!ack.success||ack.data.data.tenantId!==operation.tenantId||ack.data.data.operationId!==operation.operationId||ack.data.data.inputHash!==operation.inputHash||ack.data.data.terminal!=='aborted'||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const slot={tenantId:operation.tenantId,policyId:operation.policyId,kind:'ledger-evaluation-slot',key:operation.ledgerFactId};
      const existing=await this.records.findOne(slot).session(session).lean().exec();
      if(existing?.data?.attemptGeneration===operation.attemptGeneration+1&&!existing.data.inputHash&&!existing.data.operation)return true;
      const changed=await this.records.updateOne({...slot,'data.attemptGeneration':operation.attemptGeneration,'data.inputHash':operation.inputHash},{$inc:{'data.attemptGeneration':1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  private async visitCase(session:ClientSession,operation:RuleActionableVisitOperationV1,phase:'enroll'|'consume'){
    const scope={tenantId:operation.tenantId,policyId:operation.policyId};
    const headRow=await this.records.findOne({...scope,kind:'head',key:'head'}).session(session).lean().exec();
    const caseRow=await this.records.findOne({...scope,kind:'case',key:operation.caseId}).session(session).lean().exec();
    const revisionRow=await this.records.findOne({...scope,kind:'revision',key:String(operation.policyRevision)}).session(session).lean().exec();
    const slot=await this.records.findOne({...scope,kind:'visit-evaluation-slot',key:operation.visitFactId}).session(session).lean().exec();
    const key=operation.visitFactId.startsWith('visit-occurrence:')?operation.visitFactId.slice('visit-occurrence:'.length):'';
    const evidence=await this.records.findOne({...scope,kind:'visit-historical-evidence',key}).session(session).lean().exec();
    const head=headRow?.data as Head|undefined,state=caseRow?.data as CaseState|undefined,policy=ResponsePolicyV1Schema.safeParse(revisionRow?.data),
      fact=PolicyFactSchema.safeParse(evidence?.data?.fact),reference=ActionableReferenceSchema.safeParse(evidence?.data?.reference);
    if(!head?.enabled||head.publishedRevision!==operation.policyRevision||operation.policyRevision<=policyWithdrawalCutoff(head)||!state||state.status!=='active'||
      state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||state.version!==operation.caseVersion||
      policyHash(state.facts)!==operation.factSnapshotHash||!policy.success||policyHash(policy.data)!==operation.policyHash||
      !fact.success||fact.data.id!==operation.visitFactId||policyHash(fact.data)!==operation.visitFactHash||fact.data.kind!=='external_alert'||fact.data.status!=='observed_occurrence'||
      fact.data.historicalVisitOccurrence?.receiptKey!==operation.visitReceiptKey||fact.data.historicalVisitOccurrence?.receiptHash!==operation.visitReceiptHash||
      fact.data.historicalVisitOccurrence?.bindingHash!==operation.visitBindingHash||evidence?.data?.sourceApprovalHash!==operation.sourceApprovalHash||
      !reference.success||reference.data.kind!=='source_actionable'||reference.data.id!==operation.sourceReferenceId||reference.data.hash!==operation.sourceReferenceHash||
      slot?.data?.attemptGeneration!==operation.attemptGeneration||slot.data.inputHash!==operation.inputHash||policyHash(slot.data.operation)!==policyHash(operation)||
      !this.nativeVisitOwner||!await this.nativeVisitOwner.assertVisitInSession(session,operation,phase))throw unavailable();
  }
  async enrollVisit(raw:unknown){
    const operation=RuleActionableVisitOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.visitCase(session,operation,'enroll');const existing=await this.records.findOne(scope).session(session).lean().exec();
      if(existing){if(policyHash(existing.data?.operation)!==policyHash(operation))throw unavailable();return existing.data.state;}
      const fenced=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'visit-evaluation-slot',key:operation.visitFactId,'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{fence:1}},{session});
      if(fenced.matchedCount!==1)throw unavailable();
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});return 'open' as const;
    });
  }
  async clearUnenrolledVisitSlot(raw:unknown){
    const operation=RuleActionableVisitOperationV1Schema.parse(this.checked(raw));
    return this.transaction(operation.tenantId,async session=>{
      if(await this.records.findOne(this.scope(operation)).session(session).lean().exec()||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const changed=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'visit-evaluation-slot',key:operation.visitFactId,
        'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{'data.attemptGeneration':1,fence:1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  async advanceVisitSlot(raw:unknown){
    const operation=RuleActionableVisitOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const record=await this.records.findOne(scope).session(session).lean().exec(),ack=RuleActionableReleaseResultV1Schema.safeParse({data:record?.data?.releaseAck}),terminal=RuleActionableOwnedTerminalV1Schema.safeParse(record?.data?.terminal);
      if(record?.data?.state!=='aborted'||record.data.releasePending!==false||record.data.status!=='complete'||policyHash(record.data.operation)!==policyHash(operation)||!terminal.success||terminal.data.status!=='aborted'||
        ruleActionableTerminalHash(operation,terminal.data)!==terminal.data.terminalHash||!ack.success||ack.data.data.tenantId!==operation.tenantId||ack.data.data.operationId!==operation.operationId||ack.data.data.inputHash!==operation.inputHash||ack.data.data.terminal!=='aborted'||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const slot={tenantId:operation.tenantId,policyId:operation.policyId,kind:'visit-evaluation-slot',key:operation.visitFactId};
      const existing=await this.records.findOne(slot).session(session).lean().exec();
      if(existing?.data?.attemptGeneration===operation.attemptGeneration+1&&!existing.data.inputHash&&!existing.data.operation)return true;
      const changed=await this.records.updateOne({...slot,'data.attemptGeneration':operation.attemptGeneration,'data.inputHash':operation.inputHash},{$inc:{'data.attemptGeneration':1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  private async predicateCase(session:ClientSession,operation:RuleActionablePredicateTransitionOperationV1,phase:'enroll'|'consume'){
    const scope={tenantId:operation.tenantId,policyId:operation.policyId};
    const headRow=await this.records.findOne({...scope,kind:'head',key:'head'}).session(session).lean().exec();
    const caseRow=await this.records.findOne({...scope,kind:'case',key:operation.caseId}).session(session).lean().exec();
    const revisionRow=await this.records.findOne({...scope,kind:'revision',key:String(operation.policyRevision)}).session(session).lean().exec();
    const slot=await this.records.findOne({...scope,kind:'predicate-evaluation-slot',key:operation.pointFactId}).session(session).lean().exec();
    const evidence=await this.records.findOne({...scope,kind:'i3.predicate-transition-evidence',key:operation.pointFactId}).session(session).lean().exec();
    const head=headRow?.data as Head|undefined,state=caseRow?.data as CaseState|undefined,policy=ResponsePolicyV1Schema.safeParse(revisionRow?.data),
      fact=PolicyFactSchema.safeParse(evidence?.data?.fact),reference=ActionableReferenceSchema.safeParse(evidence?.data?.reference);
    if(!head?.enabled||head.publishedRevision!==operation.policyRevision||operation.policyRevision<=policyWithdrawalCutoff(head)||!state||state.status!=='active'||
      state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||state.version!==operation.caseVersion||
      policyHash(state.facts)!==operation.factSnapshotHash||!policy.success||policyHash(policy.data)!==operation.policyHash||!fact.success||
      fact.data.kind!=='rule'||fact.data.status!=='observed_occurrence'||fact.data.id!==operation.pointFactId||policyHash(fact.data)!==operation.pointFactHash||
      fact.data.tenantId!==operation.tenantId||fact.data.registryId!==operation.registryId||fact.data.sourceId!==operation.ruleId||fact.data.episodeId!==operation.episodeId||
      fact.data.predicateTransition?.milestoneId!==operation.milestoneId||fact.data.predicateTransition?.milestoneHash!==operation.milestoneHash||
      fact.data.predicateTransition?.checkpointId!==operation.checkpointId||fact.data.predicateTransition?.checkpointHash!==operation.checkpointHash||
      fact.data.predicateTransition?.predicateIndex!==operation.predicateIndex||fact.data.predicateTransition?.runGeneration!==operation.runGeneration||
      evidence?.data?.receiptHash!==operation.transitionReceiptHash||evidence?.data?.sourceEventId!==operation.sourceEventId||
      evidence?.data?.captureEventId!==operation.captureEventId||evidence?.data?.captureFrameHash!==operation.captureFrameHash||evidence?.data?.captureReceiptHash!==operation.captureReceiptHash||
      evidence?.data?.sourceCompletionHash!==operation.sourceCompletionHash||
      evidence?.data?.candidateSnapshotHash!==operation.candidateSnapshotHash||evidence?.data?.progressHash!==operation.progressHash||
      !reference.success||reference.data.kind!=='source_actionable'||reference.data.id!==operation.sourceReferenceId||reference.data.hash!==operation.sourceReferenceHash||
      slot?.data?.attemptGeneration!==operation.attemptGeneration||slot.data.inputHash!==operation.inputHash||policyHash(slot.data.operation)!==policyHash(operation)||
      !this.nativePredicateOwner||!await this.nativePredicateOwner.assertPredicateInSession(session,operation,phase))throw unavailable();
  }
  async enrollPredicate(raw:unknown){
    const operation=RuleActionablePredicateTransitionOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.predicateCase(session,operation,'enroll');const existing=await this.records.findOne(scope).session(session).lean().exec();
      if(existing){if(policyHash(existing.data?.operation)!==policyHash(operation))throw unavailable();return existing.data.state;}
      const fenced=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'predicate-evaluation-slot',key:operation.pointFactId,'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{fence:1}},{session});
      if(fenced.matchedCount!==1)throw unavailable();
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});return 'open' as const;
    });
  }
  async clearUnenrolledPredicateSlot(raw:unknown){
    const operation=RuleActionablePredicateTransitionOperationV1Schema.parse(this.checked(raw));
    return this.transaction(operation.tenantId,async session=>{
      if(await this.records.findOne(this.scope(operation)).session(session).lean().exec()||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const changed=await this.records.updateOne({tenantId:operation.tenantId,policyId:operation.policyId,kind:'predicate-evaluation-slot',key:operation.pointFactId,
        'data.inputHash':operation.inputHash,'data.attemptGeneration':operation.attemptGeneration},{$inc:{'data.attemptGeneration':1,fence:1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  async advancePredicateSlot(raw:unknown){
    const operation=RuleActionablePredicateTransitionOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const record=await this.records.findOne(scope).session(session).lean().exec(),ack=RuleActionableReleaseResultV1Schema.safeParse({data:record?.data?.releaseAck}),terminal=RuleActionableOwnedTerminalV1Schema.safeParse(record?.data?.terminal);
      if(record?.data?.state!=='aborted'||record.data.releasePending!==false||record.data.status!=='complete'||policyHash(record.data.operation)!==policyHash(operation)||!terminal.success||terminal.data.status!=='aborted'||
        ruleActionableTerminalHash(operation,terminal.data)!==terminal.data.terminalHash||!ack.success||ack.data.data.tenantId!==operation.tenantId||ack.data.data.operationId!==operation.operationId||ack.data.data.inputHash!==operation.inputHash||ack.data.data.terminal!=='aborted'||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const slot={tenantId:operation.tenantId,policyId:operation.policyId,kind:'predicate-evaluation-slot',key:operation.pointFactId};
      const existing=await this.records.findOne(slot).session(session).lean().exec();
      if(existing?.data?.attemptGeneration===operation.attemptGeneration+1&&!existing.data.inputHash&&!existing.data.operation)return true;
      const changed=await this.records.updateOne({...slot,'data.attemptGeneration':operation.attemptGeneration,'data.inputHash':operation.inputHash},{$inc:{'data.attemptGeneration':1},$unset:{'data.inputHash':'','data.operation':''}},{session});
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  /** Validate the exact due case against the retained owner state, in the caller's transaction. */
  private async timerCase(session:ClientSession,operation:RuleActionableTimerOperationV1,phase:'enroll'|'consume'|'recovery'='consume'){
    const scope={tenantId:operation.tenantId,policyId:operation.policyId};
    const headRow=await this.records.findOne({...scope,kind:'head',key:'head'}).session(session).maxTimeMS(3000).lean().exec();
    const caseRow=await this.records.findOne({...scope,kind:'case',key:operation.caseId}).session(session).maxTimeMS(3000).lean().exec();
    const revisionRow=await this.records.findOne({...scope,kind:'revision',key:String(operation.policyRevision)}).session(session).maxTimeMS(3000).lean().exec();
    const due=await this.records.findOne({...scope,kind:'i3.timer-due',key:operation.caseId}).session(session).maxTimeMS(3000).lean().exec();
    const head=headRow?.data as Head|undefined,state=caseRow?.data as CaseState|undefined,policy=ResponsePolicyV1Schema.safeParse(revisionRow?.data);
    if(!head?.enabled||!state||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||
      state.status!=='active'||state.revision!==operation.policyRevision||state.revision<=policyWithdrawalCutoff(head)||
      state.version!==operation.caseVersion||state.timerGeneration!==operation.timerGeneration||state.dueAt!==operation.dueAt||
      operation.dueAt>Date.now()||due?.data?.status!=='pending'||due.data.tenantId!==operation.tenantId||due.data.policyId!==operation.policyId||
      due.data.caseId!==operation.caseId||due.data.caseVersion!==operation.caseVersion||due.data.timerGeneration!==operation.timerGeneration||
      due.data.dueAt!==operation.dueAt||due.data.attemptGeneration!==operation.attemptGeneration||!policy.success||policy.data.tenantId!==operation.tenantId||policy.data.policyId!==operation.policyId||
      policy.data.revision!==operation.policyRevision||policyHash(policy.data)!==operation.policyHash||
      !Array.isArray(state.facts)||policyHash(state.facts)!==operation.factSnapshotHash)throw unavailable();
    const facts=state.facts.map(fact=>PolicyFactSchema.parse(fact));
    const nativeFacts=facts.filter(fact=>fact.kind==='rule'&&!!fact.checkpoint);
    const auxiliary=facts.filter(fact=>fact.kind==='external_alert'&&fact.status==='observed_interval'||fact.kind==='ledger_overdue'&&fact.status==='observed_occurrence');
    if(!nativeFacts.length||nativeFacts.length+auxiliary.length!==facts.length||Boolean(operation.auxiliaryProofHash)!==Boolean(auxiliary.length))throw unavailable();
    const actual=nativeFacts.map(fact=>({tenantId:fact.tenantId,registryId:fact.registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,
      streamGeneration:fact.checkpoint!.streamGeneration,decisionThrough:fact.checkpoint!.decisionThrough,
      checkpointId:fact.checkpoint!.id,checkpointHash:fact.checkpoint!.hash}));
    const unique=new Map(actual.map(value=>[ruleEpisodeHash(value),value]));
    const canonical=(values:unknown[])=>values.map(value=>ruleEpisodeHash(value)).sort();
    if(phase!=='recovery'&&(auxiliary.length>0||nativeFacts.some(fact=>fact.status!=='active')||(operation.immutableCuts?.length??0)>0||ruleEpisodeHash(canonical([...unique.values()]))!==ruleEpisodeHash(canonical(operation.heads)))&&
      (!this.nativeTimerOwner||!await this.nativeTimerOwner.assertInSession(session,operation,phase)))throw unavailable();
    return {state,policy:policy.data};
  }
  async enrollTimer(raw:unknown){
    const operation=RuleActionableTimerOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      await this.timerCase(session,operation,'enroll');
      const existing=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
      if(existing){if(ruleEpisodeHash(existing.data?.operation)!==ruleEpisodeHash(operation))throw unavailable();return existing.data.state;}
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});
      return 'open' as const;
    });
  }
  /** Advance only a fully released abort for the unchanged due case; never reopen a tombstone. */
  async advanceTimerSlot(raw:unknown){
    const operation=RuleActionableTimerOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const record=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
      const ack=RuleActionableReleaseResultV1Schema.safeParse({data:record?.data?.releaseAck});
      const terminal=RuleActionableOwnedTerminalV1Schema.safeParse(record?.data?.terminal);
      if(record?.data?.state!=='aborted'||record.data.releasePending!==false||record.data.status!=='complete'||
        ruleEpisodeHash(record.data.operation)!==ruleEpisodeHash(operation)||!terminal.success||terminal.data.status!=='aborted'||
        ruleActionableTerminalHash(operation,terminal.data)!==terminal.data.terminalHash||!ack.success||ack.data.data.tenantId!==operation.tenantId||
        ack.data.data.operationId!==operation.operationId||ack.data.data.inputHash!==operation.inputHash||ack.data.data.terminal!=='aborted')throw unavailable();
      return new MongoResponsePolicyStore(this.connection).inSession(operation.tenantId,operation.policyId,session,async()=>{
        const dueScope={tenantId:operation.tenantId,policyId:operation.policyId,kind:'i3.timer-due',key:operation.caseId};
        const due=await this.records.findOne(dueScope).session(session).maxTimeMS(3000).lean().exec();
        if(operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
        if(due?.data?.attemptGeneration===operation.attemptGeneration+1&&due.data.caseVersion===operation.caseVersion&&
          due.data.timerGeneration===operation.timerGeneration&&due.data.dueAt===operation.dueAt){
          await this.timerCase(session,{...operation,attemptGeneration:operation.attemptGeneration+1},'recovery');return true;
        }
        await this.timerCase(session,operation,'recovery');
        const changed=await this.records.updateOne({...dueScope,'data.status':'pending','data.caseVersion':operation.caseVersion,
          'data.timerGeneration':operation.timerGeneration,'data.dueAt':operation.dueAt,'data.attemptGeneration':operation.attemptGeneration},
          {$inc:{'data.attemptGeneration':1},$set:{'data.nextAttemptAt':Date.now()}},{session}).exec();
        if(changed.matchedCount!==1)throw unavailable();return true;
      });
    });
  }
  /** Enroll only the exact immutable cut snapshot already retained by its owner. */
  async enrollCut(raw:unknown){
    const operation=RuleActionableCutOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const slotScope={tenantId:operation.tenantId,policyId:occurrencePolicyId(operation.occurrenceId),kind:'i4.configured-cut-slot',key:'current'};
      const slot=await this.records.findOne(slotScope).session(session).maxTimeMS(3000).lean().exec();
      if(!slot||slot.data?.attemptGeneration!==operation.attemptGeneration||slot.data?.inputHash!==operation.inputHash||
        ruleEpisodeHash(slot.data?.operation)!==ruleEpisodeHash(operation))throw unavailable();
      const existing=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
      if(existing){if(ruleEpisodeHash(existing.data?.operation)!==ruleEpisodeHash(operation))throw unavailable();return existing.data.state;}
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',nextAttemptAt:Date.now()+30000,releasePending:false}}],{session});
      return 'open' as const;
    });
  }
  /** Only a released aborted operation permits a later immutable attempt. */
  async advanceCutSlot(raw:unknown){
    const operation=RuleActionableCutOperationV1Schema.parse(this.checked(raw)),scope=this.scope(operation);
    return this.transaction(operation.tenantId,async session=>{
      const record=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
      const ack=RuleActionableReleaseResultV1Schema.safeParse({data:record?.data?.releaseAck});
      const terminal=RuleActionableOwnedTerminalV1Schema.safeParse(record?.data?.terminal);
      if(record?.data?.state!=='aborted'||record.data.releasePending!==false||record.data.status!=='complete'||
        ruleEpisodeHash(record.data.operation)!==ruleEpisodeHash(operation)||!terminal.success||terminal.data.status!=='aborted'||
        ruleActionableTerminalHash(operation,terminal.data)!==terminal.data.terminalHash||!ack.success||
        ack.data.data.tenantId!==operation.tenantId||ack.data.data.operationId!==operation.operationId||
        ack.data.data.inputHash!==operation.inputHash||ack.data.data.terminal!=='aborted'||operation.attemptGeneration>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const slotScope={tenantId:operation.tenantId,policyId:occurrencePolicyId(operation.occurrenceId),kind:'i4.configured-cut-slot',key:'current'};
      const slot=await this.records.findOne(slotScope).session(session).lean().exec();
      if(slot?.data?.attemptGeneration===operation.attemptGeneration+1)return true;
      const changed=await this.records.updateOne({...slotScope,'data.attemptGeneration':operation.attemptGeneration,
        'data.inputHash':operation.inputHash},{$inc:{'data.attemptGeneration':1},$unset:{'data.operation':1,'data.inputHash':1}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();return true;
    });
  }
  async withCutPin<T>(raw:unknown,pin:RuleActionablePinV1,work:()=>Promise<T>){
    const operation=RuleActionableCutOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!issued||issued.cutLease||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin))throw unavailable();
    issued.cutLease=true;
    try{return await work();}finally{this.issued.delete(pin);}
  }
  /** The owner callback must reconstruct and retain the verified cut in this same session. */
  async consumeCutInSession(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,work:()=>Promise<unknown>){
    const operation=RuleActionableCutOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued?.cutLease||(issued.session&&issued.session!==session)||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||
      ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now())throw unavailable();
    issued.session??=session;
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    const slot=await this.records.findOne({tenantId:operation.tenantId,policyId:occurrencePolicyId(operation.occurrenceId),
      kind:'i4.configured-cut-slot',key:'current'}).session(session).maxTimeMS(3000).lean().exec();
    if(slot?.data?.inputHash!==operation.inputHash||slot.data.attemptGeneration!==operation.attemptGeneration||
      ruleEpisodeHash(slot.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    const cut=ClosedOccurrenceSchema.parse(await work());
    if(pin.validUntil<=Date.now()||cut.validUntil<=Date.now()||occurrenceId(cut.trigger)!==operation.occurrenceId||
      cut.trigger.tenantId!==operation.tenantId||
      (cut.trigger.kind==='source_event'&&cut.trigger.causalActionId!==operation.sourceCausalActionId)||
      ruleEpisodeHash(cut.trigger)!==operation.triggerHash)throw unavailable();
    const retained=await this.records.findOne({tenantId:operation.tenantId,policyId:occurrencePolicyId(operation.occurrenceId),
      kind:'i4.configured-cut',key:'original'}).session(session).maxTimeMS(3000).lean().exec();
    if(ruleEpisodeHash(retained?.data)!==ruleEpisodeHash(cut))throw unavailable();
    const unsigned={status:'committed' as const,cutHash:ruleEpisodeHash(cut),terminalHash:'0'.repeat(64)};
    const terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},
      {$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
    if(changed.matchedCount!==1)throw unavailable();return cut;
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
      ruleEpisodeHash(pin.immutableCuts??[])!==ruleEpisodeHash('immutableCuts' in operation?operation.immutableCuts??[]:[])||
      pin.issuedAt>now||pin.validUntil<=now)throw unavailable();
    this.issued.set(pin,{operationHash:ruleEpisodeHash(operation),pinHash:ruleEpisodeHash(pin)});return pin;
  }
  /** Revalidate the already-issued pin outside Mongo; never issue or substitute a new capability. */
  async revalidateExistingPin(raw:unknown,pin:RuleActionablePinV1){
    const operation=this.checked(raw),issued=this.issued.get(pin),now=Date.now();
    if(!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||pin.validUntil<=now||
      ruleActionablePinHash(pin)!==pin.pinHash)throw unavailable();
    const request={tenantId:operation.tenantId,internalToken:this.token(),operation,expectedExistingPinHash:pin.pinHash};
    const response=RuleActionableAcquireResultV1Schema.parse(await firstValueFrom(this.owner().send({cmd:RULE_ACTIONABLE_PIN_COMMANDS.acquire},request).pipe(timeout(5000))));
    if(ruleEpisodeHash(response.data)!==ruleEpisodeHash(pin)||pin.validUntil<=Date.now())throw unavailable();
  }
  /** Commit one health-triggered evaluation and its genuine native pin terminal atomically. */
  async consumeHealthInSession(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,work:(tx:PolicyTransaction)=>Promise<{status:string}>) {
    const operation=RuleActionableHealthOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    await this.healthCase(session,operation,'consume');const actionableIds:string[]=[];let result:{status:string}|undefined;
    await new MongoResponsePolicyStore(this.connection).inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const wrapped:PolicyTransaction={...tx,put:async(kind,key,data)=>{if(kind==='actionable')throw unavailable();await tx.put(kind,key,data);},append:async(kind,key,data)=>{
        if(kind==='actionable'){if(actionableIds.length>=64||actionableIds.includes(key)||await tx.get(kind,key)!==null)throw unavailable();actionableIds.push(key);}await tx.append(kind,key,data);}};
      result=await work(wrapped);if(result.status!=='accepted')throw unavailable();
    });
    const policyScope={tenantId:operation.tenantId,policyId:operation.policyId};
    const current=await this.records.findOne({...policyScope,kind:'case',key:operation.caseId}).session(session).lean().exec(),state=current?.data as CaseState|undefined;
    const receipt=await this.records.findOne({...policyScope,kind:'external-receipt',key:operation.healthFactId}).session(session).lean().exec();
    if(!state||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||
      state.version!==operation.caseVersion+1||receipt?.data?.status!=='accepted'||receipt.data.hash!==operation.healthFactHash)throw unavailable();
    const trace=await this.records.findOne({...policyScope,kind:'trace',key:`${state.id}:${state.version}`}).session(session).lean().exec();if(!trace)throw unavailable();
    const actionables=[];for(const id of actionableIds){const saved=await this.records.findOne({...policyScope,kind:'actionable',key:id}).session(session).lean().exec();
      if(!saved||saved.data?.id!==id||saved.data?.tenantId!==operation.tenantId||saved.data?.policyId!==operation.policyId||saved.data?.caseId!==operation.caseId||saved.data?.policyRevision!==operation.policyRevision)throw unavailable();
      actionables.push({id,hash:policyHash(saved.data)});}
    if(pin.validUntil<=Date.now())throw unavailable();
    const evaluationHash=ruleEpisodeHash({case:state,trace:trace.data,actionables:actionables.sort((a,b)=>a.id.localeCompare(b.id)),healthFactHash:operation.healthFactHash,healthProofHash:operation.healthProofHash});
    const unsigned={status:'committed' as const,evaluationHash,terminalHash:'0'.repeat(64)},terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},{$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session});
    if(changed.matchedCount!==1)throw unavailable();return {result:result!,evaluationHash,terminal};
  }
  /** Commit one ledger-triggered evaluation and its genuine native pin terminal atomically. */
  async consumeLedgerInSession(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,work:(tx:PolicyTransaction)=>Promise<{status:string}>) {
    const operation=RuleActionableLedgerOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    await this.ledgerCase(session,operation,'consume');const actionableIds:string[]=[];let result:{status:string}|undefined;
    await new MongoResponsePolicyStore(this.connection).inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const wrapped:PolicyTransaction={...tx,put:async(kind,key,data)=>{if(kind==='actionable')throw unavailable();await tx.put(kind,key,data);},append:async(kind,key,data)=>{
        if(kind==='actionable'){if(actionableIds.length>=64||actionableIds.includes(key)||await tx.get(kind,key)!==null)throw unavailable();actionableIds.push(key);}await tx.append(kind,key,data);}};
      result=await work(wrapped);if(result.status!=='accepted')throw unavailable();
    });
    const policyScope={tenantId:operation.tenantId,policyId:operation.policyId};
    const current=await this.records.findOne({...policyScope,kind:'case',key:operation.caseId}).session(session).lean().exec(),state=current?.data as CaseState|undefined;
    const receipt=await this.records.findOne({...policyScope,kind:'external-receipt',key:operation.ledgerFactId}).session(session).lean().exec();
    if(!state||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||
      state.version!==operation.caseVersion+1||receipt?.data?.status!=='accepted'||receipt.data.hash!==operation.ledgerFactHash)throw unavailable();
    const trace=await this.records.findOne({...policyScope,kind:'trace',key:`${state.id}:${state.version}`}).session(session).lean().exec();if(!trace)throw unavailable();
    const actionables=[];for(const id of actionableIds){const saved=await this.records.findOne({...policyScope,kind:'actionable',key:id}).session(session).lean().exec();
      if(!saved||saved.data?.id!==id||saved.data?.tenantId!==operation.tenantId||saved.data?.policyId!==operation.policyId||saved.data?.caseId!==operation.caseId||saved.data?.policyRevision!==operation.policyRevision)throw unavailable();
      actionables.push({id,hash:policyHash(saved.data)});}
    if(pin.validUntil<=Date.now())throw unavailable();
    const evaluationHash=ruleEpisodeHash({case:state,trace:trace.data,actionables:actionables.sort((a,b)=>a.id.localeCompare(b.id)),ledgerFactHash:operation.ledgerFactHash,ledgerReceiptHash:operation.ledgerReceiptHash});
    const unsigned={status:'committed' as const,evaluationHash,terminalHash:'0'.repeat(64)},terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},{$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session});
    if(changed.matchedCount!==1)throw unavailable();return {result:result!,evaluationHash,terminal};
  }
  /** Commit one predicate-transition-triggered evaluation and its genuine native pin terminal atomically. */
  /** Commit one visit-triggered evaluation and its genuine native pin terminal atomically. */
  async consumeVisitInSession(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,work:(tx:PolicyTransaction)=>Promise<{status:string}>) {
    const operation=RuleActionableVisitOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    await this.visitCase(session,operation,'consume');const actionableIds:string[]=[];let result:{status:string}|undefined;
    await new MongoResponsePolicyStore(this.connection).inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const wrapped:PolicyTransaction={...tx,put:async(kind,key,data)=>{if(kind==='actionable')throw unavailable();await tx.put(kind,key,data);},append:async(kind,key,data)=>{
        if(kind==='actionable'){if(actionableIds.length>=64||actionableIds.includes(key)||await tx.get(kind,key)!==null)throw unavailable();actionableIds.push(key);}await tx.append(kind,key,data);}};
      result=await work(wrapped);if(result.status!=='accepted')throw unavailable();
    });
    const policyScope={tenantId:operation.tenantId,policyId:operation.policyId};
    const current=await this.records.findOne({...policyScope,kind:'case',key:operation.caseId}).session(session).lean().exec(),state=current?.data as CaseState|undefined;
    const receipt=await this.records.findOne({...policyScope,kind:'external-receipt',key:operation.visitFactId}).session(session).lean().exec();
    if(!state||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||
      state.version!==operation.caseVersion+1||receipt?.data?.status!=='accepted'||receipt.data.hash!==operation.visitFactHash)throw unavailable();
    const trace=await this.records.findOne({...policyScope,kind:'trace',key:`${state.id}:${state.version}`}).session(session).lean().exec();if(!trace)throw unavailable();
    const actionables=[];for(const id of actionableIds){const saved=await this.records.findOne({...policyScope,kind:'actionable',key:id}).session(session).lean().exec();
      if(!saved||saved.data?.id!==id||saved.data?.tenantId!==operation.tenantId||saved.data?.policyId!==operation.policyId||saved.data?.caseId!==operation.caseId||saved.data?.policyRevision!==operation.policyRevision)throw unavailable();
      actionables.push({id,hash:policyHash(saved.data)});}
    if(pin.validUntil<=Date.now())throw unavailable();
    const evaluationHash=ruleEpisodeHash({case:state,trace:trace.data,actionables:actionables.sort((a,b)=>a.id.localeCompare(b.id)),visitFactHash:operation.visitFactHash,visitReceiptHash:operation.visitReceiptHash,visitBindingHash:operation.visitBindingHash,sourceApprovalHash:operation.sourceApprovalHash});
    const unsigned={status:'committed' as const,evaluationHash,terminalHash:'0'.repeat(64)},terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},{$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session});
    if(changed.matchedCount!==1)throw unavailable();return {result:result!,evaluationHash,terminal};
  }
  async consumePredicateInSession(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,work:(tx:PolicyTransaction)=>Promise<{status:string}>) {
    const operation=RuleActionablePredicateTransitionOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    await this.predicateCase(session,operation,'consume');const actionableIds:string[]=[];let result:{status:string}|undefined;
    await new MongoResponsePolicyStore(this.connection).inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const wrapped:PolicyTransaction={...tx,put:async(kind,key,data)=>{if(kind==='actionable')throw unavailable();await tx.put(kind,key,data);},append:async(kind,key,data)=>{
        if(kind==='actionable'){if(actionableIds.length>=64||actionableIds.includes(key)||await tx.get(kind,key)!==null)throw unavailable();actionableIds.push(key);}await tx.append(kind,key,data);}};
      result=await work(wrapped);if(result.status!=='accepted')throw unavailable();
    });
    const policyScope={tenantId:operation.tenantId,policyId:operation.policyId};
    const current=await this.records.findOne({...policyScope,kind:'case',key:operation.caseId}).session(session).lean().exec(),state=current?.data as CaseState|undefined;
    const receipt=await this.records.findOne({...policyScope,kind:'i3.predicate-receipt',key:operation.pointFactId}).session(session).lean().exec();
    if(!state||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||state.revision!==operation.policyRevision||
      state.version!==operation.caseVersion+1||receipt?.data?.status!=='accepted'||receipt.data.hash!==operation.pointFactHash)throw unavailable();
    const trace=await this.records.findOne({...policyScope,kind:'trace',key:`${state.id}:${state.version}`}).session(session).lean().exec();if(!trace)throw unavailable();
    const actionables=[];for(const id of actionableIds){const saved=await this.records.findOne({...policyScope,kind:'actionable',key:id}).session(session).lean().exec();
      if(!saved||saved.data?.id!==id||saved.data?.tenantId!==operation.tenantId||saved.data?.policyId!==operation.policyId||saved.data?.caseId!==operation.caseId||saved.data?.policyRevision!==operation.policyRevision)throw unavailable();
      actionables.push({id,hash:policyHash(saved.data)});}
    if(pin.validUntil<=Date.now())throw unavailable();
    const evaluationHash=ruleEpisodeHash({case:state,trace:trace.data,actionables:actionables.sort((a,b)=>a.id.localeCompare(b.id)),pointFactHash:operation.pointFactHash,transitionReceiptHash:operation.transitionReceiptHash});
    const unsigned={status:'committed' as const,evaluationHash,terminalHash:'0'.repeat(64)},terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},{$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session});
    if(changed.matchedCount!==1)throw unavailable();return {result:result!,evaluationHash,terminal};
  }
  /** Commit a timer evaluation and its pin terminal in the same owner transaction. */
  async consumeTimerInSession(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,
    work:(tx:PolicyTransaction)=>Promise<void>){
    const operation=RuleActionableTimerOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||
      ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    await this.timerCase(session,operation);
    const nativePrepared=!!this.nativeTimerOwner&&await this.nativeTimerOwner.assertInSession(session,operation,'consume');
    const actionableIds:string[]=[];
    await new MongoResponsePolicyStore(this.connection).inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const wrapped:PolicyTransaction={...tx,put:async(kind,key,data)=>{if(kind==='actionable')throw unavailable();await tx.put(kind,key,data);},append:async(kind,key,data)=>{
        if(kind==='actionable'){
          if(actionableIds.length>=64||actionableIds.includes(key)||await tx.get(kind,key)!==null)throw unavailable();
          actionableIds.push(key);
        }
        await tx.append(kind,key,data);
      }};
      const caseRow=await tx.get<CaseState>('case',operation.caseId);
      const stages=Object.keys(caseRow?.stages??{});
      const parentId=stages.length===1?`response-occurrence:${policyHash([operation.caseId,stages[0],null])}`:null;
      const origin=parentId?await tx.get<any>('i4.policy-actionable-origin',parentId):null;
      if(origin&&!nativePrepared){
        const identity=PolicyProgressIdentitySchema.parse(origin.identity),parent=ActionableFactSchema.parse(await tx.get('actionable',parentId!));
        const sourceScope={tenantId:operation.tenantId,policyId:sourceControlPolicyId(operation.tenantId)};
        const snapshot=await this.records.findOne({...sourceScope,kind:'i4.policy-candidates',key:identity.causalActionId}).session(session).lean().exec();
        const completion=await this.records.findOne({...sourceScope,kind:SOURCE_COMPLETION_KIND,key:identity.causalActionId}).session(session).lean().exec();
        const join=await this.records.findOne({tenantId:operation.tenantId,policyId:origin.source?.policyId,kind:'i4.configured-effect-pending',key:origin.source?.key}).session(session).lean().exec();
        if(origin.version!==1||identity.tenantId!==operation.tenantId||identity.policyId!==operation.policyId||parent.kind!=='stage'||
          parent.tenantId!==operation.tenantId||parent.policyId!==operation.policyId||parent.caseId!==operation.caseId||
          parent.policyRevision!==operation.policyRevision||parent.id!==parentId||origin.parentId!==parent.id||origin.parentHash!==ruleEpisodeHash(parent)||
          origin.source?.causalActionId!==identity.causalActionId||origin.sourceCompletionHash!==ruleEpisodeHash(completion?.data)||
          origin.snapshotHash!==ruleEpisodeHash(snapshot?.data)||origin.joinHash!==ruleEpisodeHash(join?.data)||join?.data?.status!=='joined')throw unavailable();
        await new ConfiguredPolicyProgress(this.connection).continueTimer(wrapped,identity,PolicyCandidateSnapshotSchema.parse(snapshot?.data),work);
      }else await work(wrapped);
    });
    const policyScope={tenantId:operation.tenantId,policyId:operation.policyId};
    const current=await this.records.findOne({...policyScope,kind:'case',key:operation.caseId}).session(session).maxTimeMS(3000).lean().exec();
    const state=current?.data as CaseState|undefined;
    if(!state||state.id!==operation.caseId||state.tenantId!==operation.tenantId||state.policyId!==operation.policyId||
      state.revision!==operation.policyRevision||state.version!==operation.caseVersion+1||state.timerGeneration!==operation.timerGeneration+1)throw unavailable();
    const traceKey=`${state.id}:${state.version}`;
    const trace=await this.records.findOne({...policyScope,kind:'trace',key:traceKey}).session(session).maxTimeMS(3000).lean().exec();
    if(!trace)throw unavailable();
    const actionables=[];
    for(const id of actionableIds){
      const row=await this.records.findOne({...policyScope,kind:'actionable',key:id}).session(session).maxTimeMS(3000).lean().exec();
      if(!row||row.data?.id!==id||row.data?.tenantId!==operation.tenantId||row.data?.policyId!==operation.policyId||
        row.data?.caseId!==operation.caseId||row.data?.policyRevision!==operation.policyRevision)throw unavailable();
      actionables.push({id,hash:policyHash(row.data)});
    }
    if(pin.validUntil<=Date.now())throw unavailable();
    const evaluationHash=ruleEpisodeHash({case:state,trace:trace.data,actionables:actionables.sort((a,b)=>a.id.localeCompare(b.id))});
    const unsigned={status:'committed' as const,evaluationHash,terminalHash:'0'.repeat(64)};
    const terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},
      {$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
    if(changed.matchedCount!==1)throw unavailable();return {evaluationHash,terminal};
  }
  /** The existing notification owner must separately fence its actual cut, trigger and recipient.
   * This operation only couples its pin to that owner's same-session decision and job. */
  async consumeInSession<T>(session:ClientSession,raw:unknown,pin:RuleActionablePinV1,decisionKey:string,work:()=>Promise<T>){
    const operation=RuleActionableOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||ruleActionablePinHash(pin)!==pin.pinHash||
      pin.validUntil<=Date.now())throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).maxTimeMS(3000).lean().exec();
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation))throw unavailable();
    await this.attempt(session,operation,decisionKey);
    const result=await work(),decision=await this.attempt(session,operation,decisionKey);
    if(pin.validUntil<=Date.now())throw unavailable();
    await this.assertQueuedDecisionInSession(session,operation.tenantId,decisionKey,decision);
    const decisionHash=ruleEpisodeHash(decision),unsigned={status:'committed' as const,decisionHash,terminalHash:'0'.repeat(64)};
    const terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
    const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},
      {$set:{'data.state':'committed','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
    if(changed.matchedCount!==1)throw unavailable();return result;
  }
  private async assertQueuedDecisionInSession(session:ClientSession,tenantId:string,decisionKey:string,decision:NotificationDecision){
    if(decision.status!=='admitting'||!this.connection.models[DeliveryJobEntity.name])throw unavailable();
    if(!this.connection.models[NotificationRoutingEntity.name]||!this.connection.models[AlertTypeEntity.name])throw unavailable();
    const routing=new NotificationRoutingService(this.connection.model(NotificationRoutingEntity.name) as never,this.connection.model(AlertTypeEntity.name) as never);
    const book=await routing.readVersioned(tenantId),recipients=book?.recipients.filter(item=>item.id===decision.recipientKey&&item.channel===decision.channel)??[];
    const recipient=recipients[0];
    if(!book||recipients.length!==1||recipient.i4Binding?.consent!=='opted_in'||recipient.i4Binding.principalId!==decision.recipient?.recipientRef||
      book.routingRevision!==decision.recipient.revision||book.routingAuthorityRef!==decision.recipient.authorityRef||!await routing.assertVersionInSession(session,book))throw unavailable();
    const recipientHash=hashDeliveryRecipient(decision.channel==='whatsapp'?recipient.contact.replace(/^whatsapp:/i,'').replace(/^\+/,''):recipient.contact);
    const idempotencyKey=deliveryStorageIdempotencyKey({tenantId:tenantId,sourceDomain:'alerts',sourceId:decisionKey,channel:decision.channel,recipientHash});
    const job=await this.connection.model<DeliveryJobEntity>(DeliveryJobEntity.name).findOne({tenantId:tenantId,
      sourceDomain:'alerts',sourceId:decisionKey,idempotencyKey,recipientHash,channel:decision.channel,status:'queued',
      providerAcceptanceState:'not_started','i4Reference.decisionKey':decisionKey,
      'i4Reference.recipientId':decision.recipientKey,'i4Reference.principalId':recipient.i4Binding.principalId,'i4Reference.routingRevision':book.routingRevision,
      'payload.notificationDecision.occurrenceId':decision.occurrenceId,'payload.notificationDecision.recipientKey':decision.recipientKey,
      'payload.notificationDecision.payloadHash':decision.payloadHash})
      .session(session).maxTimeMS(3000).lean().exec();
    if(!job)throw unavailable();
  }
  private async historicalAttempt(session:ClientSession,operation:RuleActionableCutOperationV1,decisionKey:string,rawCut:ClosedOccurrence){
    const cut=ClosedOccurrenceSchema.parse(rawCut),id=occurrenceId(cut.trigger),canonical=(value:ClosedOccurrence)=>ruleEpisodeHash({trigger:value.trigger,reasonCut:value.reasonCut,reasons:value.reasons});
    if(!session.inTransaction()||operation.tenantId!==cut.trigger.tenantId||operation.occurrenceId!==id||operation.triggerHash!==ruleEpisodeHash(cut.trigger)||cut.validUntil<=Date.now())throw unavailable();
    const scope={tenantId:operation.tenantId,policyId:occurrencePolicyId(id)},headRow=await this.records.findOne({...scope,kind:'i4.intent',key:'head'}).session(session).lean().exec();
    const row=await this.records.findOne({...scope,kind:'i4.decision',key:decisionKey}).session(session).lean().exec(),decision=row?.data as NotificationDecision|undefined;
    const head=headRow?.data as RoutingHead|undefined;
    if(!head?.cut||head.status!=='resolved'||!head.decisionKeys?.includes(decisionKey)||canonical(head.cut)!==canonical(cut)||
      !decision||decision.tenantId!==operation.tenantId||decision.occurrenceId!==id||decision.key!==decisionKey||decision.cutHash!==canonical(cut)||
      deriveDecisionKey(operation.tenantId,id,decision.recipientKey,decision.channel)!==decisionKey)throw unavailable();return decision;
  }
  private historicalDecisionScope(decision:NotificationDecision){return ruleEpisodeHash([decision.tenantId,decision.key,decision.occurrenceId,
    decision.recipientKey,decision.channel,decision.payloadHash,decision.cutHash,decision.recipient]);}
  async enrollHistoricalAdmission(raw:RuleActionableCutOperationV1,decisionKey:string,cut:ClosedOccurrence){
    const operation=RuleActionableCutOperationV1Schema.parse(this.checked(raw));
    if(!this.historicalAdmissionOwner)throw unavailable();
    return this.transaction(operation.tenantId,async session=>{
      const decision=await this.historicalAttempt(session,operation,decisionKey,cut),cutHash=ruleEpisodeHash(cut);
      if(operation.operationId!==`configured-historical-admission:${ruleEpisodeHash([decision.tenantId,decision.occurrenceId,decision.key,decision.revision,cutHash])}`||
        operation.attemptGeneration!==decision.revision)throw unavailable();
      const scope=this.scope(operation),existing=await this.records.findOne(scope).session(session).lean().exec();
      if(existing)throw unavailable();
      await this.records.create([{...scope,data:{operation,state:'open',status:'pending',releasePending:false,nextAttemptAt:Date.now()+30000,
        historicalAdmission:{decisionKey,cutHash,decisionScopeHash:this.historicalDecisionScope(decision),enrollmentRevision:decision.revision}}}],{session});
    });
  }
  async consumeHistoricalAdmissionInSession<T>(session:ClientSession,raw:RuleActionableCutOperationV1,pin:RuleActionablePinV1,decisionKey:string,cut:ClosedOccurrence,work:()=>Promise<T>):Promise<T>{
    const operation=RuleActionableCutOperationV1Schema.parse(this.checked(raw)),issued=this.issued.get(pin);
    if(!session.inTransaction()||!issued||issued.operationHash!==ruleEpisodeHash(operation)||issued.pinHash!==ruleEpisodeHash(pin)||
      ruleActionablePinHash(pin)!==pin.pinHash||pin.validUntil<=Date.now()||!this.historicalAdmissionOwner)throw unavailable();
    await touchActiveAlertsTenant(this.connection,session,operation.tenantId);
    const scope=this.scope(operation),row=await this.records.findOne(scope).session(session).lean().exec(),seal=row?.data?.historicalAdmission;
    const before=await this.historicalAttempt(session,operation,decisionKey,cut);
    if(row?.data?.state!=='open'||ruleEpisodeHash(row.data.operation)!==ruleEpisodeHash(operation)||seal?.decisionKey!==decisionKey||
      seal.cutHash!==ruleEpisodeHash(cut)||seal.decisionScopeHash!==this.historicalDecisionScope(before)||before.status!=='admitting'||
      before.revision!==seal.enrollmentRevision+1||!await new MongoNotificationDecisionStore(this.connection).inSession(operation.tenantId,operation.occurrenceId,session,
        tx=>this.historicalAdmissionOwner!.assertInSession(tx,operation,decisionKey,cut)))throw unavailable();
    const result=await work(),decision=await this.historicalAttempt(session,operation,decisionKey,cut);
    if(pin.validUntil<=Date.now()||seal.decisionScopeHash!==this.historicalDecisionScope(decision)||
      !await new MongoNotificationDecisionStore(this.connection).inSession(operation.tenantId,operation.occurrenceId,session,
        tx=>this.historicalAdmissionOwner!.assertInSession(tx,operation,decisionKey,cut)))throw unavailable();
    await this.assertQueuedDecisionInSession(session,operation.tenantId,decisionKey,decision);
    const unsigned={status:'committed' as const,cutHash:seal.cutHash,terminalHash:'0'.repeat(64)},terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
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
      if(row.data.providerExecution?.phase==='executing'||row.data.providerExecution?.outcome==='indeterminate')throw unavailable();
      if(row.data.state==='aborted')return row.data.terminal;
      if(row.data.state!=='open')throw unavailable();
      const abortHash=ruleEpisodeHash([operation.tenantId,operation.operationId,operation.inputHash,'recovery-abort']);
      const unsigned={status:'aborted' as const,abortHash,terminalHash:'0'.repeat(64)};
      const terminal={...unsigned,terminalHash:ruleActionableTerminalHash(operation,unsigned)};
      const changed=await this.records.updateOne({...scope,'data.state':'open','data.operation.inputHash':operation.inputHash},
        {$set:{'data.state':'aborted','data.status':'pending','data.terminal':terminal,'data.releasePending':true,'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
      if(changed.matchedCount!==1)throw unavailable();return terminal;
    },true);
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
    // This exact terminal acknowledgement clears the Analytics pin/tombstone only;
    // it does not enqueue or activate notification work during purge quiesce.
    const operation=this.checked(raw),current=await this.status({tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash});
    if(!current.data||current.data.status==='open'||!current.data.terminal)throw unavailable();
    await this.transaction(operation.tenantId,async()=>undefined,true);
    const response=RuleActionableReleaseResultV1Schema.parse(await firstValueFrom(this.owner().send({cmd:RULE_ACTIONABLE_PIN_COMMANDS.release},
      {tenantId:operation.tenantId,internalToken:this.token(),operationId:operation.operationId,inputHash:operation.inputHash,terminal:current.data.status}).pipe(timeout(5000))));
    if(response.data.tenantId!==operation.tenantId||response.data.operationId!==operation.operationId||response.data.inputHash!==operation.inputHash||response.data.terminal!==current.data.status)throw unavailable();
    await this.transaction(operation.tenantId,async session=>{
      const row=await this.records.findOne(this.scope(operation)).session(session).lean().exec(),reconciliation=row?.data?.providerExecution?.outcome==='indeterminate';
      const changed=await this.records.updateOne({...this.scope(operation),'data.state':current.data!.status,'data.terminal.terminalHash':current.data!.terminal!.terminalHash},
        reconciliation?{$set:{'data.releasePending':false,'data.status':'reconciliation','data.releaseAck':response.data,'data.nextAttemptAt':Date.now()+30000}}:
        {$set:{'data.releasePending':false,'data.status':'complete','data.releaseAck':response.data},$unset:{'data.nextAttemptAt':1}},{session}).exec();if(changed.matchedCount!==1)throw unavailable();
    },true);
  }
  /** A scheduler may call this after discovering an owned release obligation. */
  async recover(raw:unknown){
    const operation=this.checked(raw),current=await this.status({tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash});
    if(!current.data)throw unavailable();
    if(current.data.status==='open')await this.abort(operation);
    await this.release(operation);
    if('purpose' in operation&&operation.purpose==='configured_cut'&&current.data.status!=='committed'){
      const retained=await this.records.findOne(this.scope(operation)).readConcern('majority').lean().exec();
      if(!retained?.data?.historicalAdmission&&!retained?.data?.providerExecution)await this.advanceCutSlot(operation);
    }
    if('purpose' in operation&&operation.purpose==='health_source_evaluation'&&current.data.status!=='committed')await this.advanceHealthSlot(operation);
    if('purpose' in operation&&operation.purpose==='ledger_source_evaluation'&&current.data.status!=='committed')await this.advanceLedgerSlot(operation);
    if('purpose' in operation&&operation.purpose==='visit_source_evaluation'&&current.data.status!=='committed')await this.advanceVisitSlot(operation);
    if('purpose' in operation&&operation.purpose==='predicate_transition_evaluation'&&current.data.status!=='committed')await this.advancePredicateSlot(operation);
    if('purpose' in operation&&operation.purpose==='native_source_evaluation')await this.advanceNativeSourceSlot(operation);
  }
  /** Called while the workspace purge owns its uncommitted tenant fence. */
  async requireDrained(session:ClientSession,tenantId:string){
    if(!session.inTransaction())throw unavailable();
    const pending=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.actionable-operation',
      $or:[{'data.state':{$nin:['committed','aborted']}},{'data.providerExecution.outcome':'indeterminate'},{'data.releasePending':{$ne:false}},{'data.status':{$ne:'complete'}},
        {'data.terminal.terminalHash':{$not:/^[a-f0-9]{64}$/}},{'data.releaseAck':{$exists:false}},
        {$expr:{$or:[{$ne:['$data.state','$data.terminal.status']},{$ne:['$data.state','$data.releaseAck.terminal']},
          {$ne:['$tenantId','$data.releaseAck.tenantId']},{$ne:['$data.operation.operationId','$data.releaseAck.operationId']},
          {$ne:['$data.operation.inputHash','$data.releaseAck.inputHash']}]}}]})
      .session(session).maxTimeMS(3000).lean().exec();
    if(pending)throw new ServiceUnavailableException('prepared_policy_operation_drain_required');
    // Generic provider executions have a local terminal, never an Analytics release acknowledgement.
    const pendingGeneric=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.generic-provider-operation',
      $or:[{'data.state':{$ne:'committed'}},{'data.status':{$ne:'complete'}},{'data.releasePending':{$ne:false}},
        {'data.operation.version':{$ne:2}},{'data.operation.kind':{$ne:'generic_provider'}},{'data.localTerminal.version':{$ne:1}},
        {'data.operation.inputHash':{$not:/^[a-f0-9]{64}$/}},{'data.operation.cutHash':{$not:/^[a-f0-9]{64}$/}},
        {'data.providerExecution.phase':{$ne:'returned'}},{'data.providerExecution.outcome':{$nin:['accepted','rejected','not_invoked']}},
        {'data.localTerminal.terminalHash':{$not:/^[a-f0-9]{64}$/}},{'data.localTerminal.bindingHash':{$not:/^[a-f0-9]{64}$/}},
        {$expr:{$or:[{$ne:['$tenantId','$data.localTerminal.tenantId']},{$ne:['$key','$data.localTerminal.operationId']},
          {$ne:['$tenantId','$data.operation.tenantId']},{$ne:['$tenantId','$data.providerExecution.binding.tenantId']},
          {$ne:['$data.operation.operationId','$data.localTerminal.operationId']},{$ne:['$data.operation.inputHash','$data.localTerminal.inputHash']},
          {$ne:['$data.providerExecution.bindingHash','$data.localTerminal.bindingHash']},{$ne:['$data.operation.cutHash','$data.providerExecution.cutHash']},
          {$ne:['$data.providerExecution.outcome','$data.localTerminal.outcome']}]}}]})
      .session(session).maxTimeMS(3000).lean().exec();
    if(pendingGeneric)throw new ServiceUnavailableException('prepared_policy_operation_drain_required');
    if(this.connection.models[DeliveryJobEntity.name]){
      const unsafe=await this.connection.model(DeliveryJobEntity.name).aggregate([
        {$match:{tenantId,i4Execution:{$exists:true}}},
        {$lookup:{from:RESPONSE_POLICY_COLLECTION,let:{operationId:'$i4Execution.operationId',inputHash:'$i4Execution.inputHash',claimToken:'$i4Execution.claimToken',jobId:{$toString:'$_id'},outcome:'$i4Execution.outcome'},
          pipeline:[{$match:{tenantId,policyId:sourceControlPolicyId(tenantId),'data.state':'committed','data.status':'complete','data.releasePending':false,
            'data.providerExecution.phase':'returned',$expr:{$and:[{$eq:['$key','$$operationId']},{$eq:['$data.operation.inputHash','$$inputHash']},
              {$eq:['$data.providerExecution.binding.claimToken','$$claimToken']},{$eq:['$data.providerExecution.binding.jobId','$$jobId']},{$eq:['$data.providerExecution.outcome','$$outcome']},
              {$or:[{$and:[{$eq:['$kind','i4.actionable-operation']},{$eq:['$data.releaseAck.operationId','$$operationId']},{$eq:['$data.releaseAck.inputHash','$$inputHash']},{$eq:['$data.releaseAck.terminal','committed']}]},
                {$and:[{$eq:['$kind','i4.generic-provider-operation']},{$eq:['$data.localTerminal.operationId','$$operationId']},{$eq:['$data.localTerminal.inputHash','$$inputHash']},{$eq:['$data.localTerminal.outcome','$$outcome']},{$eq:['$data.localTerminal.tenantId',tenantId]}]}]}]}}}],as:'executionOwner'}},
        {$match:{$or:[{'i4Execution.version':{$ne:1}},{'i4Execution.state':{$ne:'returned'}},{'i4Execution.outcome':{$nin:['accepted','rejected','not_invoked']}},
          {$expr:{$ne:[{$size:'$executionOwner'},1]}}]}},{$limit:1},{$project:{_id:1}},
      ]).session(session).option({maxTimeMS:3000}).exec();
      if(unsafe.length)throw new ServiceUnavailableException('prepared_policy_operation_drain_required');
    }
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
      const parsed=RuleActionableOwnedOperationV1Schema.safeParse(row.data?.operation);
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
