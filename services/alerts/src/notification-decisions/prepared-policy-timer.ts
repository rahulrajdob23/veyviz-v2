import type {ResolutionExecutionCapability} from './policy-resolution-capability';
import {ResponsePolicyResultProjection} from '../response-policy/response-policy-result-projection';
import {Inject,Injectable,Optional,ServiceUnavailableException,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import {Types,type Connection,type Model} from 'mongoose';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {RuleActionableTimerOperationV1Schema,ruleActionableOperationHash} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {ResponsePolicyV1Schema,policyHash,type CaseState,type PolicyAuthority,type PolicyCoverageProof,type LedgerEffectiveRootsProof} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {I4_PENDING_INDEX,I4_PENDING_INDEX_KEYS,I4_PENDING_INDEX_PARTIAL} from './notification-pending-owner';
import {PolicyProgressIdentitySchema} from './configured-policy-progress';
import {openPolicyFacts} from './open-policy-clock';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {PolicyActionableCapture} from './policy-actionable-capture';
import {NotificationRuntime} from './notification-runtime';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {NATIVE_POLICY_TIMER_EVIDENCE,type NativePolicyTimerEvidenceOwner} from './native-policy-evidence';

const unavailable=()=>new ServiceUnavailableException('prepared_policy_timer_unavailable');
/** One bounded owner page; native temporal facts require the separately registered evidence-set owner. */
@Injectable()
export class PreparedPolicyTimer implements OnModuleInit,OnModuleDestroy{
  private readonly rows:Model<ResponsePolicyRecord>;private poller?:AdaptivePoller;private cursor:{time:number;id:string}|null=null;
  constructor(@InjectConnection() private readonly connection:Connection,private readonly runtime:NotificationRuntime,private readonly operations:PreparedPolicyOperation,
    @Optional() @Inject(NATIVE_POLICY_TIMER_EVIDENCE) private readonly nativeEvidence?:NativePolicyTimerEvidenceOwner,
    @Optional() @Inject('I4_RESOLUTION_EXECUTION_CAPABILITY') private readonly resolutionCapability?:ResolutionExecutionCapability){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
  }
  async process(tenantId:string,policyId:string,caseId:string,expected:{caseVersion:number;timerGeneration:number;dueAt:number;attemptGeneration:number}){
    const scope={tenantId,policyId},row=await this.rows.findOne({...scope,kind:'case',key:caseId}).readConcern('majority').maxTimeMS(3000).lean().exec();
    const state=row?.data as CaseState|undefined;
    if(!state||state.tenantId!==tenantId||state.policyId!==policyId||state.id!==caseId||state.status!=='active'||
      !Number.isSafeInteger(state.dueAt)||state.dueAt!>Date.now()||state.version!==expected.caseVersion||
      state.timerGeneration!==expected.timerGeneration||state.dueAt!==expected.dueAt||!Number.isSafeInteger(expected.attemptGeneration)||expected.attemptGeneration<0)throw unavailable();
    if(this.nativeEvidence)return this.processNative(state,expected.attemptGeneration);
    if(state.facts.length!==1||Object.keys(state.stages).length!==1)throw unavailable();
    const stageId=Object.keys(state.stages)[0],parentId=`response-occurrence:${policyHash([caseId,stageId,null])}`;
    const origin=await this.rows.findOne({...scope,kind:'i4.policy-actionable-origin',key:parentId}).readConcern('majority').maxTimeMS(3000).lean().exec();
    const identity=PolicyProgressIdentitySchema.safeParse(origin?.data?.identity),source=origin?.data?.source;
    if(!identity.success||identity.data.tenantId!==tenantId||identity.data.policyId!==policyId||
      !source||typeof source.policyId!=='string'||typeof source.key!=='string'||source.causalActionId!==identity.data.causalActionId)throw unavailable();
    const intakePolicy=`i4-configured-intake:${policyHash([tenantId,identity.data.registryId,identity.data.actionId])}`;
    const saved=await this.rows.findOne({tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).readConcern('majority').maxTimeMS(3000).lean().exec();
    const receipt=ConfiguredActionReceiptSchema.safeParse(saved?.data?.receipt);
    const policyRow=await this.rows.findOne({...scope,kind:'revision',key:String(state.revision)}).readConcern('majority').maxTimeMS(3000).lean().exec();
    const policy=ResponsePolicyV1Schema.safeParse(policyRow?.data),fact=state.facts[0],cut=fact?.checkpoint;
    if(!receipt.success||!policy.success||receipt.data.tenantId!==tenantId||receipt.data.actionId!==identity.data.actionId||
      receipt.data.receiptHash!==identity.data.receiptHash||policy.data.tenantId!==tenantId||policy.data.policyId!==policyId||
      policy.data.revision!==state.revision||fact.kind!=='rule'||fact.status!=='active'||!cut)throw unavailable();
    const owners=this.runtime.timerOwners(),evidence=await owners.prepared.prepareTimerEvidence(receipt.data,identity.data.decisionId);
    if(!evidence.clockProof||evidence.milestone.checkpoint.payloadHash!==cut.hash||evidence.milestone.checkpoint.checkpointId!==cut.id)throw unavailable();
    const head={tenantId,registryId:fact.registryId,ruleId:fact.sourceId,episodeId:fact.episodeId,
      streamGeneration:cut.streamGeneration,decisionThrough:cut.decisionThrough,checkpointId:cut.id,checkpointHash:cut.hash};
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId,operationId:`policy-timer:${policyHash([tenantId,policyId,caseId,state.version,state.timerGeneration,expected.attemptGeneration])}`,
      inputHash:'0'.repeat(64),policyId,policyRevision:state.revision,policyHash:policyHash(policy.data),caseId,caseVersion:state.version,
      timerGeneration:state.timerGeneration,dueAt:state.dueAt!,attemptGeneration:expected.attemptGeneration,factSnapshotHash:policyHash(state.facts),heads:[head]};
    const operation=RuleActionableTimerOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
    const enrolled=await this.operations.enrollTimer(operation);
    if(enrolled==='aborted'){await this.operations.release(operation);await this.operations.advanceTimerSlot(operation);return;}
    if(enrolled!=='open')throw unavailable();
    const pin=await this.operations.acquire(operation);
    const session=await this.connection.startSession();let committed=false;
    try{
      const result=await owners.prepared.withTimerEvidence(evidence,operation,check=>session.withTransaction(async()=>this.operations.consumeTimerInSession(session,operation,pin,async tx=>{
        if(!await check(session))throw unavailable();
        const opening=await owners.prepared.sourceOpeningInSession(tx,evidence,source);
        if(!opening||!evidence.clockProof)throw unavailable();
        const verified=openPolicyFacts(evidence.clockProof,evidence.milestone,policy.data,opening.opening,opening.hash,opening.incidentId,opening.severity,opening.sourceRevision);
        if(!verified||verified.length!==1||ruleEpisodeHash(verified[0].fact)!==ruleEpisodeHash(fact))throw unavailable();
        const authority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,authorizePolicy:async()=>false,
          assertCurrent:async(_tx,value)=>verified.includes(value)&&value.validUntil>Date.now()};
        const evaluator=new ResponsePolicyService(new MongoResponsePolicyStore(this.connection),authority,undefined,undefined,Date.now,
          (inner,actionable)=>new PolicyActionableCapture(this.connection,owners.source).captureReminder(inner,actionable),
          (inner,policy,state,facts)=>new ResponsePolicyResultProjection(this.connection,this.runtime.timerOwners().source).record(inner,policy,state,facts),undefined,this.resolutionCapability);
        await evaluator.runPreparedTimerInSession(tx,operation,verified,Date.now());
        if(evidence.clockProof.validUntil<=Date.now()||!await check(session))throw unavailable();
      }),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000}));
      if(!result)throw unavailable();committed=true;
    }finally{await session.endSession();if(!committed)try{await this.operations.abort(operation);}catch{/* A commit with a lost reply is never replaced. */}
      try{await this.operations.release(operation);if(!committed)await this.operations.advanceTimerSlot(operation);}
      catch{/* Durable recovery retains the release obligation or the due row retains its old slot. */}}
  }
  private async processNative(state:CaseState,attemptGeneration:number){
    const owner=this.nativeEvidence!,{tenantId,policyId}=state;
    const row=await this.rows.findOne({tenantId,policyId,kind:'revision',key:String(state.revision)}).readConcern('majority').maxTimeMS(3000).lean().exec();
    const policy=ResponsePolicyV1Schema.parse(row?.data);
    if(policy.tenantId!==tenantId||policy.policyId!==policyId||policy.revision!==state.revision||!state.facts.length||state.facts.length>policy.maxSources)throw unavailable();
    const evidence=await owner.prepare({policy,state,now:Date.now()});
    const auxiliary=owner.prepareTimerAuxiliary?await owner.prepareTimerAuxiliary(evidence):{inputs:[],coverage:new Map<string,PolicyCoverageProof>(),lineage:new Map<string,LedgerEffectiveRootsProof>(),proofHash:undefined};
    const predicateInputs=owner.predicateInputsFor?.(evidence)??[],predicateProofHash=owner.predicateProofHashFor?.(evidence);
    if(Boolean(predicateInputs.length)!==Boolean(predicateProofHash))throw unavailable();
    const allInputs=[...evidence.inputs,...auxiliary.inputs,...predicateInputs],allCoverage=new Map<string,PolicyCoverageProof>([...evidence.coverage,...auxiliary.coverage]);
    const auxiliaryBody={inputs:auxiliary.inputs.map(input=>[input.fact.id,policyHash(input.fact)]).sort(([a],[b])=>a.localeCompare(b)),
      coverage:[...auxiliary.coverage].map(([id,proof])=>[id,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b)),
      lineage:[...auxiliary.lineage].map(([id,proof])=>[id,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b))};
    if(auxiliary.proofHash!==(auxiliary.inputs.length?policyHash(auxiliaryBody):undefined))throw unavailable();
    if(evidence.policyHash!==policyHash(policy)||evidence.factSnapshotHash!==policyHash(state.facts)||evidence.validUntil<=Date.now()||
      allInputs.length!==state.facts.length||new Set(allInputs.map(input=>input.fact.id)).size!==allInputs.length||Boolean(auxiliary.proofHash)!==Boolean(auxiliary.inputs.length))throw unavailable();
    if(evidence.closedCuts.length){
      if(!owner.withImmutableTimer)throw unavailable();
      return owner.withImmutableTimer({policy,state,evidence,attemptGeneration},async(tx,operation,check)=>{
        if(!tx.session?.inTransaction())throw unavailable();
        await touchActiveAlertsTenant(this.connection,tx.session,tenantId);
        if(evidence.validUntil<=Date.now()||!await check()||
          ruleEpisodeHash(operation.immutableCuts)!==ruleEpisodeHash(evidence.closedCuts)||ruleEpisodeHash(operation.heads)!==ruleEpisodeHash(evidence.currentHeads)||
          operation.attemptGeneration!==attemptGeneration)throw unavailable();
        const authority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,authorizePolicy:async()=>false,
          assertCurrent:async(_tx,input)=>allInputs.includes(input)&&input.validUntil>Date.now()&&await check()};
        const evaluator=new ResponsePolicyService(new MongoResponsePolicyStore(this.connection),authority,undefined,undefined,Date.now,
          (inner,fact)=>owner.captureInSession(inner,evidence,fact),
          (inner,policy,state,facts)=>new ResponsePolicyResultProjection(this.connection,this.runtime.timerOwners().source).record(inner,policy,state,facts),
          owner.effectiveLedgerRootsInSession?async inner=>{const current=await owner.effectiveLedgerRootsInSession!(inner,evidence);if(policyHash([...current].sort(([a],[b])=>a.localeCompare(b)))!==policyHash([...auxiliary.lineage].sort(([a],[b])=>a.localeCompare(b))))throw unavailable();return current;}:undefined,this.resolutionCapability,owner.predicateProofsInSession?async inner=>{const current=await owner.predicateProofsInSession!(inner,evidence),entries=[...current].map(([id,proof])=>[id,proof.factHash,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
            if((entries.length?policyHash(entries):undefined)!==predicateProofHash)throw unavailable();return current;}:undefined);
        await owner.runInSession(tx,evidence,wrapped=>evaluator.runPreparedTimerInSession(wrapped,operation,allInputs,Date.now(),allCoverage));
        if(evidence.validUntil<=Date.now()||!await check())throw unavailable();
      });
    }
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId,
      operationId:`policy-timer:${policyHash([tenantId,policyId,state.id,state.version,state.timerGeneration,attemptGeneration])}`,
      inputHash:'0'.repeat(64),policyId,policyRevision:state.revision,policyHash:policyHash(policy),caseId:state.id,caseVersion:state.version,
      timerGeneration:state.timerGeneration,dueAt:state.dueAt!,attemptGeneration,factSnapshotHash:policyHash(state.facts),...(auxiliary.proofHash?{auxiliaryProofHash:auxiliary.proofHash}:{}),...(predicateProofHash?{predicateProofHash}:{}),heads:evidence.currentHeads};
    const operation=RuleActionableTimerOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
    owner.bindOperation(evidence,operation);
    const enrolled=await this.operations.enrollTimer(operation);
    if(enrolled==='aborted'){await this.operations.release(operation);await this.operations.advanceTimerSlot(operation);return;}
    if(enrolled!=='open')throw unavailable();
    const pin=await this.operations.acquire(operation),session=await this.connection.startSession();let committed=false;
    try{
      const result=await owner.withEvidence(evidence,operation,check=>session.withTransaction(async()=>this.operations.consumeTimerInSession(session,operation,pin,async tx=>{
        if(evidence.validUntil<=Date.now()||!await check(session))throw unavailable();
        const authority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,authorizePolicy:async()=>false,
          assertCurrent:async(_tx,input)=>allInputs.includes(input)&&input.validUntil>Date.now()&&await check(session)};
        const evaluator=new ResponsePolicyService(new MongoResponsePolicyStore(this.connection),authority,undefined,undefined,Date.now,
          (inner,fact)=>owner.captureInSession(inner,evidence,fact),
          (inner,policy,state,facts)=>new ResponsePolicyResultProjection(this.connection,this.runtime.timerOwners().source).record(inner,policy,state,facts),
          owner.effectiveLedgerRootsInSession?async inner=>{const current=await owner.effectiveLedgerRootsInSession!(inner,evidence);if(policyHash([...current].sort(([a],[b])=>a.localeCompare(b)))!==policyHash([...auxiliary.lineage].sort(([a],[b])=>a.localeCompare(b))))throw unavailable();return current;}:undefined,this.resolutionCapability,owner.predicateProofsInSession?async inner=>{const current=await owner.predicateProofsInSession!(inner,evidence),entries=[...current].map(([id,proof])=>[id,proof.factHash,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
            if((entries.length?policyHash(entries):undefined)!==predicateProofHash)throw unavailable();return current;}:undefined);
        await owner.runInSession(tx,evidence,wrapped=>evaluator.runPreparedTimerInSession(wrapped,operation,allInputs,Date.now(),allCoverage));
        if(evidence.validUntil<=Date.now()||!await check(session))throw unavailable();
      }),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000}));
      if(!result)throw unavailable();committed=true;
    }finally{await session.endSession();if(!committed)try{await this.operations.abort(operation);}catch{/* Lost commit replies retain the same operation. */}
      try{await this.operations.release(operation);if(!committed)await this.operations.advanceTimerSlot(operation);}catch{/* Recovery retains the release obligation. */}}
  }
  async page(){
    const indexes=await this.rows.collection.indexes();
    if(!indexes.some(index=>index.name===I4_PENDING_INDEX&&JSON.stringify(index.key)===JSON.stringify(I4_PENDING_INDEX_KEYS)&&
      JSON.stringify(index.partialFilterExpression)===JSON.stringify(I4_PENDING_INDEX_PARTIAL)))throw unavailable();
    const tail=this.cursor?{$or:[{'data.nextAttemptAt':{$gt:this.cursor.time}},
      {'data.nextAttemptAt':this.cursor.time,_id:{$gt:new Types.ObjectId(this.cursor.id)}}]}:{};
    const rows=await this.rows.find({kind:'i3.timer-due','data.status':'pending','data.nextAttemptAt':{$lte:Date.now()},...tail})
      .sort({'data.nextAttemptAt':1,_id:1}).hint(I4_PENDING_INDEX).limit(32).lean().exec();
    for(const row of rows){try{const due=row.data;if(due.tenantId!==row.tenantId||due.policyId!==row.policyId||due.caseId!==row.key||
      !Number.isSafeInteger(due.caseVersion)||!Number.isSafeInteger(due.timerGeneration)||!Number.isSafeInteger(due.dueAt)||
      !Number.isSafeInteger(due.attemptGeneration)||due.attemptGeneration<0)throw unavailable();
      await this.process(row.tenantId,row.policyId,row.key,{caseVersion:due.caseVersion,timerGeneration:due.timerGeneration,dueAt:due.dueAt,attemptGeneration:due.attemptGeneration});}catch{
      try{const value=row.data,session=await this.connection.startSession();try{await session.withTransaction(async()=>{
        await touchActiveAlertsTenant(this.connection,session,row.tenantId);
        await this.rows.updateOne({_id:row._id,tenantId:row.tenantId,policyId:row.policyId,kind:'i3.timer-due',
          'data.caseVersion':value.caseVersion,'data.timerGeneration':value.timerGeneration,'data.attemptGeneration':value.attemptGeneration,'data.status':'pending'},
          {$set:{'data.nextAttemptAt':Date.now()+30000}},{session}).exec();
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});}finally{await session.endSession();}}
      catch{/* Keep the row for a later sweep while continuing this bounded page. */}
    }}
    const last=rows.at(-1);this.cursor=rows.length===32&&last?{time:last.data.nextAttemptAt,id:String(last._id)}:null;return rows.length===32;
  }
  onModuleInit(){this.poller=startAdaptivePoller({activeIntervalMs:3000,maxIdleIntervalMs:30000},async()=>{try{return await this.page();}catch{this.cursor=null;return false;}});}
  onModuleDestroy(){this.poller?.stop();this.poller=undefined;}
}
