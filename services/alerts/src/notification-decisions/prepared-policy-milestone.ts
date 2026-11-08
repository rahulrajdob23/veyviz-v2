import {ResponsePolicyResultProjection} from '../response-policy/response-policy-result-projection';
import {RuleActionableTimerOperationV1Schema,RuleActionableCutOperationV1Schema,RuleActionableOperationV1Schema,RuleActionableOwnedOperationV1Schema} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import type {RuleActionableNativeSourceOperationV1,RuleActionablePinV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import type {V2SourceInvocation} from './native-policy-runtime-evidence';
import type {ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import type {ClientProxy} from '@nestjs/microservices';
import type {Connection,Model} from 'mongoose';
import {firstValueFrom,timeout} from 'rxjs';
import {ConfiguredActionMilestoneReadSchema,ConfiguredActionMilestoneReadResultSchema} from '@veyviz/contracts/dist/configured-action-milestone-v1';
import {CAPTURE_CLOCK_COMMANDS,CaptureClockReceiptReadSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {RuleMilestoneReceiptV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {MeasurementPlanWorkInstallV2Schema} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import type {ConfiguredActionReceipt} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {AlertEntity} from '../models/alert.model';
import {AlertIncidentEntity} from '../models/alert-incident.model';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,policyCatalogFenceScope} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {locationKey,policyHash,policyWithdrawalCutoff,type CaseState,type Head,type PolicyAuthority,type PolicyStore,type PolicyTransaction} from '../response-policy/response-policy.contract';
import {ResponsePolicySchema,type ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {ResponsePolicyV2EvidenceOwner} from '../response-policy/response-policy-v2-evidence.owner';
import {ResponsePolicyV2ActionableCapture} from '../response-policy/response-policy-v2-actionable-capture';
import {ruleEpisodeHash,ruleEpisodeEventId,RuleEpisodeOpenSchema} from '../dto/rule-episode.dto';
import {prepareOpenClock,openPolicyFacts} from './open-policy-clock';
import {ConfiguredPolicyProgress} from './configured-policy-progress';
import {PolicyActionableCapture} from './policy-actionable-capture';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {AlertsWorkCurrentProjection,workHeadKey} from './alerts-work-current-projection';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {sourceControlPolicyId,SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import type {NativePolicyRuntimeEvidence} from './native-policy-runtime-evidence';

const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const plainObject=(value:unknown):Record<string,unknown>|null=>value instanceof Map?Object.fromEntries(value):
  value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
type Source={policyId:string;key:string;causalActionId:string};
type NativeOpeningOwner=Pick<NativePolicyRuntimeEvidence,'openingInputs'|'withOpeningInputs'|'openingRetainedInput'|'openingContains'|'openingCoverage'|'runOpeningInSession'>&Partial<Pick<NativePolicyRuntimeEvidence,'withV2OpeningInputs'|'withV2UnrelatedSource'|'withV2SourceOperation'|'consumeV2SourceInSession'|'openingHealthCoverage'|'openingEffectiveLedgerRootsInSession'|'openingPredicateProofsInSession'>>;
/** No sampled timestamp or frame receipt is a clock proof. These cache-only ports deliberately hold. */
const unavailableAuthority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async()=>null,
  assertCurrent:async()=>false,authorizePolicy:async()=>false};
export class PreparedPolicyMilestone implements OnModuleDestroy{
  private nativeOpening?:NativeOpeningOwner;
  private readonly timerEvidence=new WeakMap<object,string>();private readonly timerLeased=new WeakSet<object>();
  private client?:ClientProxy;private topology?:ClientProxy;private readonly records:Model<ResponsePolicyRecord>;private readonly alerts:Model<AlertEntity>;private readonly incidents:Model<AlertIncidentEntity>;private readonly store:MongoResponsePolicyStore;private readonly progress:ConfiguredPolicyProgress;
  constructor(private readonly connection:Connection,private readonly work:AlertsWorkCurrentProjection,private readonly source:MongoNotificationSourceOwner){
    this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.alerts=connection.model<AlertEntity>(AlertEntity.name);this.incidents=connection.model<AlertIncidentEntity>(AlertIncidentEntity.name);this.store=new MongoResponsePolicyStore(connection);this.progress=new ConfiguredPolicyProgress(connection);
  }
  installNativeOpeningOwner(owner:NativeOpeningOwner){
    if(this.nativeOpening)throw new ServiceUnavailableException('prepared_policy_native_owner_already_installed');this.nativeOpening=owner;
  }
  nativeOwnerInstalled(owner:NativeOpeningOwner){return this.nativeOpening===owner;}
  usesConnection(connection:Connection){return this.connection===connection;}
  /** Owner RPCs happen before the caller starts a Mongo transaction. */
  async prepareTimerEvidence(receipt:ConfiguredActionReceipt,decisionId:string,beforeWork?:(milestone:import('@veyviz/contracts/dist/rule-milestone-v1').RuleMilestoneV1)=>Promise<void>){
    return this.prepareEvidence(receipt,decisionId,beforeWork,'legacy');
  }
  async prepareNativeTimerEvidence(receipt:ConfiguredActionReceipt,decisionId:string,beforeWork?:(milestone:import('@veyviz/contracts/dist/rule-milestone-v1').RuleMilestoneV1)=>Promise<void>){
    return this.prepareEvidence(receipt,decisionId,beforeWork,'current_native');
  }
  /** Original retained evidence has no invented current assignment. The native set owner supplies current work for OPEN inputs. */
  async prepareRetainedNativeEvidence(receipt:ConfiguredActionReceipt,decisionId:string){
    return this.prepareEvidence(receipt,decisionId,undefined,'retained_native');
  }
  /** Private issued evidence for one native opening invocation, without inventing a delivery operation or pin. */
  async withOpeningEvidence<T>(evidence:Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>,
    work:(check:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const issued=this.timerEvidence.get(evidence);
    if(!issued||issued!==ruleEpisodeHash(evidence)||this.timerLeased.has(evidence))throw new ServiceUnavailableException('prepared_policy_native_opening_unavailable');
    this.timerLeased.add(evidence);let session:import('mongoose').ClientSession|undefined,active=true;
    try{return await work(async actual=>{
      if(!active||!actual.inTransaction()||session&&session!==actual||this.timerEvidence.get(evidence)!==issued||issued!==ruleEpisodeHash(evidence))return false;
      session??=actual;return true;
    });}finally{active=false;this.timerLeased.delete(evidence);this.timerEvidence.delete(evidence);}
  }
  private async prepareEvidence(receipt:ConfiguredActionReceipt,decisionId:string,beforeWork:((milestone:import('@veyviz/contracts/dist/rule-milestone-v1').RuleMilestoneV1)=>Promise<void>)|undefined,mode:'legacy'|'current_native'|'retained_native'){
    const completion=receipt.completions.find(item=>item.decisionId===decisionId);
    if(!completion||completion.result!=='true')throw new ServiceUnavailableException('prepared_policy_positive_unavailable');
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new ServiceUnavailableException('prepared_policy_owner_unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001});
    const request=ConfiguredActionMilestoneReadSchema.parse({tenantId:receipt.tenantId,registryId:receipt.registryId,actionId:receipt.actionId,receiptHash:receipt.receiptHash,decisionId,internalToken:token});
    const milestone=ConfiguredActionMilestoneReadResultSchema.parse(await firstValueFrom(this.client.send({cmd:'analytics.measurements.configured-action.milestone.read.v1'},request).pipe(timeout(5000)))).data;
    if(milestone.tenantId!==receipt.tenantId||milestone.registryId!==receipt.registryId||milestone.ruleId!==completion.ruleId||
      milestone.checkpoint.checkpointId!==decisionId||milestone.checkpoint.payloadHash!==completion.decisionHash||
      milestone.checkpoint.ruleRevisionId!==completion.ruleRevisionId||milestone.checkpoint.ruleHash!==completion.ruleHash||milestone.checkpoint.condition.result!=='true')
      throw new ServiceUnavailableException('prepared_policy_milestone_conflict');
    // All owner RPCs finish before the policy transaction. Their immutable data is
    // admitted only after the current local config/work/SOURCE fences below.
    let clockProof:ReturnType<typeof prepareOpenClock>=null;
    if(milestone.kind==='opened')try{
      this.topology??=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT'],defaultHost:'topology-service'});
      const [projection,...clocks]=await Promise.all([
        firstValueFrom(this.topology.send<{data:unknown}>({cmd:'measurement-config-projection.read'},{tenantId:receipt.tenantId,registryId:receipt.registryId,internalToken:token}).pipe(timeout(5000))),
        ...milestone.checkpoint.sources.map(item=>firstValueFrom(this.client!.send<{data:unknown}>({cmd:CAPTURE_CLOCK_COMMANDS.read},CaptureClockReceiptReadSchema.parse({tenantId:receipt.tenantId,registryId:receipt.registryId,publisherId:item.publisherId,eventId:item.eventId,framePayloadHash:item.payloadHash,internalToken:token})).pipe(timeout(5000)))),
      ]);
      clockProof=prepareOpenClock(receipt,milestone,projection?.data,clocks.map(value=>value?.data),Date.now());
    }catch{/* Missing proof remains held; never substitute local time. */}
    if(beforeWork)await beforeWork(milestone);
    let assignment=receipt.assignment;
    if(mode==='current_native'){
      const bindingId=receipt.assignment.measurementBindingIds[0];if(!bindingId)throw new ServiceUnavailableException('prepared_policy_native_work_unavailable');
      const scope=policyCatalogFenceScope(receipt.tenantId),row=await this.records.findOne({tenantId:receipt.tenantId,policyId:scope.policyId,
        kind:'i4.work-head',key:workHeadKey(receipt.registryId,bindingId)}).readConcern('majority').lean().exec();
      const current=MeasurementPlanWorkInstallV2Schema.parse(row?.data);
      if(current.fence.tenantId!==receipt.tenantId||current.fence.registryId!==receipt.registryId||!current.fence.measurementBindingIds.includes(bindingId))
        throw new ServiceUnavailableException('prepared_policy_native_work_unavailable');assignment=current.fence;
    }
    const proof=mode==='retained_native'?null:await this.work.prepare(assignment);
    const evidence={receipt,decisionId,milestone,clockProof,proof};
    this.timerEvidence.set(evidence,ruleEpisodeHash(evidence));return evidence;
  }
  /** Lease one preflight to one logical transaction; SOURCE/policy checks remain separate. */
  async withTimerEvidence<T>(evidence:Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>,operation:unknown,
    work:(check:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const issued=this.timerEvidence.get(evidence),timer=RuleActionableTimerOperationV1Schema.safeParse(operation);
    if(!issued||issued!==ruleEpisodeHash(evidence)||this.timerLeased.has(evidence)||!evidence.proof||!evidence.clockProof||evidence.clockProof.validUntil<=Date.now()||
      !timer.success||timer.data.tenantId!==evidence.receipt.tenantId||timer.data.heads.length!==1||
      timer.data.heads[0].registryId!==evidence.receipt.registryId||timer.data.heads[0].ruleId!==evidence.milestone.ruleId||
      timer.data.heads[0].episodeId!==evidence.milestone.episodeId||timer.data.heads[0].checkpointId!==evidence.milestone.checkpoint.checkpointId||
      timer.data.heads[0].checkpointHash!==evidence.milestone.checkpoint.payloadHash||
      timer.data.heads[0].streamGeneration!==evidence.milestone.streamGeneration||
      timer.data.heads[0].decisionThrough!==evidence.milestone.checkpoint.decisionThrough)
      throw new ServiceUnavailableException('prepared_policy_timer_evidence_unavailable');
    this.timerLeased.add(evidence);
    try{return await this.work.withPreparedWork(evidence.proof,timer.data,async check=>work(async session=>{
      if(this.timerEvidence.get(evidence)!==issued||issued!==ruleEpisodeHash(evidence)||!evidence.clockProof||
        evidence.clockProof.validUntil<=Date.now())throw new ServiceUnavailableException('prepared_policy_timer_evidence_unavailable');
      return check(session);
    }));}finally{this.timerLeased.delete(evidence);this.timerEvidence.delete(evidence);}
  }
  async withCutEvidence<T>(evidence:Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>,operation:unknown,
    work:(check:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const issued=this.timerEvidence.get(evidence),timer=RuleActionableCutOperationV1Schema.safeParse(operation);
    if(!issued||issued!==ruleEpisodeHash(evidence)||this.timerLeased.has(evidence)||!evidence.proof||!evidence.clockProof||evidence.clockProof.validUntil<=Date.now()||
      !timer.success||timer.data.tenantId!==evidence.receipt.tenantId||timer.data.heads.length!==1||
      timer.data.heads[0].registryId!==evidence.receipt.registryId||timer.data.heads[0].ruleId!==evidence.milestone.ruleId||
      timer.data.heads[0].episodeId!==evidence.milestone.episodeId||timer.data.heads[0].checkpointId!==evidence.milestone.checkpoint.checkpointId||
      timer.data.heads[0].checkpointHash!==evidence.milestone.checkpoint.payloadHash||
      timer.data.heads[0].streamGeneration!==evidence.milestone.streamGeneration||
      timer.data.heads[0].decisionThrough!==evidence.milestone.checkpoint.decisionThrough)
      throw new ServiceUnavailableException('prepared_policy_cut_evidence_unavailable');
    this.timerLeased.add(evidence);
    try{return await this.work.withPreparedWork(evidence.proof,timer.data,async check=>work(async session=>{
      if(this.timerEvidence.get(evidence)!==issued||issued!==ruleEpisodeHash(evidence)||!evidence.clockProof||
        evidence.clockProof.validUntil<=Date.now())throw new ServiceUnavailableException('prepared_policy_cut_evidence_unavailable');
      return check(session);
    }));}finally{this.timerLeased.delete(evidence);this.timerEvidence.delete(evidence);}
  }
  async withDispatchEvidence<T>(evidence:Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>,operation:unknown,
    work:(check:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const issued=this.timerEvidence.get(evidence),dispatch=RuleActionableOperationV1Schema.safeParse(operation);
    const head=dispatch.success&&dispatch.data.heads.length===1?dispatch.data.heads[0]:null;
    if(!issued||issued!==ruleEpisodeHash(evidence)||this.timerLeased.has(evidence)||!evidence.proof||!evidence.clockProof||evidence.clockProof.validUntil<=Date.now()||
      !dispatch.success||dispatch.data.tenantId!==evidence.receipt.tenantId||!head||head.registryId!==evidence.receipt.registryId||
      head.ruleId!==evidence.milestone.ruleId||head.episodeId!==evidence.milestone.episodeId||head.checkpointId!==evidence.milestone.checkpoint.checkpointId||
      head.checkpointHash!==evidence.milestone.checkpoint.payloadHash||head.streamGeneration!==evidence.milestone.streamGeneration||head.decisionThrough!==evidence.milestone.checkpoint.decisionThrough)
      throw new ServiceUnavailableException('prepared_policy_dispatch_evidence_unavailable');
    this.timerLeased.add(evidence);
    try{return await this.work.withPreparedWork(evidence.proof,dispatch.data,async check=>work(async session=>{
      if(this.timerEvidence.get(evidence)!==issued||issued!==ruleEpisodeHash(evidence)||!evidence.clockProof||evidence.clockProof.validUntil<=Date.now())
        throw new ServiceUnavailableException('prepared_policy_dispatch_evidence_unavailable');return check(session);
    }));}finally{this.timerLeased.delete(evidence);this.timerEvidence.delete(evidence);}
  }
  /** Native evidence-set owner separately binds the complete current head set; retain the original work/SOURCE lease. */
  async withNativeEvidence<T>(evidence:Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>,operation:unknown,
    work:(check:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const issued=this.timerEvidence.get(evidence),parsed=RuleActionableOwnedOperationV1Schema.safeParse(operation);
    if(!issued||issued!==ruleEpisodeHash(evidence)||this.timerLeased.has(evidence)||
      !parsed.success||parsed.data.tenantId!==evidence.receipt.tenantId||
      ![...parsed.data.heads,...('immutableCuts' in parsed.data?parsed.data.immutableCuts??[]:[])].some(head=>head.registryId===evidence.receipt.registryId&&head.ruleId===evidence.milestone.ruleId&&
        head.episodeId===evidence.milestone.episodeId&&head.streamGeneration===evidence.milestone.streamGeneration&&
        head.decisionThrough>=evidence.milestone.checkpoint.decisionThrough))
      throw new ServiceUnavailableException('prepared_policy_native_evidence_unavailable');
    this.timerLeased.add(evidence);
    let bound:import('mongoose').ClientSession|undefined;
    const consume=(check:(session:import('mongoose').ClientSession)=>Promise<boolean>)=>work(async session=>{
      if(this.timerEvidence.get(evidence)!==issued||issued!==ruleEpisodeHash(evidence))
        throw new ServiceUnavailableException('prepared_policy_native_evidence_unavailable');
      if(!session.inTransaction()||(bound&&bound!==session))throw new ServiceUnavailableException('prepared_policy_native_evidence_unavailable');bound??=session;return check(session);
    });
    try{return evidence.proof?await this.work.withPreparedWork(evidence.proof,parsed.data,consume):await consume(async()=>true);}
    finally{this.timerLeased.delete(evidence);this.timerEvidence.delete(evidence);}
  }
  async policyIds(tenantId:string,registryId:string,causalActionId:string){
    const row=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-candidates',key:causalActionId}).readConcern('majority').lean().exec();
    const parsed=PolicyCandidateSnapshotSchema.safeParse(row?.data);
    if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.registryId!==registryId||parsed.data.causalActionId!==causalActionId)
      throw new ServiceUnavailableException('prepared_policy_manifest_unavailable');
    return [...new Set([...parsed.data.candidates.map(item=>item.policyId),...parsed.data.pinnedCases.map(item=>item.policyId)])].sort();
  }
  async run(receipt:ConfiguredActionReceipt,decisionId:string,source:Source,policyId:string){
    const completion=receipt.completions.find(item=>item.decisionId===decisionId);
    if(!completion||completion.result!=='true')throw new ServiceUnavailableException('prepared_policy_positive_unavailable');
    const ids=await this.policyIds(receipt.tenantId,receipt.registryId,source.causalActionId);
    if(!ids.includes(policyId))throw new ServiceUnavailableException('prepared_policy_not_enrolled');
    const readSelectedPolicy=()=>this.store.transaction(receipt.tenantId,policyId,async tx=>{
      const head=await tx.get<Head>('head','head'),published=head?.publishedRevision&&await tx.get('revision',String(head.publishedRevision));
      const parsed=ResponsePolicySchema.safeParse(published);if(!parsed.success)return null;
      const state=await tx.latestCase(locationKey(parsed.data.location));
      return state?.status==='active'?ResponsePolicySchema.parse(await tx.get('revision',String(state.revision))):parsed.data;
    });
    let selectedPolicy=await readSelectedPolicy();
    let fingerprint='';
    const beforeWork=async(milestone:import('@veyviz/contracts/dist/rule-milestone-v1').RuleMilestoneV1)=>{fingerprint=await this.store.transaction(receipt.tenantId,policyId,tx=>this.fingerprint(tx,milestone));};
    const evidence=selectedPolicy?.schemaVersion==='responsePolicyV2'?await this.prepareEvidence(receipt,decisionId,beforeWork,'retained_native'):
      await (this.nativeOpening?this.prepareNativeTimerEvidence.bind(this):this.prepareTimerEvidence.bind(this))(receipt,decisionId,beforeWork);
    const {milestone,clockProof,proof}=evidence;
    if(selectedPolicy?.schemaVersion==='responsePolicyV2'){
      if(!this.nativeOpening?.withV2SourceOperation||!this.nativeOpening.consumeV2SourceInSession)throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
      const v2Policy=selectedPolicy;
      return this.nativeOpening.withV2SourceOperation(v2Policy,evidence,source,(invocation,operation,pin)=>
        this.runV2Opening(receipt,decisionId,source,v2Policy,invocation,fingerprint,ids,operation,pin));
    }
    if(!proof)throw new ServiceUnavailableException('prepared_policy_current_work_unavailable');
    selectedPolicy=await readSelectedPolicy();
    if(selectedPolicy?.schemaVersion==='responsePolicyV2')throw new ServiceUnavailableException('prepared_policy_current_authority_unavailable');
    const originalOpening=this.nativeOpening&&selectedPolicy?await this.store.transaction(receipt.tenantId,policyId,tx=>this.sourceOpeningInSession(tx,evidence,source)):null;
    const nativeInputs=this.nativeOpening&&selectedPolicy&&originalOpening?await this.nativeOpening.openingInputs(selectedPolicy,evidence,originalOpening):null;
    let nativeCheck:((tx:PolicyTransaction,policy:import('../response-policy/response-policy.contract').ResponsePolicyV1)=>Promise<boolean>)|undefined;
    let openingProof:{opening:unknown;hash:string;incidentId:string;severity:'low'|'medium'|'high'|'critical';sourceRevision:number}|null=null;
    let verified:Parameters<PolicyAuthority['assertCurrent']>[1][]|null=null;
    const authority:PolicyAuthority={...unavailableAuthority,verifyMilestone:async(input,policy)=>{
      if((!clockProof&&!this.nativeOpening)||!openingProof||input.payloadHash!==milestone.payloadHash)return null;
      verified=this.nativeOpening?nativeInputs&&selectedPolicy&&policyHash(policy)===policyHash(selectedPolicy)&&
        ruleEpisodeHash(openingProof)===ruleEpisodeHash(originalOpening)?nativeInputs:null:
        openPolicyFacts(clockProof!,input,policy,openingProof.opening,openingProof.hash,openingProof.incidentId,openingProof.severity,openingProof.sourceRevision);
      return verified;
    },verifyRetainedFact:async(fact,policy)=>this.nativeOpening&&nativeInputs&&selectedPolicy&&policyHash(policy)===policyHash(selectedPolicy)?
      this.nativeOpening.openingRetainedInput(nativeInputs,fact):null,
      assertCurrent:async(tx,input)=>this.nativeOpening?!!nativeInputs&&!!selectedPolicy&&!!nativeCheck&&
        this.nativeOpening.openingContains(nativeInputs,input)&&await nativeCheck(tx,selectedPolicy):!!verified?.includes(input)};
    const identity={tenantId:receipt.tenantId,registryId:receipt.registryId,causalActionId:source.causalActionId,policyId,actionId:receipt.actionId,receiptHash:receipt.receiptHash,decisionId,decisionHash:completion.decisionHash,milestoneId:milestone.milestoneId,milestoneHash:milestone.payloadHash};
    const scoped:PolicyStore={transaction:async(tenantId,selectedPolicy,callback)=>{
      if(tenantId!==receipt.tenantId||selectedPolicy!==policyId)throw new ServiceUnavailableException('prepared_policy_scope_conflict');
      const session=await this.connection.startSession();
      try{return await this.work.withPreparedWork(proof,identity,async check=>{
        const result=await session.withTransaction(async()=>{
          const value=await this.store.inSession(tenantId,selectedPolicy,session,async tx=>{
        if(!tx.session)throw new ServiceUnavailableException('prepared_policy_session_unavailable');
        await touchActiveAlertsTenant(this.connection,tx.session,tenantId);
        if(!await check(session))throw new ServiceUnavailableException('prepared_policy_current_authority_unavailable');
        if(await this.fingerprint(tx,milestone)!==fingerprint)throw new ServiceUnavailableException('prepared_policy_snapshot_changed');
        const configScope=policyCatalogFenceScope(tenantId);
        const config=await this.records.findOne({tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:receipt.registryId}).session(tx.session).lean().exec();
        if(config?.data?.phase!=='final'||config.data.state!=='enabled'||config.data.projectionSeq!==receipt.projectionSeq||
          config.data.calibrationVersion!==receipt.calibrationVersion||config.data.payloadHash!==receipt.projectionHash)
          throw new ServiceUnavailableException('prepared_policy_projection_changed');
        const scope={tenantId,policyId:sourceControlPolicyId(tenantId)};
        const original=await this.records.findOne({...scope,kind:'i4.policy-candidates',key:source.causalActionId}).session(tx.session).lean().exec();
        const parsed=PolicyCandidateSnapshotSchema.safeParse(original?.data);
        if(!parsed.success||ruleEpisodeHash([...new Set([...parsed.data.candidates.map(item=>item.policyId),...parsed.data.pinnedCases.map(item=>item.policyId)])].sort())!==ruleEpisodeHash(ids)||!ids.includes(policyId))throw new ServiceUnavailableException('prepared_policy_manifest_unavailable');
        await this.progress.assertManifest(tx,identity,parsed.data);
        verified=null;openingProof=await this.sourceOpeningInSession(tx,evidence,source);
        return this.progress.run(tx,identity,parsed.data,inner=>this.nativeOpening&&nativeInputs?
          this.nativeOpening.runOpeningInSession(inner,nativeInputs,callback):callback(inner));
          });
          return {value,active:session.inTransaction()};
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if(!result?.active)throw new ServiceUnavailableException('prepared_policy_commit_unconfirmed');
        return result.value;
      });}finally{await session.endSession();}
    }};
    const coverage=this.nativeOpening&&nativeInputs?{current:async({fact}:{fact:Parameters<PolicyAuthority['assertCurrent']>[1]['fact']})=>fact.status==='observed_interval'?
      this.nativeOpening!.openingHealthCoverage?.(nativeInputs,fact):this.nativeOpening!.openingCoverage(nativeInputs,fact)}:undefined;
    const accept=async()=>RuleMilestoneReceiptV1Schema.parse(await new ResponsePolicyService(scoped,authority,coverage,undefined,Date.now,
      (tx,fact)=>new PolicyActionableCapture(this.connection,this.source).capture(tx,identity,fact),
      (tx,policy,state,facts)=>new ResponsePolicyResultProjection(this.connection,this.source).record(tx,policy,state,facts),
      this.nativeOpening?.openingEffectiveLedgerRootsInSession&&nativeInputs?async tx=>this.nativeOpening!.openingEffectiveLedgerRootsInSession!(tx,nativeInputs):undefined,undefined,
      this.nativeOpening?.openingPredicateProofsInSession&&nativeInputs?async tx=>this.nativeOpening!.openingPredicateProofsInSession!(tx,nativeInputs):undefined).acceptMilestone(policyId,milestone));
    if(this.nativeOpening){if(!nativeInputs)throw new ServiceUnavailableException('prepared_policy_native_opening_unavailable');
      return this.nativeOpening.withOpeningInputs(nativeInputs,check=>{nativeCheck=check;return accept();});}
    return accept();
  }
  /** The first V2 path accepts one genuine native opening through the same progress receipt boundary. */
  private async runV2Opening(receipt:ConfiguredActionReceipt,decisionId:string,source:Source,policy:ResponsePolicyV2,
    invocation:V2SourceInvocation,fingerprint:string,ids:string[],operation:RuleActionableNativeSourceOperationV1,pin:RuleActionablePinV1){
    const {evidence,inputs,check,readCurrent}=invocation;
    if(policy.selectors.length===1&&policy.selectors[0].kind==='rule'&&policy.selectors[0].sourceId!==evidence.milestone.ruleId)
      return this.runV2Unrelated(receipt,decisionId,source,policy,invocation,fingerprint,ids,operation,pin);
    if(!this.nativeOpening?.consumeV2SourceInSession||!readCurrent||policy.selectors.length!==1||policy.selectors[0].kind!=='rule')
      throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
    const completion=receipt.completions.find(item=>item.decisionId===decisionId);if(!completion)throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
    const milestone=evidence.milestone,identity={tenantId:receipt.tenantId,registryId:receipt.registryId,causalActionId:source.causalActionId,
      policyId:policy.policyId,actionId:receipt.actionId,receiptHash:receipt.receiptHash,decisionId,decisionHash:completion.decisionHash,
      milestoneId:milestone.milestoneId,milestoneHash:milestone.payloadHash};
      if(inputs.length!==1)throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
      const input=inputs[0],session=await this.connection.startSession();
      try{
        const committed=await session.withTransaction(async()=>{
          const value=await this.nativeOpening!.consumeV2SourceInSession!(session,operation,pin,()=>this.store.inSession(receipt.tenantId,policy.policyId,session,async tx=>{
            await touchActiveAlertsTenant(this.connection,session,receipt.tenantId);
            if(!await check(tx)||await this.fingerprint(tx,milestone)!==fingerprint)
              throw new ServiceUnavailableException('prepared_policy_current_authority_unavailable');
            const configScope=policyCatalogFenceScope(receipt.tenantId);
            const config=await this.records.findOne({tenantId:receipt.tenantId,policyId:configScope.policyId,kind:'i4.config-head',key:receipt.registryId}).session(session).lean().exec();
            if(config?.data?.phase!=='final'||config.data.state!=='enabled'||config.data.projectionSeq!==receipt.projectionSeq||
              config.data.calibrationVersion!==receipt.calibrationVersion||config.data.payloadHash!==receipt.projectionHash)throw new ServiceUnavailableException('prepared_policy_projection_changed');
            const row=await this.records.findOne({tenantId:receipt.tenantId,policyId:sourceControlPolicyId(receipt.tenantId),kind:'i4.policy-candidates',key:source.causalActionId}).session(session).lean().exec();
            const original=PolicyCandidateSnapshotSchema.safeParse(row?.data);
            if(!original.success||ruleEpisodeHash([...new Set([...original.data.candidates.map(item=>item.policyId),...original.data.pinnedCases.map(item=>item.policyId)])].sort())!==ruleEpisodeHash(ids))
              throw new ServiceUnavailableException('prepared_policy_manifest_unavailable');
            await this.progress.assertManifest(tx,identity,original.data);
            const heldReceipt=await tx.get<{hash:string;status:string;result:unknown}>('receipt',milestone.milestoneId);
            if(heldReceipt?.status==='held'){
              const held=RuleMilestoneReceiptV1Schema.safeParse(heldReceipt.result);
              if(heldReceipt.hash!==milestone.payloadHash||!held.success||held.data.data.status!=='held'||
                held.data.data.milestoneId!==milestone.milestoneId||held.data.data.payloadHash!==milestone.payloadHash||!await check(tx))
                throw new ServiceUnavailableException('prepared_policy_v2_checkpoint_unavailable');
              return held.data;
            }
            return this.progress.run(tx,identity,original.data,async wrapped=>{
              const head=await wrapped.get<Head>('head','head'),location=locationKey(policy.location),key=policyHash([location,'location']);
              if(!head?.enabled||policy.revision<=policyWithdrawalCutoff(head)||policyHash(await wrapped.get('revision',String(policy.revision)))!==policyHash(policy))
                throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
              const association=await wrapped.get<{caseId:string;revision:number;generation:number}>('v2.active-case',key);
              const prior=association?await wrapped.get<CaseState>('case',association.caseId):null;
              if(association&&(!prior||prior.id!==association.caseId||prior.revision!==association.revision||prior.locationKey!==location||
                !Number.isSafeInteger(association.generation)||association.generation<1))throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
              const active=association&&prior?.status==='active'?association:null;
              if(active&&active.revision!==policy.revision)throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
              const candidate=original.data.candidates.some(item=>item.policyId===policy.policyId&&item.revision===policy.revision&&item.policyHash===policyHash(policy));
              const pinned=active&&original.data.pinnedCases.some(item=>item.policyId===policy.policyId&&item.caseId===active.caseId&&item.revision===policy.revision&&item.policyHash===policyHash(policy));
              // A SOURCE that opened the case was captured before that case existed. Only its
              // exact previously committed progress result can authorize that candidate replay.
              const replay=active&&!pinned&&candidate?await this.progress.resultInSession(wrapped,identity,original.data):null;
              const enrolled=active?!!pinned||!!replay&&replay.caseId===active.caseId&&replay.policyRevision===policy.revision&&
                replay.writes.some(write=>write.kind==='case'&&write.key===active.caseId):candidate;
              if(!enrolled)throw new ServiceUnavailableException('prepared_policy_manifest_unavailable');
              const generation=active?.generation??(association?.generation??0)+1;
              const caseId=active?.caseId??`response-v2-case:${policyHash([receipt.tenantId,policy.policyId,location,'location',generation])}`;
              let state=active?prior:null;
              if(!state){const now=Date.now(),boundary=prior?.closedAt??prior?.cancelledAt??head.withdrawnAt;
                if((await wrapped.activeCases(129)).length>=128||input.fact.firstSeenAt<policy.effectiveFrom||
                  policy.effectiveUntil!==undefined&&input.fact.firstSeenAt>=policy.effectiveUntil||
                  boundary!==undefined&&(input.fact.firstSeenAt<boundary||now<boundary+policy.cooldownMs))throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
                state={id:caseId,tenantId:receipt.tenantId,policyId:policy.policyId,revision:policy.revision,locationKey:location,openedAt:now,updatedAt:now,
                  status:'active',version:0,facts:[],stages:{},registryIds:[receipt.registryId],acknowledged:false,timerGeneration:0};
                await wrapped.put('case',caseId,state);await wrapped.put('v2.active-case',key,{caseId,revision:policy.revision,generation});
              }
              if(state.id!==caseId||!state.registryIds.includes(receipt.registryId))throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
              const checkpointKey=policyHash([milestone.registryId,milestone.ruleId,milestone.episodeId,milestone.streamGeneration]);
              const checkpoint=await wrapped.get<{received:number;applied:number;decisionThrough:number}>('checkpoint',checkpointKey)??{received:0,applied:0,decisionThrough:0};
              const previous=await wrapped.get<{hash:string;status:string}>('receipt',milestone.milestoneId);
              if(previous&&previous.hash!==milestone.payloadHash||!previous&&(milestone.previousOperationSequence!==checkpoint.applied||milestone.checkpoint.decisionThrough<=checkpoint.decisionThrough))
                throw new ServiceUnavailableException('prepared_policy_v2_checkpoint_unavailable');
              await wrapped.append('verified-fact',input.fact.id,input.fact);
              const evidenceOwner=new ResponsePolicyV2EvidenceOwner(this.connection,readCurrent);
              const capture=new ResponsePolicyV2ActionableCapture(this.connection,this.source),projection=new ResponsePolicyResultProjection(this.connection,this.source);
              const scoped:PolicyStore={transaction:async(tenantId,policyId,callback)=>{
                if(tenantId!==receipt.tenantId||policyId!==policy.policyId)throw new ServiceUnavailableException('prepared_policy_scope_conflict');return callback(wrapped);}};
              const service=new ResponsePolicyService(scoped,unavailableAuthority,undefined,undefined,Date.now,undefined,undefined,undefined,undefined,undefined,evidenceOwner,
                (inner,p,before,after,fact,cut,operation)=>capture.captureNativeInSession(inner,p,before,after,fact,cut,operation,identity),
                (inner,p,_before,after,facts,cut)=>projection.recordV2(inner,p,after,facts,cut));
              const oldReceipt=await wrapped.get<{beforeVersion:number}>('v2.event-receipt',policyHash([input.fact.id]));
              const result=await service.advanceV2Case(receipt.tenantId,policy.policyId,caseId,{kind:'event',eventRef:input.fact.id,expectedCaseVersion:oldReceipt?.beforeVersion??state.version});
              if(result.status==='duplicate'&&previous?.status!=='accepted'||result.status==='applied'&&previous?.status==='accepted')
                throw new ServiceUnavailableException('prepared_policy_v2_checkpoint_unavailable');
              const trace=result.status==='applied'?await wrapped.get<{reasons:Array<{state:string}>}>('trace',`${caseId}:${result.version}`):null;
              if(result.status==='applied'&&!trace)throw new ServiceUnavailableException('prepared_policy_v2_evidence_unavailable');
              const held=!!trace?.reasons.some(reason=>reason.state==='unknown');
              const next=result.status==='duplicate'?checkpoint:{received:Math.max(checkpoint.received,milestone.operationSequence),
                applied:held?checkpoint.applied:milestone.operationSequence,decisionThrough:held?checkpoint.decisionThrough:milestone.checkpoint.decisionThrough};
              if(!await check(wrapped))throw new ServiceUnavailableException('prepared_policy_current_authority_unavailable');
              const finalReceipt=RuleMilestoneReceiptV1Schema.parse({data:{contractVersion:milestone.contractVersion,status:held?'held':result.status==='duplicate'?'duplicate':'accepted',
                tenantId:milestone.tenantId,registryId:milestone.registryId,ruleId:milestone.ruleId,episodeId:milestone.episodeId,streamGeneration:milestone.streamGeneration,
                operationSequence:milestone.operationSequence,milestoneId:milestone.milestoneId,payloadHash:milestone.payloadHash,receivedThrough:next.received,appliedThrough:next.applied,
                ...(held?{reason:'evidence_unavailable'}:{})}});
              if(result.status==='applied'){await wrapped.put('checkpoint',checkpointKey,next);await wrapped.put('receipt',milestone.milestoneId,{hash:milestone.payloadHash,status:held?'held':'accepted',result:finalReceipt});await wrapped.append('evidence',milestone.milestoneId,milestone);}
              return finalReceipt;
            });
          }));return {value,active:session.inTransaction()};
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if(!committed?.active)throw new ServiceUnavailableException('prepared_policy_commit_unconfirmed');return committed.value;
      }finally{await session.endSession();}
  }
  /** One genuine unrelated opening is recorded as a snapshot-bound no-op; no case or fact is created. */
  private async runV2Unrelated(receipt:ConfiguredActionReceipt,decisionId:string,source:Source,policy:ResponsePolicyV2,
    invocation:V2SourceInvocation,fingerprint:string,ids:string[],operation:RuleActionableNativeSourceOperationV1,pin:RuleActionablePinV1){
    const {evidence,check}=invocation;
    if(!this.nativeOpening?.consumeV2SourceInSession)throw new ServiceUnavailableException('prepared_policy_v2_native_unavailable');
    const milestone=evidence.milestone,completion=receipt.completions.find(value=>value.decisionId===decisionId);
    if(!completion||completion.result!=='true')throw new ServiceUnavailableException('prepared_policy_positive_unavailable');
    const identity={tenantId:receipt.tenantId,registryId:receipt.registryId,causalActionId:source.causalActionId,policyId:policy.policyId,
      actionId:receipt.actionId,receiptHash:receipt.receiptHash,decisionId,decisionHash:completion.decisionHash,milestoneId:milestone.milestoneId,milestoneHash:milestone.payloadHash};
      const session=await this.connection.startSession();try{
        const committed=await session.withTransaction(async()=>{
          const value=await this.nativeOpening!.consumeV2SourceInSession!(session,operation,pin,()=>this.store.inSession(receipt.tenantId,policy.policyId,session,async tx=>{
            await touchActiveAlertsTenant(this.connection,session,receipt.tenantId);
            if(!await check(tx)||await this.fingerprint(tx,milestone)!==fingerprint)throw new ServiceUnavailableException('prepared_policy_current_authority_unavailable');
            const row=await this.records.findOne({tenantId:receipt.tenantId,policyId:sourceControlPolicyId(receipt.tenantId),kind:'i4.policy-candidates',key:source.causalActionId}).session(session).lean().exec();
            const original=PolicyCandidateSnapshotSchema.safeParse(row?.data);
            if(!original.success||ruleEpisodeHash([...new Set([...original.data.candidates.map(item=>item.policyId),...original.data.pinnedCases.map(item=>item.policyId)])].sort())!==ruleEpisodeHash(ids))
              throw new ServiceUnavailableException('prepared_policy_manifest_unavailable');
            await this.progress.assertManifest(tx,identity,original.data);
            return this.progress.run(tx,identity,original.data,async wrapped=>{
              const prior=await wrapped.get<{hash:string;result:unknown}>('v2.unrelated-receipt',milestone.milestoneId);
              if(prior){const retained=RuleMilestoneReceiptV1Schema.safeParse(prior.result);
                if(prior.hash!==milestone.payloadHash||!retained.success||retained.data.data.status!=='accepted'||!await check(wrapped))throw new ServiceUnavailableException('prepared_policy_v2_checkpoint_unavailable');
                return RuleMilestoneReceiptV1Schema.parse({data:{...retained.data.data,status:'duplicate'}});}
              const checkpointKey=policyHash([milestone.registryId,milestone.ruleId,milestone.episodeId,milestone.streamGeneration]);
              const old=await wrapped.get<{received:number;applied:number;decisionThrough:number}>('checkpoint',checkpointKey)??{received:0,applied:0,decisionThrough:0};
              if(milestone.previousOperationSequence!==old.applied||milestone.checkpoint.decisionThrough<=old.decisionThrough)throw new ServiceUnavailableException('prepared_policy_v2_checkpoint_unavailable');
              const trace={schemaVersion:'responsePolicyV2',kind:'unrelated_source',tenantId:receipt.tenantId,policyId:policy.policyId,policyRevision:policy.revision,
                policyHash:policyHash(policy),registryId:receipt.registryId,sourceRuleId:milestone.ruleId,selectorRuleId:policy.selectors[0].sourceId,
                milestoneId:milestone.milestoneId,milestoneHash:milestone.payloadHash};
              await wrapped.append('trace',`v2-unrelated:${policyHash([milestone.milestoneId,policy.revision])}`,trace);
              const result=RuleMilestoneReceiptV1Schema.parse({data:{contractVersion:milestone.contractVersion,status:'accepted',tenantId:milestone.tenantId,
                registryId:milestone.registryId,ruleId:milestone.ruleId,episodeId:milestone.episodeId,streamGeneration:milestone.streamGeneration,
                operationSequence:milestone.operationSequence,milestoneId:milestone.milestoneId,payloadHash:milestone.payloadHash,
                receivedThrough:Math.max(old.received,milestone.operationSequence),appliedThrough:milestone.operationSequence}});
              await wrapped.put('checkpoint',checkpointKey,{received:result.data.receivedThrough,applied:result.data.appliedThrough,decisionThrough:milestone.checkpoint.decisionThrough});
              await wrapped.put('v2.unrelated-receipt',milestone.milestoneId,{hash:milestone.payloadHash,result});
              if(!await check(wrapped))throw new ServiceUnavailableException('prepared_policy_current_authority_unavailable');return result;
            });
          }));return {value,active:session.inTransaction()};
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if(!committed?.active)throw new ServiceUnavailableException('prepared_policy_commit_unconfirmed');return committed.value;
      }finally{await session.endSession();}
  }
  /** Rechecks the original SOURCE join and current local owner rows in the caller session. */
  async sourceOpeningInSession(tx:PolicyTransaction,evidence:Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>,source:Source){
    if(!tx.session||!tx.session.inTransaction())throw new ServiceUnavailableException('prepared_policy_session_unavailable');
    const {receipt,decisionId,milestone,clockProof}=evidence,tenantId=receipt.tenantId;
    const completion=receipt.completions.find(item=>item.decisionId===decisionId);
    if(!completion||completion.result!=='true')throw new ServiceUnavailableException('prepared_policy_positive_unavailable');
    const configScope=policyCatalogFenceScope(tenantId),scope={tenantId,policyId:sourceControlPolicyId(tenantId)};
        if(receipt.commercialAuthority){
          const plan=await this.records.findOne({tenantId,policyId:configScope.policyId,kind:'i4.plan-head',key:'head'}).session(tx.session).lean().exec();
          const currentPlan={version:1,planGeneration:plan?.data?.fence?.planGeneration,authorityEventId:plan?.data?.authorityEventId,payloadHash:plan?.data?.payloadHash};
          if(ruleEpisodeHash(currentPlan)!==ruleEpisodeHash(receipt.commercialAuthority))throw new ServiceUnavailableException('prepared_policy_plan_changed');
        }
        const intakePolicy=`i4-configured-intake:${digest([tenantId,receipt.registryId,receipt.actionId])}`;
        const saved=await this.records.findOne({tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).session(tx.session).lean().exec();
        const decision=await this.records.findOne({tenantId,policyId:intakePolicy,kind:'i4.configured-policy-decision',key:digest([decisionId,source.causalActionId])}).session(tx.session).lean().exec();
        if(ruleEpisodeHash(saved?.data?.receipt)!==ruleEpisodeHash(receipt)||decision?.data?.result!=='true'||decision.data.actionId!==receipt.actionId||decision.data.receiptHash!==receipt.receiptHash||decision.data.decisionHash!==completion.decisionHash)
          throw new ServiceUnavailableException('prepared_policy_decision_unavailable');
        const joined=await this.records.findOne({tenantId,policyId:source.policyId,kind:'i4.configured-effect-pending',key:source.key}).session(tx.session).lean().exec();
        if(joined?.data?.status!=='joined'||joined.data.join?.actionId!==receipt.actionId||joined.data.join?.receiptHash!==receipt.receiptHash||
          joined.data.join?.sourceCausalActionId!==source.causalActionId||joined.data.candidate?.decisionId!==decisionId)
          throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const sourceCompletionRecord=await this.records.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:source.causalActionId}).session(tx.session).lean().exec();
        const sourceCompletion=SourceProducerCompletionSchema.safeParse(sourceCompletionRecord?.data);
        if(!sourceCompletion.success||ruleEpisodeHash(sourceCompletion.data)!==joined.data.join.sourceCompletionHash)throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const ref=sourceCompletion.data.references.find(item=>item.kind==='source_actionable'&&item.registryId===receipt.registryId);
        if(!ref||ref.kind!=='source_actionable')throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const fact=await this.source.readCurrentInSession(tx.session,ref);
        if(!fact||fact.eventId!==joined.data.join.detectionId||fact.causalActionId!==source.causalActionId)throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        const fenced=await this.alerts.updateOne({tenantId,id:fact.eventId,cameraId:receipt.registryId,incidentId:fact.incidentId,incidentJournalRevision:fact.sourceRevision},
          {$inc:{notificationSelectionUseFence:1}},{session:tx.session}).exec();
        if(fenced.matchedCount!==1)throw new ServiceUnavailableException('prepared_policy_source_unavailable');
        let openingProof:{opening:unknown;hash:string;incidentId:string;severity:'low'|'medium'|'high'|'critical';sourceRevision:number}|null=null;
        if(milestone.kind==='opened'&&joined.data.candidate?.operation==='open'){
          const candidate=joined.data.candidate;
          const alert=await this.alerts.findOne({tenantId,id:fact.eventId,cameraId:receipt.registryId,incidentId:fact.incidentId,
            incidentJournalRevision:fact.sourceRevision,ruleEpisodeOperation:'open',ruleEpisodePayloadHash:candidate.legacyPayloadHash,
            ruleEpisodeSourceEventId:candidate.sourceEventId,'payload.aiRule.ruleId':milestone.ruleId,'payload.aiRule.episodeId':milestone.episodeId}).session(tx.session).lean().exec();
          const incident=await this.incidents.findOne({tenantId,id:fact.incidentId,cameraId:receipt.registryId,ruleId:milestone.ruleId,episodeId:milestone.episodeId,
            lifecycle:'rule_episode',ruleEpisodeOpenHash:candidate.legacyPayloadHash}).session(tx.session).lean().exec();
          const payload=plainObject(alert?.payload),ai=plainObject(payload?.aiRule);
          if(alert&&incident&&ai&&alert.id===joined.data.join.detectionId&&candidate.detectionId===fact.eventId&&candidate.registryId===receipt.registryId&&candidate.effectHash===joined.data.join.effectHash&&
            candidate.actionId===receipt.actionId&&candidate.receiptHash===receipt.receiptHash&&candidate.ruleId===milestone.ruleId&&
            candidate.sourceEventId===ai.eventId&&ai.ruleVersion===milestone.checkpoint.ruleRevisionId){
            const {eventId:_eventId,ruleVersion:_ruleVersion,metrics,...opening}=ai;
            const parsedOpening=RuleEpisodeOpenSchema.safeParse(opening);
            if(parsedOpening.success&&ruleEpisodeHash(metrics)===ruleEpisodeHash(parsedOpening.data.measuredEvidence)&&alert.ts===fact.occurredAt&&
              alert.siteId===parsedOpening.data.siteId&&(incident.registryId===undefined||incident.registryId===receipt.registryId)&&
              [ruleEpisodeEventId(parsedOpening.data,'open'),ruleEpisodeEventId({tenantId,ruleId:milestone.ruleId,episodeId:milestone.episodeId},'open')].includes(fact.eventId))
              openingProof={opening:parsedOpening.data,hash:candidate.legacyPayloadHash,incidentId:fact.incidentId,severity:fact.severity,sourceRevision:fact.sourceRevision};
          }
        }
    return openingProof;
  }
  private async fingerprint(tx:PolicyTransaction,milestone:{registryId:string;ruleId:string;episodeId:string;streamGeneration:number;milestoneId:string}){
    const head=await tx.get<Head>('head','head');if(!head?.enabled||!head.publishedRevision)throw new ServiceUnavailableException('prepared_policy_unavailable');
    const raw=await tx.get<unknown>('revision',String(head.publishedRevision)),published=ResponsePolicySchema.safeParse(raw);
    if(!published.success||published.data.state!=='published')throw new ServiceUnavailableException('prepared_policy_unavailable');
    const state=await tx.latestCase(locationKey(published.data.location));
    const pinned=state?.status==='active'?await tx.get<unknown>('revision',String(state.revision)):raw;
    const key=policyHash([milestone.registryId,milestone.ruleId,milestone.episodeId,milestone.streamGeneration]);
    return policyHash([head,raw,state??null,pinned??null,await tx.get('checkpoint',key),await tx.get('receipt',milestone.milestoneId)]);
  }
  onModuleDestroy(){this.client?.close();this.topology?.close();}
}
