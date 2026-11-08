import type {ResponsePolicy,ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import type {ResponsePolicyV2EvidenceCut,ResponsePolicyV2EvidenceRequest} from '../response-policy/response-policy-v2-evidence.owner';
import {RuleActionableVisitOperationV1Schema,type RuleActionableVisitOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import type {VisitHistoricalAuthority} from './visit-historical-authority';
import {RuleActionablePredicateTransitionOperationV1Schema,type RuleActionablePredicateTransitionOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import type {PredicateTransitionProof} from '../response-policy/response-policy.contract';
import type {RuleMilestoneV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
import {countScope,scopeKey,ownerHash,verifiedMilestone,type IntakeRow} from '../measurement-rule-counts/measurement-rule-counts.contract';
import {mapPredicateTransition} from './predicate-transition-mapping';
import {resolutionCurrentInSession} from './policy-resolution-capture';
import {readFileSync} from 'node:fs';
import type {ClientProxy} from '@nestjs/microservices';
import type {ClientSession,Connection,Model} from 'mongoose';
import {firstValueFrom,timeout} from 'rxjs';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {CAPTURE_CLOCK_COMMANDS} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {PolicyLocationV1Schema,PolicyLocationMembershipResultV1Schema,POLICY_LOCATION_COMMANDS,policyLocationFactLocation} from '@veyviz/contracts/dist/policy-location-v1';
import {RuleActionableTimerOperationV1Schema,RuleActionableHealthOperationV1Schema,RuleActionableLedgerOperationV1Schema,RuleActionableOwnedOperationV1Schema,ruleActionableOperationHash,type RuleActionableOwnedOperationV1,type RuleActionableHealthOperationV1,type RuleActionableLedgerOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {RULE_IMMUTABLE_OCCURRENCE_READ,RuleImmutableOccurrenceReadResultV1Schema,verifyImmutableOccurrenceCut} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import {RuleActionableNativeSourceOperationV1Schema,ruleActionableOperationHash,type RuleActionableNativeSourceOperationV1,type RuleActionablePinV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {RuleCheckpointV1Schema,type RuleCheckpointV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {MeasurementPlanWorkInstallV2Schema} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {RESPONSE_POLICY_MODEL,MongoResponsePolicyStore,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyV1Schema,PolicyFactSchema,locationKey,policyHash,policyWithdrawalCutoff,type ActionableFact,type CaseState,type Head,type PolicyTransaction,type ResponsePolicyV1,type VerifiedInput,type PolicyFact,type CoverageProofV1,type PolicyCoverageProof,type LedgerEffectiveRootsProof} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {NativePolicyEvidenceAdapter,nativeEvidenceHash,type PreparedNativePolicyEvidenceSet,type NativePolicyTimerEvidenceOwner,type NativeImmutableTimerOperation} from './native-policy-evidence';
import {isV2NativeNoEffectShape} from '../response-policy/response-policy-v2-native-shape';
import {ConfiguredPolicyProgress,PolicyProgressIdentitySchema,type PolicyProgressIdentity} from './configured-policy-progress';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {sourceControlPolicyId,SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema} from './source-owner/notification-source-owner.contract';
import {PolicyActionableCapture,policyFactLineage} from './policy-actionable-capture';
import {ActionableFactSchema,ActionableReferenceSchema} from './notification-decisions.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import type {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {AlertsWorkCurrentProjection,workHeadKey} from './alerts-work-current-projection';
import {policyCatalogFenceScope} from '../response-policy/response-policy.store';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import {HealthHistoricalAuthority} from './health-historical-authority';
import {LedgerHistoricalAuthority} from './ledger-historical-authority';

const unavailable=()=>new Error('native_policy_runtime_evidence_unavailable');
type OriginalEvidence=Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>;
type Source={policyId:string;key:string;causalActionId:string};
type Original={identity:PolicyProgressIdentity;source:Source;evidence:OriginalEvidence};
type WorkProof=Awaited<ReturnType<AlertsWorkCurrentProjection['prepare']>>;
type V2SourceCurrent={heads:PreparedNativePolicyEvidenceSet['currentHeads'];immutableCuts:PreparedNativePolicyEvidenceSet['closedCuts'];validUntil:number};
type V2SourceLease={policy:ResponsePolicyV2;evidence:OriginalEvidence;source:Source;current:V2SourceCurrent;check:(tx:PolicyTransaction)=>Promise<boolean>;active:boolean};
export type V2SourceInvocation={evidence:OriginalEvidence;inputs:VerifiedInput[];check:(tx:PolicyTransaction)=>Promise<boolean>;
  readCurrent?: (tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest)=>Promise<ResponsePolicyV2EvidenceCut|null>;current:V2SourceCurrent;token:object};
export type PredicateAggregate={proofs:ReadonlyMap<string,PredicateTransitionProof>;hash?:string};
type PredicateIssued={input:VerifiedInput;proof:PredicateTransitionProof;receiptHash:string;captureEventId:string;captureFrameHash:string;captureReceiptHash:string;milestone:RuleMilestoneV1};
const commands={checkpoint:'analytics.rule-readback.checkpoint.v1',evidence:'analytics.rule-readback.evidence.v1',
  sources:'analytics.rule-readback.sources.v1',count:'analytics.rule-readback.count-cut.v1',milestones:'analytics.rule-readback.milestones.v1'} as const;
/** Include Map entries explicitly. Object hashing alone silently omits coverage. */
export const nativePolicyEvidenceFingerprint=(e:PreparedNativePolicyEvidenceSet)=>policyHash({...e,
  coverage:[...e.coverage.entries()].sort(([a],[b])=>a.localeCompare(b))});
type Lease={resolution?:ActionableFact;fingerprint:string;originalsHash:string;policy:ResponsePolicyV1;state:CaseState;originals:Original[];works:WorkProof[];checkpoints:RuleCheckpointV1[];active:boolean;session?:ClientSession;
  operationHash?:string;enrollmentSession?:ClientSession;locationHash?:string;healthInputs:VerifiedInput[];healthHash:string;visitInputs:VerifiedInput[];visitHash:string;incomingVisit?:VerifiedInput;visitOperation?:RuleActionableVisitOperationV1;visitRefreshedHash?:string;timerAuxiliary?:{proofHash?:string;inputsHash:string;coverageHash:string;lineageHash:string};incomingHealth?:VerifiedInput;healthOperation?:RuleActionableHealthOperationV1;healthRefreshedHash?:string;incomingLedger?:VerifiedInput;ledgerOperation?:RuleActionableLedgerOperationV1;ledgerRefreshedHash?:string;incomingPredicate?:PredicateIssued;predicateOperation?:RuleActionablePredicateTransitionOperationV1;predicateRefreshedHash?:string;retainedPredicates?:PredicateIssued[];retainedPredicateHash?:string};
function predicateGuardState(state:CaseState|null|undefined,lease:Lease,operation:RuleActionablePredicateTransitionOperationV1,receipt:{status:string;hash:string}|null){
  const original=policyHash(state)===policyHash(lease.state)||!!lease.predicateRefreshedHash&&policyHash(state)===lease.predicateRefreshedHash;
  const advanced=!!state&&state.version===operation.caseVersion+1&&(receipt?.status==='accepted'||receipt?.status==='evaluating')&&
    receipt.hash===operation.pointFactHash&&state.facts.some(fact=>fact.id===operation.pointFactId&&policyHash(fact)===operation.pointFactHash);
  return {original,advanced};
}
type OpeningLease={hash:string;policy:ResponsePolicyV1;locationHash:string;works:WorkProof[];coverage:Map<string,CoverageProofV1>;evidence:OriginalEvidence;state:CaseState|null;
  retained?:PreparedNativePolicyEvidenceSet;refreshedHash?:string;resultHash?:string;active:boolean;session?:ClientSession;
  check?:(tx:PolicyTransaction,policy:ResponsePolicyV1)=>Promise<boolean>};
const factKey=(fact:PolicyFact)=>policyHash([fact.kind,fact.registryId,fact.sourceId,fact.episodeId,fact.predicateIndex??null]);

/** Real owner composition: RPCs finish before Mongo; local SOURCE/work/policy fences repeat on every retry. */
export class NativePolicyRuntimeEvidence implements NativePolicyTimerEvidenceOwner{
  private analytics?:ClientProxy;private topology?:ClientProxy;private readonly rows:Model<ResponsePolicyRecord>;
  private readonly store:MongoResponsePolicyStore;private readonly progress:ConfiguredPolicyProgress;
  private readonly issued=new WeakMap<object,Lease>();
  private readonly openings=new WeakMap<object,OpeningLease>();
  private readonly v2SourceLeases=new WeakMap<object,V2SourceLease>();
  private readonly boundNativeSource=new Map<string,{lease:V2SourceLease;operation:RuleActionableNativeSourceOperationV1}>();
  private readonly predicateIssues=new WeakMap<object,{evidence:PreparedNativePolicyEvidenceSet;fingerprint:string}>();
  private readonly predicateAggregates=new WeakMap<object,string>();
  private readonly enrollment=new Map<string,{evidence:PreparedNativePolicyEvidenceSet;lease:Lease}>();
  private readonly healthEnrollment=new Map<string,{evidence:PreparedNativePolicyEvidenceSet;lease:Lease}>();
  private readonly ledgerEnrollment=new Map<string,{evidence:PreparedNativePolicyEvidenceSet;lease:Lease}>();
  private visit?:VisitHistoricalAuthority;
  private readonly visitEnrollment=new Map<string,{evidence:PreparedNativePolicyEvidenceSet;lease:Lease}>();
  private readonly predicateEnrollment=new Map<string,{evidence:PreparedNativePolicyEvidenceSet;lease:Lease;issued:PredicateIssued}>();
  sourceReader():Pick<MongoNotificationSourceOwner,'readCurrentInSession'>{return this.source;}
  usesConnection(connection:Connection){return this.connection===connection;}
  constructor(private readonly connection:Connection,private readonly prepared:PreparedPolicyMilestone,
    private readonly source:MongoNotificationSourceOwner,private readonly work:AlertsWorkCurrentProjection,private readonly operations:PreparedPolicyOperation,
    private readonly health?:HealthHistoricalAuthority,private readonly ledger?:LedgerHistoricalAuthority){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.store=new MongoResponsePolicyStore(connection);this.progress=new ConfiguredPolicyProgress(connection);
  }
  /** Bind one owner-issued, phase-local SOURCE lease to an exact durable operation. */
  async withNativeSourceBinding<T>(token:object,raw:unknown,work:()=>Promise<T>):Promise<T>{
    const lease=this.v2SourceLeases.get(token),operation=RuleActionableNativeSourceOperationV1Schema.parse(raw);
    if(!lease?.active||ruleActionableOperationHash(operation)!==operation.inputHash||this.boundNativeSource.has(operation.inputHash)||
      operation.tenantId!==lease.policy.tenantId||operation.policyId!==lease.policy.policyId||operation.policyRevision!==lease.policy.revision||operation.policyHash!==policyHash(lease.policy)||
      operation.sourceCausalActionId!==lease.source.causalActionId||operation.sourcePolicyId!==lease.source.policyId||operation.sourceKey!==lease.source.key||
      operation.sourceActionId!==lease.evidence.receipt.actionId||operation.sourceReceiptHash!==lease.evidence.receipt.receiptHash||operation.decisionId!==lease.evidence.decisionId||
      operation.milestoneId!==lease.evidence.milestone.milestoneId||operation.milestoneHash!==lease.evidence.milestone.payloadHash||
      policyHash(operation.heads)!==policyHash(lease.current.heads)||policyHash(operation.immutableCuts??[])!==policyHash(lease.current.immutableCuts))throw unavailable();
    this.boundNativeSource.set(operation.inputHash,{lease,operation});try{return await work();}finally{this.boundNativeSource.delete(operation.inputHash);}
  }
  async assertNativeSourceInSession(session:ClientSession,operation:RuleActionableNativeSourceOperationV1,_phase:'enroll'|'consume'){
    const bound=this.boundNativeSource.get(operation.inputHash),lease=bound?.lease,completion=lease?.evidence.receipt.completions.find(value=>value.decisionId===operation.decisionId);
    if(!lease?.active||!bound||policyHash(bound.operation)!==policyHash(operation)||!completion||completion.result!=='true'||completion.decisionHash!==operation.decisionHash||
      operation.registryId!==lease.evidence.receipt.registryId||operation.ruleId!==lease.evidence.milestone.ruleId||operation.episodeId!==lease.evidence.milestone.episodeId||
      !session.inTransaction()||Reflect.get(session,'client')!==this.connection.getClient()||lease.current.validUntil<=Date.now())return false;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      if(!await lease.check(tx))return false;
      const opening=await this.prepared.sourceOpeningInSession(tx,lease.evidence,lease.source);
      const scope={tenantId:operation.tenantId,policyId:sourceControlPolicyId(operation.tenantId)};
      const joined=await this.rows.findOne({tenantId:operation.tenantId,policyId:operation.sourcePolicyId,kind:'i4.configured-effect-pending',key:operation.sourceKey}).session(session).lean().exec();
      const completionRow=await this.rows.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:operation.sourceCausalActionId}).session(session).lean().exec();
      const snapshotRow=await this.rows.findOne({...scope,kind:'i4.policy-candidates',key:operation.sourceCausalActionId}).session(session).lean().exec();
      const snapshot=PolicyCandidateSnapshotSchema.safeParse(snapshotRow?.data),sourceCompletion=SourceProducerCompletionSchema.safeParse(completionRow?.data);
      return !!opening&&!!joined&&policyHash(joined.data)===operation.sourceJoinHash&&sourceCompletion.success&&policyHash(sourceCompletion.data)===operation.sourceCompletionHash&&
        snapshot.success&&policyHash(snapshot.data)===operation.candidateSnapshotHash&&
        [...snapshot.data.candidates,...snapshot.data.pinnedCases].some(value=>value.policyId===operation.policyId&&value.revision===operation.policyRevision&&value.policyHash===operation.policyHash);
    });
  }
  async nativeSourceResultHashInSession(session:ClientSession,operation:RuleActionableNativeSourceOperationV1,result:unknown){
    const bound=this.boundNativeSource.get(operation.inputHash),lease=bound?.lease;if(!lease?.active||!await this.assertNativeSourceInSession(session,operation,'consume'))return null;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const snapshotRow=await this.rows.findOne({tenantId:operation.tenantId,policyId:sourceControlPolicyId(operation.tenantId),kind:'i4.policy-candidates',key:operation.sourceCausalActionId}).session(session).lean().exec();
      const snapshot=PolicyCandidateSnapshotSchema.parse(snapshotRow?.data),identity={tenantId:operation.tenantId,registryId:operation.registryId,causalActionId:operation.sourceCausalActionId,
        policyId:operation.policyId,actionId:operation.sourceActionId,receiptHash:operation.sourceReceiptHash,decisionId:operation.decisionId,decisionHash:operation.decisionHash,
        milestoneId:operation.milestoneId,milestoneHash:operation.milestoneHash};
      const status=(result as {data?:{status?:unknown}})?.data?.status;
      const entry=status==='duplicate'?await this.progress.resultInSession(tx,identity,snapshot):await this.progress.nativeSourceEntryInSession(tx,identity,snapshot,result);
      if(entry?.disposition==='not_applicable'){
        const association=await tx.get('v2.active-case',operation.associationKey);
        if(operation.priorCase.state==='absent'){if(association!==null)return null;}
        else{const state=await tx.get('case',operation.priorCase.caseId);if(policyHash(association)!==operation.priorCase.associationHash||policyHash(state)!==operation.priorCase.caseHash)return null;}
      }
      return entry?policyHash({operation:operation.inputHash,entry,result}):null;
    });
  }
  consumeV2SourceInSession<T>(session:ClientSession,operation:RuleActionableNativeSourceOperationV1,pin:RuleActionablePinV1,work:()=>Promise<T>){
    return this.operations.consumeNativeSourceInSession(session,operation,pin,work);
  }
  /** Enroll and pin an exact native SOURCE before its first durable policy progress. */
  async withV2SourceOperation<T>(policy:ResponsePolicyV2,original:OriginalEvidence,source:Source,
    work:(invocation:V2SourceInvocation,operation:RuleActionableNativeSourceOperationV1,pin:RuleActionablePinV1)=>Promise<T>):Promise<T>{
    const matched=policy.selectors[0]?.sourceId===original.milestone.ruleId;
    const lease=async<R>(callback:(value:V2SourceInvocation)=>Promise<R>)=>{
      const evidence=await this.prepared.prepareRetainedNativeEvidence(original.receipt,original.decisionId);
      return matched?this.withV2OpeningInputs(policy,evidence,source,(inputs,check,readCurrent,current,token)=>callback({evidence,inputs,check,readCurrent,current,token}),true):
        this.withV2UnrelatedSource(policy,evidence,source,(check,current,token)=>callback({evidence,inputs:[],check,current,token}),true);
    };
    const old=await this.store.transaction(policy.tenantId,policy.policyId,tx=>tx.get<{operation?:RuleActionableNativeSourceOperationV1}>('native-source-evaluation-slot',original.milestone.milestoneId));
    if(old?.operation){const status=await this.operations.status({tenantId:policy.tenantId,operationId:old.operation.operationId,inputHash:old.operation.inputHash});
      if(status.data)await this.operations.recover(old.operation);else await this.operations.clearUnenrolledNativeSourceSlot(old.operation);throw unavailable();}
    const operation=await lease(async value=>this.store.transaction(policy.tenantId,policy.policyId,async tx=>{
      if(!tx.session||!await value.check(tx))throw unavailable();
      const slot=await tx.get<{attemptGeneration:number;operation?:RuleActionableNativeSourceOperationV1}>('native-source-evaluation-slot',original.milestone.milestoneId);
      if(slot?.operation)throw unavailable();
      const associationKey=policyHash([locationKey(policy.location),'location']);
      const association=await tx.get<{caseId:string}>('v2.active-case',associationKey),state=association?await tx.get<CaseState>('case',association.caseId):null;
      if(association&&!state)throw unavailable();
      const opening=await this.prepared.sourceOpeningInSession(tx,value.evidence,source);if(!opening)throw unavailable();
      const scope={tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId)};
      const joined=await this.rows.findOne({tenantId:policy.tenantId,policyId:source.policyId,kind:'i4.configured-effect-pending',key:source.key}).session(tx.session).lean().exec();
      const completion=await this.rows.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:source.causalActionId}).session(tx.session).lean().exec();
      const snapshot=await this.rows.findOne({...scope,kind:'i4.policy-candidates',key:source.causalActionId}).session(tx.session).lean().exec();
      if(!joined)throw unavailable();const sourceCompletion=SourceProducerCompletionSchema.parse(completion?.data),candidateSnapshot=PolicyCandidateSnapshotSchema.parse(snapshot?.data);
      const decision=value.evidence.receipt.completions.find(item=>item.decisionId===value.evidence.decisionId);if(!decision||decision.result!=='true')throw unavailable();
      const attemptGeneration=slot?.attemptGeneration??0,body={version:1 as const,purpose:'native_source_evaluation' as const,tenantId:policy.tenantId,
        operationId:`native-source-evaluation:${policyHash([policy.tenantId,policy.policyId,original.milestone.milestoneId,attemptGeneration])}`,inputHash:'0'.repeat(64),
        policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),attemptGeneration,sourceCausalActionId:source.causalActionId,
        sourcePolicyId:source.policyId,sourceKey:source.key,sourceActionId:value.evidence.receipt.actionId,sourceReceiptHash:value.evidence.receipt.receiptHash,
        sourceJoinHash:policyHash(joined.data),sourceCompletionHash:policyHash(sourceCompletion),candidateSnapshotHash:policyHash(candidateSnapshot),
        registryId:value.evidence.receipt.registryId,ruleId:value.evidence.milestone.ruleId,episodeId:value.evidence.milestone.episodeId,
        decisionId:value.evidence.decisionId,decisionHash:decision.decisionHash,milestoneId:value.evidence.milestone.milestoneId,milestoneHash:value.evidence.milestone.payloadHash,
        associationKey,priorCase:association&&state?{state:'present' as const,caseId:state.id,caseVersion:state.version,caseHash:policyHash(state),associationHash:policyHash(association)}:{state:'absent' as const},
        heads:value.current.heads,...(value.current.immutableCuts.length?{immutableCuts:value.current.immutableCuts}:{})};
      const result=RuleActionableNativeSourceOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
      await tx.put('native-source-evaluation-slot',result.milestoneId,{attemptGeneration,inputHash:result.inputHash,operation:result});return result;
    }));
    let enrolled=false,committed=false;
    try{
      await lease(value=>this.withNativeSourceBinding(value.token,operation,async()=>{if(await this.operations.enrollNativeSource(operation)!=='open')throw unavailable();enrolled=true;}));
      const pin=await this.operations.acquire(operation);
      const result=await lease(value=>this.withNativeSourceBinding(value.token,operation,()=>work(value,operation,pin)));
      const terminal=await this.operations.status({tenantId:operation.tenantId,operationId:operation.operationId,inputHash:operation.inputHash});
      if(terminal.data?.status!=='committed')throw unavailable();committed=true;return result;
    }finally{
      if(enrolled){if(!committed)try{await this.operations.abort(operation);}catch{/* Durable recovery owns an uncertain terminal. */}
        try{await this.operations.release(operation);await this.operations.advanceNativeSourceSlot(operation);}catch{/* Durable recovery retains the release obligation. */}}
      else try{await this.operations.clearUnenrolledNativeSourceSlot(operation);}catch{/* An unknown enrollment remains for recovery. */}
    }
  }
  installVisitAuthority(authority:VisitHistoricalAuthority){if(!authority||this.visit&&this.visit!==authority)throw unavailable();this.visit=authority;}
  visitAuthorityInstalled(authority:VisitHistoricalAuthority){return !!authority&&this.visit===authority;}
  visitInputsFor(evidence:PreparedNativePolicyEvidenceSet){const lease=this.issued.get(evidence);
    if(!lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||lease.visitHash!==policyHash(lease.visitInputs)||evidence.validUntil<=Date.now()||lease.visitInputs.some(input=>input.validUntil<=Date.now()))throw unavailable();
    return structuredClone(lease.visitInputs);
  }
  private async assertAuxiliary(tx:PolicyTransaction,input:VerifiedInput){
    if(input.fact.kind==='ledger_overdue'&&input.fact.status==='observed_occurrence')return !!this.ledger&&await this.ledger.assertCurrent(tx,input);
    return !!this.health&&await this.health.assertCurrent(tx,input);
  }
  private async nativeWorks(checkpoints:RuleCheckpointV1[]){
    const assignments=new Map<string,Parameters<AlertsWorkCurrentProjection['prepare']>[0]>();
    for(const checkpoint of checkpoints)for(const source of checkpoint.sources){
      const scope=policyCatalogFenceScope(checkpoint.tenantId),row=await this.rows.findOne({tenantId:checkpoint.tenantId,policyId:scope.policyId,
        kind:'i4.work-head',key:workHeadKey(checkpoint.registryId,source.measurementBindingId)}).readConcern('majority').lean().exec();
      const install=MeasurementPlanWorkInstallV2Schema.parse(row?.data),fence=install.fence;
      if(install.authorityEventId!==source.workAuthorityEventId||fence.tenantId!==checkpoint.tenantId||fence.registryId!==checkpoint.registryId||
        fence.assignmentId!==source.assignmentId||fence.workGeneration!==source.workGeneration||fence.publisherId!==source.publisherId||
        fence.sourceInstanceId!==source.sourceInstanceId||!fence.measurementBindingIds.includes(source.measurementBindingId)||fence.state!=='active')throw unavailable();
      assignments.set(policyHash(fence),fence);
    }
    const proofs:WorkProof[]=[];for(const fence of assignments.values())proofs.push(await this.work.prepare(fence));return proofs;
  }
  private async read(owner:'analytics'|'topology',cmd:string,payload:object):Promise<unknown>{
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),internalToken=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!internalToken)throw unavailable();
    const client=owner==='analytics'?(this.analytics??=createInternalTcpClient({hostEnvKeys:['ANALYTICS_SERVICE_HOST','ANALYTICS_HOST'],portEnvKeys:['ANALYTICS_SERVICE_PORT','ANALYTICS_PORT'],defaultHost:'analytics-service',defaultPort:7001})):
      (this.topology??=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT'],defaultHost:'topology-service'}));
    return firstValueFrom(client.send({cmd},{...payload,internalToken}).pipe(timeout(5000)));
  }
  private async namedLocation(expected:ResponsePolicy,checkpoint:RuleCheckpointV1){
          const row=await this.rows.findOne({tenantId:expected.tenantId,policyId:expected.policyId,kind:'i3.location-membership',key:String(expected.revision)}).readConcern('majority').lean().exec();
          const location=PolicyLocationV1Schema.parse(row?.data?.location);
          if(row?.data?.policyHash!==policyHash(expected)||row.data.policyRevision!==expected.revision||row.data.tenantId!==expected.tenantId||
            row.data.policyId!==expected.policyId||location.tenantId!==expected.tenantId)throw unavailable();
          const proof=PolicyLocationMembershipResultV1Schema.parse(await this.read('topology',POLICY_LOCATION_COMMANDS.verify,{purpose:'published_policy_membership',
            tenantId:expected.tenantId,locationId:expected.location.id,siteId:expected.location.siteId,revisionId:expected.location.revision,
            policyId:expected.policyId,policyRevision:expected.revision,policyHash:policyHash(expected),members:location.members})).data;
          const members=[...location.members].sort((a,b)=>a.registryId.localeCompare(b.registryId)||a.geometryId.localeCompare(b.geometryId));
          const body={version:1 as const,tenantId:expected.tenantId,locationId:expected.location.id,revisionId:expected.location.revision,
            policyId:expected.policyId,policyRevision:expected.revision,policyHash:policyHash(expected),membersDigest:ruleEpisodeHash(members),quality:'current_at_owner_snapshot' as const};
          if(ruleEpisodeHash(proof)!==ruleEpisodeHash({...body,proofHash:ruleEpisodeHash(body)}))throw unavailable();
          return policyLocationFactLocation(location,expected.location,{tenantId:checkpoint.tenantId,siteId:checkpoint.siteId,registryId:checkpoint.registryId,
            geometryId:checkpoint.geometry.id,geometryRevisionId:checkpoint.geometry.revisionId,geometryHash:checkpoint.geometry.hash,calibrationVersion:checkpoint.geometry.calibrationVersion});
  }
  /** Opening fact mapping uses the actual native drawing and authenticated complete location revision. */
  async withV2UnrelatedSource<T>(policy:ResponsePolicyV2,evidence:OriginalEvidence,source:Source,
    work:(check:(tx:PolicyTransaction)=>Promise<boolean>,current:V2SourceCurrent,token:object)=>Promise<T>,allowClosedPreflight=false):Promise<T>{
    const original=evidence.milestone;
    if(!isV2NativeNoEffectShape(policy)||policy.tenantId!==original.tenantId||!policy.selectors[0].registryIds.includes(original.registryId)||
      policy.selectors[0].sourceId===original.ruleId||original.kind!=='opened')throw unavailable();
    const opening=await this.store.transaction(policy.tenantId,policy.policyId,tx=>this.prepared.sourceOpeningInSession(tx,evidence,source));
    if(!opening)throw unavailable();
    const raw=await this.read('analytics',commands.checkpoint,{tenantId:original.tenantId,registryId:original.registryId,ruleId:original.ruleId,
      episodeId:original.episodeId,streamGeneration:original.streamGeneration});
    const body=raw&&typeof raw==='object'?Reflect.get(raw,'data'):null,quality=body&&typeof body==='object'?Reflect.get(body,'quality'):null;
    if(!body||typeof body!=='object'||!quality||typeof quality!=='object'||Reflect.get(quality,'status')!=='complete'||
      Reflect.get(body,'resetRequired')===true||typeof Reflect.get(body,'snapshotToken')!=='string')throw unavailable();
    const current=RuleCheckpointV1Schema.parse(Reflect.get(body,'checkpoint')),{payloadHash,...fields}=current;
    if(nativeEvidenceHash(fields)!==payloadHash||current.tenantId!==original.tenantId||current.registryId!==original.registryId||current.ruleId!==original.ruleId||
      current.episodeId!==original.episodeId||current.streamGeneration!==original.streamGeneration||
      current.decisionThrough<original.checkpoint.decisionThrough||Reflect.get(body,'throughDecision')!==current.decisionThrough||
      Reflect.get(body,'throughOperation')!==current.milestoneThrough||!current.sources.length)throw unavailable();
    let immutableCuts:PreparedNativePolicyEvidenceSet['closedCuts']=[];
    if(current.episodeState==='closed'){
      if(!allowClosedPreflight)throw unavailable();
      const result=RuleImmutableOccurrenceReadResultV1Schema.parse(await this.read('analytics',RULE_IMMUTABLE_OCCURRENCE_READ,{tenantId:original.tenantId,
        registryId:original.registryId,ruleId:original.ruleId,episodeId:original.episodeId,streamGeneration:original.streamGeneration,
        openingCheckpointHash:original.checkpoint.payloadHash})).data;
      const {evidenceHash,...body}=result,cut=verifyImmutableOccurrenceCut(result.cut,result.opening,result.closing);
      if(ruleEpisodeHash(body)!==evidenceHash||result.opening.payloadHash!==original.payloadHash||ruleEpisodeHash(result.openingPayload)!==opening.hash||
        cut.checkpointHash!==current.payloadHash||cut.decisionThrough!==current.decisionThrough)throw unavailable();
      immutableCuts=[cut];
    }
    const expiry=current.episodeState==='closed'?Date.now()+5000:Math.min(Date.now()+5000,...current.sources.map(value=>Date.parse(value.configuredEvaluationExpiresAt)));
    if(!Number.isSafeInteger(expiry)||expiry<=Date.now())throw unavailable();
    const proof={heads:current.episodeState==='closed'?[]:[{tenantId:current.tenantId,registryId:current.registryId,ruleId:current.ruleId,episodeId:current.episodeId,
      streamGeneration:current.streamGeneration,decisionThrough:current.decisionThrough,checkpointId:current.checkpointId,checkpointHash:current.payloadHash}],immutableCuts,validUntil:expiry};
    const proofHash=policyHash(proof),policyDigest=policyHash(policy),works=current.episodeState==='closed'?[]:await this.nativeWorks([current]);let session:ClientSession|undefined,active=true;
    const invoke=async(checks:Array<(session:ClientSession)=>Promise<boolean>>)=>{const check=async(tx:PolicyTransaction)=>{
      if(!active||!tx.session?.inTransaction()||Reflect.get(tx.session,'client')!==this.connection.getClient()||session&&session!==tx.session||
        policyHash(proof)!==proofHash||proof.validUntil<=Date.now())return false;session??=tx.session;
      for(const check of checks)if(!await check(session))return false;
      const head=await tx.get<Head>('head','head'),revision=await tx.get('revision',String(policy.revision));
      if(!head?.enabled||policy.revision<=policyWithdrawalCutoff(head)||policyHash(revision)!==policyDigest)return false;
      const actual=await this.prepared.sourceOpeningInSession(tx,evidence,source);return !!actual&&policyHash(actual)===policyHash(opening);
    };const token={},lease:V2SourceLease={policy,evidence,source,current:proof,check,active:true};this.v2SourceLeases.set(token,lease);
    try{return await work(check,proof,token);}finally{lease.active=false;this.v2SourceLeases.delete(token);}};
    const nest=(index:number,checks:Array<(session:ClientSession)=>Promise<boolean>>):Promise<T>=>index===works.length?invoke(checks):
      this.work.withPreparedWork(works[index],{purpose:'native_policy_unrelated_source',policyHash:policyDigest,inputsHash:proofHash},check=>nest(index+1,[...checks,check]));
    try{return await this.prepared.withOpeningEvidence(evidence,check=>nest(0,[check]));}finally{active=false;}
  }
  async withV2OpeningInputs<T>(policy:ResponsePolicyV2,evidence:OriginalEvidence,source:Source,
    work:(inputs:VerifiedInput[],check:(tx:PolicyTransaction)=>Promise<boolean>,
      readCurrent:(tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest)=>Promise<ResponsePolicyV2EvidenceCut|null>,
      current:V2SourceCurrent,token:object)=>Promise<T>,allowClosedPreflight=false):Promise<T>{
    const opening=await this.store.transaction(policy.tenantId,policy.policyId,tx=>this.prepared.sourceOpeningInSession(tx,evidence,source));
    if(!opening)throw unavailable();
    const checkpoint=evidence.milestone.checkpoint;
    const projection=await this.read('topology','measurement-config-projection.read',{tenantId:policy.tenantId,registryId:evidence.receipt.registryId}) as {data?:unknown};
    const adapter=new NativePolicyEvidenceAdapter({
      readCheckpoint:scope=>this.read('analytics',commands.checkpoint,{...scope,streamGeneration:checkpoint.streamGeneration,throughDecision:checkpoint.decisionThrough}),
      readEvidencePage:scope=>this.read('analytics',commands.evidence,scope),readCountCut:scope=>this.read('analytics',commands.count,scope),
      readMilestones:scope=>this.read('analytics',commands.milestones,scope),readSources:scope=>this.read('analytics',commands.sources,scope),
      readCaptureClockReceipt:scope=>this.read('analytics',CAPTURE_CLOCK_COMMANDS.read,scope),resolveNamedLocation:({policy:expected,checkpoint:cut})=>this.namedLocation(expected,cut),
    });
    const prepared=await adapter.prepareRetainedOpening(policy,projection.data,{milestone:evidence.milestone,payload:opening.opening,payloadHash:opening.hash,
      incidentId:opening.incidentId,severity:opening.severity,sourceRevision:opening.sourceRevision});
    if(prepared.closedCuts.length||prepared.checkpoint.payloadHash!==checkpoint.payloadHash||prepared.validUntil<=Date.now())throw unavailable();
    // The immutable opening witness is separate from the current Analytics head used by cut/dispatch pins.
    const currentAdapter=new NativePolicyEvidenceAdapter({
      readCheckpoint:scope=>this.read('analytics',commands.checkpoint,scope),readEvidencePage:scope=>this.read('analytics',commands.evidence,scope),
      readCountCut:scope=>this.read('analytics',commands.count,scope),readMilestones:scope=>this.read('analytics',commands.milestones,scope),
      readSources:scope=>this.read('analytics',commands.sources,scope),readCaptureClockReceipt:scope=>this.read('analytics',CAPTURE_CLOCK_COMMANDS.read,scope),
      readImmutableOccurrence:scope=>this.read('analytics',RULE_IMMUTABLE_OCCURRENCE_READ,scope),resolveNamedLocation:({policy:expected,checkpoint:cut})=>this.namedLocation(expected,cut),
    });
    const current=await currentAdapter.prepareCurrentWithRetainedHistory(policy,projection.data,{milestone:evidence.milestone,payload:opening.opening,payloadHash:opening.hash,
      incidentId:opening.incidentId,severity:opening.severity,sourceRevision:opening.sourceRevision});
    if(current.closedCuts.length&&!allowClosedPreflight||current.currentHeads.length+current.closedCuts.length!==1||current.validUntil<=Date.now())throw unavailable();
    const currentProof={heads:structuredClone(current.currentHeads),immutableCuts:structuredClone(current.closedCuts),validUntil:current.validUntil},currentHash=policyHash(currentProof);
    // The opening's grant is historical; only the separately read current head supplies the live work lease.
    const inputs=prepared.inputs,hash=policyHash(inputs),expectedPolicy=policyHash(policy),works=current.closedCuts.length?[]:await this.nativeWorks([current.checkpoint]);
    const membership=policy.location.kind==='named_location'?await this.rows.findOne({tenantId:policy.tenantId,policyId:policy.policyId,
      kind:'i3.location-membership',key:String(policy.revision)}).readConcern('majority').lean().exec():null;
    let session:ClientSession|undefined,active=true;
    const invoke=async(checks:Array<(session:ClientSession)=>Promise<boolean>>)=>{
      const checkCurrent=async(tx:PolicyTransaction)=>{
      if(!active||!tx.session?.inTransaction()||Reflect.get(tx.session,'client')!==this.connection.getClient()||session&&session!==tx.session||policyHash(inputs)!==hash||
        policyHash(currentProof)!==currentHash||currentProof.validUntil<=Date.now()||inputs.some(input=>input.validUntil<=Date.now()))return false;
      session??=tx.session;
      for(const check of checks)if(!await check(session))return false;
      const head=await tx.get<Head>('head','head'),revision=await tx.get('revision',String(policy.revision));
      if(!head?.enabled||policy.revision<=policyWithdrawalCutoff(head)||policyHash(revision)!==expectedPolicy)return false;
      const current=await this.prepared.sourceOpeningInSession(tx,evidence,source);
      if(!current||policyHash(current)!==policyHash(opening))return false;
      if(policy.location.kind==='named_location'){
        const row=await this.rows.findOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).session(session).lean().exec();
        if(policyHash(row?.data)!==policyHash(membership?.data))return false;
      }
      return true;
      };
      // The first supported adapter is one native rule occurrence. A multi-selector cut
      // needs each source's independently verified current config, not a made-up revision.
      const readCurrent=async(tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest):Promise<ResponsePolicyV2EvidenceCut|null>=>{
        if(!await checkCurrent(tx)||policyHash(request.policy)!==expectedPolicy||policy.selectors.length!==1||inputs.length!==1)return null;
        const selector=policy.selectors[0],input=inputs[0],fact=input.fact;
        if(selector.kind!=='rule'||fact.kind!=='rule'||fact.status!=='active'||!fact.clockVerified||fact.simulation||!fact.qualifiedAtOpen||
          fact.tenantId!==policy.tenantId||fact.sourceId!==selector.sourceId||fact.domainClass!==selector.domainClass||
          !selector.registryIds.includes(fact.registryId)||!fact.ruleRevisionId||
          selector.ruleRevisions&&!selector.ruleRevisions.includes(fact.ruleRevisionId)||
          selector.predicateIndex!==undefined&&selector.predicateIndex!==fact.predicateIndex||
          request.operation==='event'&&request.eventRef!==fact.id||policyHash(await tx.get('verified-fact',fact.id))!==policyHash(fact))return null;
        const lower=fact.firstSeenAt-fact.clockErrorMs,upper=fact.firstSeenAt+fact.clockErrorMs;
        if(!Number.isSafeInteger(lower)||lower<0||!Number.isSafeInteger(upper)||upper<lower||upper>Date.now())return null;
        const payloadHash=policyHash(fact),locationHash=locationKey(policy.location);
        return {validUntil:Math.min(input.validUntil,currentProof.validUntil),facts:[{factId:fact.id,payloadHash,incidentId:fact.incidentId,registryId:fact.registryId}],
          context:{tenantId:policy.tenantId,policyId:policy.policyId,policyRevision:policy.revision,policyHash:expectedPolicy,locationHash,
            sourceRevisions:{[selector.id]:fact.ruleRevisionId},facts:[{id:fact.id,payloadHash,selectorId:selector.id,occurrenceId:fact.episodeId,
              tenantId:fact.tenantId,registryId:fact.registryId,locationHash,sourceId:fact.sourceId,sourceKind:'rule',sourceRevision:fact.ruleRevisionId,
              domainClass:fact.domainClass,ruleRevisionId:fact.ruleRevisionId,...(fact.predicateIndex===undefined?{}:{predicateIndex:fact.predicateIndex}),
              onset:{lower,upper},kind:'point'}],completeness:[],orderProofs:[],retainedFactHashes:new Set([payloadHash])}};
      };
      const token={},lease:V2SourceLease={policy,evidence,source,current:currentProof,check:checkCurrent,active:true};this.v2SourceLeases.set(token,lease);
      try{return await work(inputs,checkCurrent,readCurrent,currentProof,token);}finally{lease.active=false;this.v2SourceLeases.delete(token);}
    };
    const nest=(index:number,checks:Array<(session:ClientSession)=>Promise<boolean>>):Promise<T>=>index===works.length?invoke(checks):
      this.work.withPreparedWork(works[index],{purpose:'native_policy_opening',policyHash:expectedPolicy,inputsHash:hash},check=>nest(index+1,[...checks,check]));
    try{return await this.prepared.withOpeningEvidence(evidence,check=>nest(0,[check]));}finally{active=false;}
  }
  async openingInputs(policy:ResponsePolicyV1,evidence:OriginalEvidence,opening:{opening:unknown;hash:string;incidentId:string;severity:'low'|'medium'|'high'|'critical';sourceRevision:number}){
    const checkpoint=evidence.milestone.checkpoint;
    const projection=await this.read('topology','measurement-config-projection.read',{tenantId:policy.tenantId,registryId:evidence.receipt.registryId}) as {data?:unknown};
    // Read the immutable opening cut from the actual owner. Discard its heads: only the later CURRENT cut can acquire a delivery pin.
    const adapter=new NativePolicyEvidenceAdapter({
      readCheckpoint:scope=>this.read('analytics',commands.checkpoint,{...scope,streamGeneration:checkpoint.streamGeneration,throughDecision:checkpoint.decisionThrough}),
      readEvidencePage:scope=>this.read('analytics',commands.evidence,scope),readCountCut:scope=>this.read('analytics',commands.count,scope),
      readMilestones:scope=>this.read('analytics',commands.milestones,scope),readSources:scope=>this.read('analytics',commands.sources,scope),
      readCaptureClockReceipt:scope=>this.read('analytics',CAPTURE_CLOCK_COMMANDS.read,scope),resolveNamedLocation:({policy:expected,checkpoint:cut})=>this.namedLocation(expected,cut),
    });
    const prepared=await adapter.prepare(policy,projection.data,{milestone:evidence.milestone,payload:opening.opening,payloadHash:opening.hash,
      incidentId:opening.incidentId,severity:opening.severity,sourceRevision:opening.sourceRevision});
    if(prepared.closedCuts.length||prepared.checkpoint.payloadHash!==checkpoint.payloadHash||prepared.validUntil<=Date.now())throw unavailable();
    const inputs=prepared.inputs,row=policy.location.kind==='named_location'?await this.rows.findOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).readConcern('majority').lean().exec():null;
    // Retained coordinates come only from the actual current case, never from an incoming caller's list.
    const state=await this.store.transaction(policy.tenantId,policy.policyId,tx=>tx.latestCase(locationKey(policy.location)));
    if(state?.status==='active'&&(state.tenantId!==policy.tenantId||state.policyId!==policy.policyId||state.revision!==policy.revision))throw unavailable();
    const retained=state?.status==='active'&&state.facts.length?await this.prepare({policy,state,now:Date.now()}):undefined;
    const works=await this.nativeWorks([prepared.checkpoint]);
    const coverage=prepared.coverage;
    this.openings.set(inputs,{hash:this.openingHash(inputs,coverage,retained),policy:structuredClone(policy),
      locationHash:row?policyHash(row.data):'',works,coverage,evidence,state:state?structuredClone(state):null,retained,active:false});return inputs;
  }
  private openingHash(inputs:VerifiedInput[],coverage:Map<string,CoverageProofV1>,retained?:PreparedNativePolicyEvidenceSet){
    const base=[inputs,[...coverage.entries()].sort(([a],[b])=>a.localeCompare(b)),retained?nativePolicyEvidenceFingerprint(retained):null];
    const lineage=retained?this.ledgerLineageProofsFor(retained):new Map<string,LedgerEffectiveRootsProof>();
    const bound=lineage.size?[...base,[...lineage.entries()].sort(([a],[b])=>a.localeCompare(b))]:base;
    const predicateHash=retained?this.predicateProofHashFor(retained):undefined;
    return policyHash(predicateHash?[...bound,{predicateProofHash:predicateHash}]:bound);
  }
  private openingLease(inputs:VerifiedInput[]){
    const lease=this.openings.get(inputs);
    if(!lease||lease.hash!==this.openingHash(inputs,lease.coverage,lease.retained)||
      inputs.some(input=>input.validUntil<=Date.now()))throw unavailable();
    if(lease.retained)this.originalsForCut(lease.retained);return lease;
  }
  openingRetainedInput(inputs:VerifiedInput[],fact:PolicyFact){
    const lease=this.openingLease(inputs);if(!lease.active||!lease.session)return null;
    const retained=lease.retained&&this.issued.get(lease.retained);
    return [...(lease.retained?.inputs??[]),...(retained?.healthInputs??[]),...(retained?.visitInputs??[]),...(retained?.retainedPredicates??[]).map(point=>point.input)].find(input=>input.fact.id===fact.id&&policyHash(input.fact)===policyHash(fact))??null;
  }
  openingContains(inputs:VerifiedInput[],input:VerifiedInput){
    const lease=this.openingLease(inputs),retained=lease.retained&&this.issued.get(lease.retained);return lease.active&&!!lease.session&&(inputs.includes(input)||!!lease.retained?.inputs.includes(input)||!!retained?.healthInputs.some(value=>policyHash(value)===policyHash(input))||!!retained?.visitInputs.some(value=>policyHash(value)===policyHash(input))||!!retained?.retainedPredicates?.some(value=>policyHash(value.input)===policyHash(input)));
  }
  openingCoverage(inputs:VerifiedInput[],fact:PolicyFact){
    const lease=this.openingLease(inputs);if(!lease.active||!lease.session)return undefined;
    const proof=inputs.some(input=>input.fact.id===fact.id&&policyHash(input.fact)===policyHash(fact))?lease.coverage.get(fact.id):
      this.openingRetainedInput(inputs,fact)?lease.retained?.coverage.get(fact.id):undefined;
    return proof?structuredClone(proof):undefined;
  }
  async openingEffectiveLedgerRootsInSession(tx:PolicyTransaction,inputs:VerifiedInput[]){
    const opening=this.openingLease(inputs),retained=opening.retained&&this.issued.get(opening.retained);
    if(!opening.active||!opening.session||opening.session!==tx.session||!tx.session?.inTransaction())throw unavailable();
    if(!opening.retained||!retained)return new Map<string,LedgerEffectiveRootsProof>();
    for(const input of retained.healthInputs)if(input.fact.kind==='ledger_overdue'&&!await this.assertAuxiliary(tx,input))throw unavailable();
    return this.ledgerLineageProofsFor(opening.retained);
  }
  async openingPredicateProofsInSession(tx:PolicyTransaction,inputs:VerifiedInput[]){
    const opening=this.openingLease(inputs),retained=opening.retained&&this.issued.get(opening.retained);
    if(!opening.active||!opening.session||opening.session!==tx.session||!tx.session?.inTransaction())throw unavailable();
    if(!opening.retained||!retained)return new Map<string,PredicateTransitionProof>();
    for(const point of retained.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,retained,point))throw unavailable();
    return this.predicateProofsFor(opening.retained);
  }
  async openingHealthCoverage(inputs:VerifiedInput[],fact:PolicyFact){
    const lease=this.openingLease(inputs);if(!lease.active||!lease.session||!this.health||!this.openingRetainedInput(inputs,fact))return undefined;
    return await this.health.coverage(lease.policy,fact)??undefined;
  }
  /** Refresh only the exact retained occurrences, within the new SOURCE's actual progress transaction. */
  async runOpeningInSession<T>(tx:PolicyTransaction,inputs:VerifiedInput[],work:(wrapped:PolicyTransaction)=>Promise<T>):Promise<T>{
    const lease=this.openingLease(inputs);
    if(!lease.active||!lease.check||!tx.session?.inTransaction()||lease.session&&lease.session!==tx.session)throw unavailable();
    const state=await tx.latestCase(locationKey(lease.policy.location));
    if(policyHash(state??null)!==policyHash(lease.state)||!await lease.check(tx,lease.policy))throw unavailable();
    const receipt=await tx.get<{status:string}>('receipt',lease.evidence.milestone.milestoneId);
    if(receipt?.status!=='accepted'&&lease.retained&&state){
      const refreshed=structuredClone(state);
      refreshed.facts=state.facts.map(previous=>{
        if(previous.kind==='external_alert'&&previous.status==='observed_interval'||previous.kind==='ledger_overdue'&&previous.status==='observed_occurrence'||
          previous.kind==='rule'&&previous.status==='observed_occurrence'&&!!previous.predicateTransition||previous.kind==='external_alert'&&previous.status==='observed_occurrence'&&!!previous.historicalVisitOccurrence)return structuredClone(previous);
        const values=lease.retained!.inputs.filter(input=>factKey(input.fact)===factKey(previous));
        if(values.length!==1)throw unavailable();const next=values[0].fact,prior=previous.checkpoint,cut=next.checkpoint;
        if(policyFactLineage(previous)!==policyFactLineage(next)||!prior||!cut||cut.streamGeneration!==prior.streamGeneration||
          cut.decisionThrough<prior.decisionThrough||next.occurredAt<previous.occurredAt||
          (cut.decisionThrough===prior.decisionThrough&&policyHash(next)!==policyHash(previous))||
          previous.status==='closed'&&policyHash(next)!==policyHash(previous))throw unavailable();return structuredClone(next);
      });
      lease.refreshedHash=policyHash(refreshed);
      for(const input of lease.retained.inputs)await tx.append('verified-fact',input.fact.id,input.fact);
      await tx.put('case',state.id,refreshed);
    }
    const result=await work(tx),savedReceipt=await tx.get<{status:string}>('receipt',lease.evidence.milestone.milestoneId);
    if(savedReceipt?.status!=='accepted')throw unavailable();
    const after=await tx.latestCase(locationKey(lease.policy.location)),expected=new Map<string,PolicyFact>();
    for(const input of (lease.retained&&this.issued.get(lease.retained)?.healthInputs)??[])expected.set(factKey(input.fact),input.fact);
    for(const input of (lease.retained&&this.issued.get(lease.retained)?.visitInputs)??[])expected.set(factKey(input.fact),input.fact);
    for(const input of lease.retained?.inputs??[])if(input.fact.status!=='closed'||Date.now()-input.fact.occurredAt<=lease.policy.windowMs)expected.set(factKey(input.fact),input.fact);
    for(const input of inputs)expected.set(factKey(input.fact),input.fact);
    if(!after||after.tenantId!==lease.policy.tenantId||after.policyId!==lease.policy.policyId||after.revision!==lease.policy.revision||
      (receipt?.status==='accepted'?policyHash(after)!==policyHash(state):
        after.facts.length!==expected.size||new Set(after.facts.map(factKey)).size!==after.facts.length||
        after.facts.some(fact=>policyHash(expected.get(factKey(fact)))!==policyHash(fact))))throw unavailable();
    lease.resultHash=policyHash(after);if(!await lease.check(tx,lease.policy))throw unavailable();return result;
  }
  async withOpeningInputs<T>(inputs:NonNullable<Awaited<ReturnType<NativePolicyRuntimeEvidence['openingInputs']>>>,work:(check:(tx:PolicyTransaction,policy:ResponsePolicyV1)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const lease=this.openingLease(inputs);if(lease.active)throw unavailable();lease.active=true;
    const retained=lease.retained&&this.issued.get(lease.retained),originals=lease.retained?this.originalsForCut(lease.retained):[];
    const invoke=(checks:Array<(session:ClientSession)=>Promise<boolean>>)=>{
      const check=async(tx:PolicyTransaction,policy:ResponsePolicyV1)=>{
      if(!lease.active||this.openingLease(inputs)!==lease||policyHash(policy)!==policyHash(lease.policy)||
        !tx.session?.inTransaction()||(lease.session&&lease.session!==tx.session)||inputs.some(input=>input.validUntil<=Date.now()))return false;
      lease.session??=tx.session;
      for(const check of checks)if(!await check(tx.session))return false;
      for(const input of retained?.healthInputs??[])if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of retained?.visitInputs??[])if(!this.visit||!await this.visit.assertCurrent(tx,input))return false;
      const head=await tx.get<any>('head','head'),published=await tx.get('revision',String(policy.revision)),state=await tx.latestCase(locationKey(policy.location));
      if(!head?.enabled||policy.revision<=policyWithdrawalCutoff(head)||policyHash(published)!==policyHash(policy)||
        ![policyHash(lease.state),lease.refreshedHash,lease.resultHash].includes(policyHash(state??null)))return false;
      for(const original of originals){
        if(policyHash(state??null)===policyHash(lease.state))await this.checkOriginal(tx,original,policy,retained!.state);
        else if(!await this.prepared.sourceOpeningInSession(tx,original.evidence,original.source))return false;
      }
      if(policy.location.kind==='named_location'){
        const row=await this.rows.findOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).session(tx.session).lean().exec();
        if(policyHash(row?.data)!==lease.locationHash)return false;
      }return true;
      };lease.check=check;return work(check);
    };
    const evidences=[lease.evidence,...originals.map(original=>original.evidence)],works=[...lease.works,...(retained?.works??[])];
    const nest=(index:number,checks:Array<(session:ClientSession)=>Promise<boolean>>):Promise<T>=>index===evidences.length+works.length?invoke(checks):
      index<evidences.length?this.prepared.withOpeningEvidence(evidences[index],check=>nest(index+1,[...checks,check])):
      this.work.withPreparedWork(works[index-evidences.length],{purpose:'native_policy_opening',policyHash:policyHash(lease.policy),inputsHash:lease.hash},check=>nest(index+1,[...checks,check]));
    try{return await nest(0,[]);}finally{lease.active=false;lease.check=undefined;this.openings.delete(inputs);if(lease.retained)this.issued.delete(lease.retained);}
  }
  private async original(policy:ResponsePolicyV1,state:CaseState,fact:CaseState['facts'][number]):Promise<Original>{
    // Coordinates come from the retained case. No caller identity can create an original result or SOURCE join.
    const joins=await this.rows.find({tenantId:policy.tenantId,kind:'i4.configured-effect-pending','data.status':'joined',
      'data.candidate.registryId':fact.registryId,'data.candidate.ruleId':fact.sourceId,'data.candidate.sourceEventId':fact.openingSourceId,'data.candidate.operation':'open'})
      .readConcern('majority').limit(2).lean().exec();
    if(joins.length!==1)throw unavailable();const join=joins[0],causalActionId=join.data?.join?.sourceCausalActionId;
    const results=await this.rows.find({tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId),kind:'i4.policy-progress-result',
      'data.identity.policyId':policy.policyId,'data.identity.causalActionId':causalActionId,'data.caseId':state.id})
      .readConcern('majority').limit(2).lean().exec();
    if(results.length!==1)throw unavailable();const identity=PolicyProgressIdentitySchema.parse(results[0].data?.identity);
    if(identity.tenantId!==policy.tenantId||identity.registryId!==fact.registryId||identity.policyId!==policy.policyId||identity.causalActionId!==causalActionId)throw unavailable();
    const saved=await this.rows.findOne({tenantId:policy.tenantId,policyId:`i4-configured-intake:${policyHash([policy.tenantId,identity.registryId,identity.actionId])}`,
      kind:'i4.configured-action-intake',key:'receipt'}).readConcern('majority').lean().exec();
    const receipt=ConfiguredActionReceiptSchema.parse(saved?.data?.receipt),evidence=await this.prepared.prepareRetainedNativeEvidence(receipt,identity.decisionId);
    if(evidence.milestone.ruleId!==fact.sourceId||evidence.milestone.episodeId!==fact.episodeId||evidence.milestone.checkpoint.ruleRevisionId!==fact.ruleRevisionId)throw unavailable();
    const original={identity,source:{policyId:join.policyId,key:join.key,causalActionId},evidence};
    await this.store.transaction(policy.tenantId,policy.policyId,async tx=>{if(!tx.session?.inTransaction())throw unavailable();
      await touchActiveAlertsTenant(this.connection,tx.session,policy.tenantId);return this.checkOriginal(tx,original,policy,state);});return original;
  }
  private async checkOriginal(tx:PolicyTransaction,original:Original,policy:ResponsePolicyV1,state:CaseState){
    const {identity,evidence,source}=original;
    if(!tx.session?.inTransaction())throw unavailable();
    const originalRow=await this.rows.findOne({tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId),kind:'i4.policy-candidates',key:identity.causalActionId}).session(tx.session).lean().exec();
    const snapshot=PolicyCandidateSnapshotSchema.parse(originalRow?.data),result=await this.progress.resultInSession(tx,identity,snapshot);
    if(!result||result.caseId!==state.id||result.policyRevision!==policy.revision||result.receipt.data.status!=='accepted')throw unavailable();
    if(result.disposition==='held'){
      // Unknown future conditions do not erase an authentic accepted opening/case. They do not qualify a stage.
      const edge=result.caseContinuation,caseWrites=result.writes.filter(write=>write.kind==='case'&&write.key===state.id),
        traceWrites=result.writes.filter(write=>write.kind==='trace'&&edge&&write.key===`${state.id}:${edge.afterVersion}`);
      const trace=edge?await tx.get<{reasons?:Array<{stageId:string;state:string}>}>('trace',`${state.id}:${edge.afterVersion}`):null,reasons=trace?.reasons;
      if(!edge||edge.caseId!==state.id||edge.policyRevision!==policy.revision||caseWrites.length!==1||traceWrites.length!==1||
        policyHash(trace)!==traceWrites[0].afterHash||!Array.isArray(reasons)||reasons.length!==policy.stages.length||
        policy.stages.some(stage=>reasons.filter(reason=>reason.stageId===stage.id&&['qualified','not_matched','unknown'].includes(reason.state)).length!==1))throw unavailable();
    }
    const opening=await this.prepared.sourceOpeningInSession(tx,evidence,source);
    if(!opening)throw unavailable();return opening;
  }
  async prepare({policy,state,now,resolution}:{policy:ResponsePolicyV1;state:CaseState;now:number;resolution?:ActionableFact}):Promise<PreparedNativePolicyEvidenceSet>{
    policy=ResponsePolicyV1Schema.parse(policy);
    if(resolution){if(state.status!=='closed'||resolution.caseId!==state.id||resolution.tenantId!==state.tenantId||resolution.policyId!==state.policyId||
      !await this.store.transaction(policy.tenantId,policy.policyId,tx=>resolutionCurrentInSession(tx,resolution,this.connection)))throw unavailable();}
    if(state.tenantId!==policy.tenantId||state.policyId!==policy.policyId||state.revision!==policy.revision||(state.status!=='active'&&!resolution)||
      !state.facts.length||state.facts.length>policy.maxSources||!Number.isSafeInteger(now))throw unavailable();
    const originals:Original[]=[],parts:Awaited<ReturnType<NativePolicyEvidenceAdapter['prepare']>>[]=[],healthInputs:VerifiedInput[]=[],visitInputs:VerifiedInput[]=[];
    const nativeFacts=state.facts.filter(fact=>fact.kind==='rule'&&!fact.predicateTransition),predicateFacts=state.facts.filter(fact=>fact.kind==='rule'&&!!fact.predicateTransition),healthFacts=state.facts.filter(fact=>fact.kind==='external_alert'&&fact.status==='observed_interval');
    const ledgerFacts=state.facts.filter(fact=>fact.kind==='ledger_overdue'&&fact.status==='observed_occurrence');
    const visitFacts=state.facts.filter(fact=>fact.kind==='external_alert'&&fact.status==='observed_occurrence'&&!!fact.historicalVisitOccurrence);
    if(!nativeFacts.length||nativeFacts.length+predicateFacts.length+healthFacts.length+ledgerFacts.length+visitFacts.length!==state.facts.length||healthFacts.length&&!this.health||ledgerFacts.length&&!this.ledger||visitFacts.length&&!this.visit)throw unavailable();
    for(const fact of healthFacts){const input=await this.health!.verifyRetainedFact(fact,policy);if(!input)throw unavailable();healthInputs.push(input);}
    for(const fact of ledgerFacts){const input=await this.ledger!.verifyRetainedFact(fact,policy);if(!input)throw unavailable();healthInputs.push(input);}
    for(const fact of visitFacts){const input=await this.visit!.verifyRetainedFact(fact,policy);if(!input)throw unavailable();visitInputs.push(input);}
    const retainedPredicates:PredicateIssued[]=[];
    const occurrences=[...new Map(nativeFacts.map(fact=>[policyHash([fact.registryId,fact.sourceId,fact.episodeId,fact.openingSourceId]),fact])).values()];
    for(const fact of occurrences){
      if(fact.kind!=='rule'||fact.tenantId!==policy.tenantId)throw unavailable();
      const original=await this.original(policy,state,fact);originals.push(original);
      const opening=await this.store.transaction(policy.tenantId,policy.policyId,async tx=>{if(!tx.session?.inTransaction())throw unavailable();
        await touchActiveAlertsTenant(this.connection,tx.session,policy.tenantId);return this.checkOriginal(tx,original,policy,state);});
      const projection=await this.read('topology','measurement-config-projection.read',{tenantId:policy.tenantId,registryId:fact.registryId}) as {data?:unknown};
      const adapter=new NativePolicyEvidenceAdapter({
        readCheckpoint:scope=>this.read('analytics',commands.checkpoint,scope),readEvidencePage:scope=>this.read('analytics',commands.evidence,scope),
        readCountCut:scope=>this.read('analytics',commands.count,scope),readMilestones:scope=>this.read('analytics',commands.milestones,scope),
        readSources:scope=>this.read('analytics',commands.sources,scope),readCaptureClockReceipt:scope=>this.read('analytics',CAPTURE_CLOCK_COMMANDS.read,scope),
        readImmutableOccurrence:scope=>this.read('analytics',RULE_IMMUTABLE_OCCURRENCE_READ,scope),
        resolveNamedLocation:async({policy:expected,checkpoint})=>this.namedLocation(expected,checkpoint),
      });
      const openingInput={milestone:original.evidence.milestone,payload:opening.opening,payloadHash:opening.hash,
        incidentId:opening.incidentId,severity:opening.severity,sourceRevision:opening.sourceRevision};
      const part=await adapter.prepare(policy,projection.data,openingInput);parts.push(part);
      const retained=predicateFacts.filter(value=>value.registryId===fact.registryId&&value.sourceId===fact.sourceId&&value.episodeId===fact.episodeId);
      if(retained.length){
        const candidates=await adapter.preparePredicateTransitions(policy,projection.data,openingInput);
        for(const previous of retained){const marker=previous.predicateTransition!,matches=candidates.filter(candidate=>candidate.milestone.milestoneId===marker.milestoneId&&
          candidate.milestone.payloadHash===marker.milestoneHash&&candidate.predicateIndex===marker.predicateIndex&&candidate.runGeneration===marker.runGeneration),
          parents=part.inputs.filter(input=>input.fact.predicateIndex===marker.predicateIndex);
          if(matches.length!==1||parents.length!==1)throw unavailable();const mapped=mapPredicateTransition(policy.policyId,parents[0].fact,matches[0]);
          if(policyHash(mapped.fact)!==policyHash(previous))throw unavailable();
          retainedPredicates.push({input:{fact:mapped.fact,authorityRef:`native-predicate:${mapped.receiptHash}`,validUntil:part.validUntil},proof:mapped.proof,
            receiptHash:mapped.receiptHash,captureEventId:mapped.captureEventId,captureFrameHash:mapped.captureFrameHash,
            captureReceiptHash:mapped.captureReceiptHash,milestone:matches[0].milestone});
        }
      }
    }
    const inputs=parts.flatMap(part=>part.inputs).filter(input=>state.facts.some(fact=>fact.registryId===input.fact.registryId&&fact.sourceId===input.fact.sourceId&&
      fact.episodeId===input.fact.episodeId&&fact.predicateIndex===input.fact.predicateIndex));
    if(inputs.length!==nativeFacts.length||retainedPredicates.length!==predicateFacts.length||new Set(inputs.map(input=>input.fact.id)).size!==inputs.length||
      new Set(retainedPredicates.map(item=>item.input.fact.id)).size!==retainedPredicates.length)throw unavailable();
    const currentHeads=[...new Map(parts.flatMap(part=>part.currentHeads).map(head=>[policyHash(head),head])).values()];
    const value={policyHash:policyHash(policy),factSnapshotHash:policyHash(state.facts),inputs,
      coverage:new Map(parts.flatMap(part=>[...part.coverage.entries()]).filter(([id])=>inputs.some(input=>input.fact.id===id))),
      currentHeads,closedCuts:parts.flatMap(part=>part.closedCuts),validUntil:Math.min(...parts.map(part=>part.validUntil),...healthInputs.map(input=>input.validUntil),...visitInputs.map(input=>input.validUntil))};
    if(value.validUntil<=Date.now()||currentHeads.length+value.closedCuts.length<1||currentHeads.length+value.closedCuts.length>16)throw unavailable();
    const locationRow=policy.location.kind==='named_location'?await this.rows.findOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).readConcern('majority').lean().exec():null;
    // CLOSED evidence retains its actual owner proof; historical assignments are not current work authority.
    const works=await this.nativeWorks(parts.filter(part=>part.closedCuts.length===0).map(part=>part.checkpoint));
    this.issued.set(value,{...(resolution?{resolution:structuredClone(resolution)}:{}),fingerprint:nativePolicyEvidenceFingerprint(value),originalsHash:policyHash(originals),policy:structuredClone(policy),state:structuredClone(state),originals,works,
      checkpoints:parts.map(part=>structuredClone(part.checkpoint)),healthInputs,healthHash:policyHash(healthInputs),visitInputs,visitHash:policyHash(visitInputs),retainedPredicates,retainedPredicateHash:policyHash(retainedPredicates),active:false,...(locationRow?{locationHash:policyHash(locationRow.data)}:{})});return value;
  }
  /** Reconstruct only an already-owned Count milestone under the original SOURCE.
   * Returned objects are private capabilities; the future operation must still pin and fence them. */
  async preparePredicateCandidates(evidence:PreparedNativePolicyEvidenceSet,raw:unknown,dispositions?:Array<{predicateIndex:number;runGeneration:number;status:'proved'|'indeterminate'|'not_applicable';reason:string;evidenceHash:string}>):Promise<PredicateIssued[]>{
    const lease=this.issued.get(evidence),milestone=verifiedMilestone(raw),scope=countScope(milestone);
    if(!lease||lease.active||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||
      milestone.kind!=='evidence'||milestone.boundary!=='predicate_transition'||scope.tenantId!==lease.policy.tenantId)throw unavailable();
    const accepted=await this.store.transaction(scope.tenantId,scopeKey(scope),async tx=>{
      if(!tx.session?.inTransaction())throw unavailable();await touchActiveAlertsTenant(this.connection,tx.session,scope.tenantId);
      const input=await tx.get<IntakeRow>('milestone_input',milestone.milestoneId),child=await tx.get<{intakeHash:string;milestone:unknown;receiptId:string}>('policy_child',milestone.milestoneId),
        progress=await tx.get<{status:string;receiptId?:string}>('policy_dispatch',milestone.milestoneId);
      return !!input&&!!child&&progress?.status==='owned'&&progress.receiptId===child.receiptId&&
        input.hash===milestone.payloadHash&&child.intakeHash===milestone.payloadHash&&ownerHash(input.milestone)===ownerHash(milestone)&&ownerHash(child.milestone)===ownerHash(milestone);
    });
    if(!accepted)throw unavailable();
    const originals=lease.originals.filter(original=>{const opening=original.evidence.milestone;return opening.tenantId===scope.tenantId&&
      opening.registryId===scope.registryId&&opening.ruleId===scope.ruleId&&opening.episodeId===scope.episodeId&&opening.streamGeneration===scope.streamGeneration;});
    if(originals.length!==1)throw unavailable();const original=originals[0];
    const opening=await this.store.transaction(lease.policy.tenantId,lease.policy.policyId,async tx=>{
      if(!tx.session?.inTransaction())throw unavailable();await touchActiveAlertsTenant(this.connection,tx.session,lease.policy.tenantId);
      return this.checkOriginal(tx,original,lease.policy,lease.state);});
    const projection=await this.read('topology','measurement-config-projection.read',{tenantId:scope.tenantId,registryId:scope.registryId}) as {data?:unknown};
    const adapter=new NativePolicyEvidenceAdapter({readCheckpoint:value=>this.read('analytics',commands.checkpoint,value),readEvidencePage:value=>this.read('analytics',commands.evidence,value),
      readCountCut:value=>this.read('analytics',commands.count,value),readMilestones:value=>this.read('analytics',commands.milestones,value),readSources:value=>this.read('analytics',commands.sources,value),
      readCaptureClockReceipt:value=>this.read('analytics',CAPTURE_CLOCK_COMMANDS.read,value),resolveNamedLocation:({policy,checkpoint})=>this.namedLocation(policy,checkpoint)});
    const openingInput={milestone:original.evidence.milestone,payload:opening.opening,payloadHash:opening.hash,incidentId:opening.incidentId,severity:opening.severity,sourceRevision:opening.sourceRevision};
    const indexes=[...new Set(evidence.inputs.filter(input=>input.fact.registryId===scope.registryId&&input.fact.sourceId===scope.ruleId&&
      input.fact.episodeId===scope.episodeId&&input.fact.predicateIndex!==undefined).map(input=>input.fact.predicateIndex!))];
    if(!indexes.length)throw unavailable();
    const discovered=await adapter.discoverPredicateTransition(lease.policy,projection.data,openingInput,milestone.milestoneId,indexes);
    const candidates=discovered.candidates;if(dispositions)dispositions.push(...discovered.dispositions);
    const result:PredicateIssued[]=[];
    for(const candidate of candidates){if(candidate.milestone.payloadHash!==milestone.payloadHash)continue;
      const parents=evidence.inputs.filter(input=>input.fact.tenantId===scope.tenantId&&input.fact.registryId===scope.registryId&&input.fact.sourceId===scope.ruleId&&
        input.fact.episodeId===scope.episodeId&&input.fact.predicateIndex===candidate.predicateIndex);
      if(!parents.length)continue;if(parents.length!==1)throw unavailable();const mapped=mapPredicateTransition(lease.policy.policyId,parents[0].fact,candidate);
      const input:VerifiedInput={fact:mapped.fact,authorityRef:`native-predicate:${mapped.receiptHash}`,validUntil:evidence.validUntil};
      const issued={input,proof:mapped.proof,receiptHash:mapped.receiptHash,captureEventId:mapped.captureEventId,
        captureFrameHash:mapped.captureFrameHash,captureReceiptHash:mapped.captureReceiptHash,milestone};
      this.predicateIssues.set(issued,{evidence,fingerprint:policyHash(issued)});result.push(issued);
      const disposition=dispositions?.find(value=>value.predicateIndex===candidate.predicateIndex);if(disposition?.status==='proved')disposition.evidenceHash=mapped.receiptHash;
    }
    return result;
  }
  /** Retain the privately issued candidate and actual SOURCE binding; this is not evaluation. */
  async registerPredicateInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,issued:PredicateIssued){
    const token=this.predicateIssues.get(issued),lease=this.issued.get(evidence);
    if(!token||token.evidence!==evidence||token.fingerprint!==policyHash(issued)||!lease||lease.active||
      lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||!tx.session?.inTransaction())throw unavailable();
    await touchActiveAlertsTenant(this.connection,tx.session,lease.policy.tenantId);
    const state=await tx.get<CaseState>('case',lease.state.id),head=await tx.get<Head>('head','head'),
      policy=await tx.get('revision',String(lease.policy.revision));
    if(!state||policyHash(state)!==policyHash(lease.state)||!head?.enabled||head.revision<lease.policy.revision||
      lease.policy.revision<=policyWithdrawalCutoff(head)||policyHash(policy)!==evidence.policyHash)throw unavailable();
    const scope=countScope(issued.milestone);
    const owned=await this.store.inSession(scope.tenantId,scopeKey(scope),tx.session,async countTx=>{
      const input=await countTx.get<IntakeRow>('milestone_input',issued.milestone.milestoneId),
        child=await countTx.get<{intakeHash:string;milestone:unknown;receiptId:string}>('policy_child',issued.milestone.milestoneId),
        progress=await countTx.get<{status:string;receiptId?:string}>('policy_dispatch',issued.milestone.milestoneId);
      return !!input&&!!child&&progress?.status==='owned'&&progress.receiptId===child.receiptId&&input.hash===issued.milestone.payloadHash&&
        child.intakeHash===issued.milestone.payloadHash&&ownerHash(input.milestone)===ownerHash(issued.milestone)&&ownerHash(child.milestone)===ownerHash(issued.milestone);
    });if(!owned)throw unavailable();
    const originals=lease.originals.filter(original=>original.identity.registryId===scope.registryId&&original.evidence.milestone.ruleId===scope.ruleId&&
      original.evidence.milestone.episodeId===scope.episodeId&&original.evidence.milestone.streamGeneration===scope.streamGeneration);
    if(originals.length!==1)throw unavailable();const original=originals[0];await this.checkOriginal(tx,original,lease.policy,lease.state);
    const control={tenantId:scope.tenantId,policyId:sourceControlPolicyId(scope.tenantId)},completionRow=await this.rows.findOne({...control,kind:SOURCE_COMPLETION_KIND,key:original.identity.causalActionId}).session(tx.session).lean().exec(),
      snapshotRow=await this.rows.findOne({...control,kind:'i4.policy-candidates',key:original.identity.causalActionId}).session(tx.session).lean().exec();
    const completion=SourceProducerCompletionSchema.parse(completionRow?.data),snapshot=PolicyCandidateSnapshotSchema.parse(snapshotRow?.data),
      progress=await this.progress.resultInSession(tx,original.identity,snapshot),reference=completion.references.find(value=>value.kind==='source_actionable'&&value.registryId===scope.registryId);
    if(!reference||reference.kind!=='source_actionable'||!progress||completion.tenantId!==scope.tenantId||completion.causalActionId!==original.identity.causalActionId)throw unavailable();
    const source=await this.source.readCurrentInSession(tx.session,reference);if(!source||source.causalActionId!==original.identity.causalActionId)throw unavailable();
    const binding={sourceCausalActionId:original.identity.causalActionId,sourceReferenceId:reference.id,sourceReferenceHash:reference.hash,
      sourceCompletionHash:ruleEpisodeHash(completion),candidateSnapshotHash:policyHash(snapshot),progressHash:policyHash(progress),sourceEventId:source.eventId};
    const record={fact:issued.input.fact,proof:issued.proof,receiptHash:issued.receiptHash,reference,...binding,
      captureEventId:issued.captureEventId,captureFrameHash:issued.captureFrameHash,captureReceiptHash:issued.captureReceiptHash};
    const old=await tx.get('i3.predicate-transition-evidence',issued.input.fact.id);
    if(old&&policyHash(old)!==policyHash(record))throw unavailable();if(!old)await tx.append('i3.predicate-transition-evidence',issued.input.fact.id,record);
    return binding;
  }
  /** Retained point trust is re-established from the owned Count input and original SOURCE, not stored fact roots. */
  private async assertRetainedPredicate(tx:PolicyTransaction,lease:Lease,issued:PredicateIssued){
    if(!tx.session?.inTransaction()||lease.retainedPredicateHash!==policyHash(lease.retainedPredicates??[])||
      !lease.retainedPredicates?.includes(issued)||issued.input.validUntil<=Date.now())return false;
    const fact=issued.input.fact,record=await tx.get<Record<string,unknown>>('i3.predicate-transition-evidence',fact.id),
      reference=ActionableReferenceSchema.safeParse(record?.reference);
    if(!record||policyHash(record.fact)!==policyHash(fact)||policyHash(record.proof)!==policyHash(issued.proof)||record.receiptHash!==issued.receiptHash||
      record.captureEventId!==issued.captureEventId||record.captureFrameHash!==issued.captureFrameHash||record.captureReceiptHash!==issued.captureReceiptHash||
      !reference.success||reference.data.kind!=='source_actionable'||typeof record.sourceCausalActionId!=='string')return false;
    const originals=lease.originals.filter(original=>original.identity.causalActionId===record.sourceCausalActionId&&original.identity.registryId===fact.registryId&&
      original.evidence.milestone.ruleId===fact.sourceId&&original.evidence.milestone.episodeId===fact.episodeId);
    if(originals.length!==1)return false;const original=originals[0];await this.checkOriginal(tx,original,lease.policy,lease.state);
    const control={tenantId:fact.tenantId,policyId:sourceControlPolicyId(fact.tenantId)},completion=SourceProducerCompletionSchema.safeParse(
      (await this.rows.findOne({...control,kind:SOURCE_COMPLETION_KIND,key:original.identity.causalActionId}).session(tx.session).lean().exec())?.data),
      snapshot=PolicyCandidateSnapshotSchema.safeParse((await this.rows.findOne({...control,kind:'i4.policy-candidates',key:original.identity.causalActionId}).session(tx.session).lean().exec())?.data);
    if(!completion.success||!snapshot.success||ruleEpisodeHash(completion.data)!==record.sourceCompletionHash||policyHash(snapshot.data)!==record.candidateSnapshotHash||
      !completion.data.references.some(value=>policyHash(value)===policyHash(reference.data)))return false;
    const progress=await this.progress.resultInSession(tx,original.identity,snapshot.data),source=await this.source.readCurrentInSession(tx.session,reference.data);
    if(!progress||policyHash(progress)!==record.progressHash||!source||source.eventId!==record.sourceEventId||source.causalActionId!==original.identity.causalActionId)return false;
    const scope=countScope(issued.milestone);
    return this.store.inSession(scope.tenantId,scopeKey(scope),tx.session,async countTx=>{
      const input=await countTx.get<IntakeRow>('milestone_input',issued.milestone.milestoneId),child=await countTx.get<{intakeHash:string;milestone:unknown;receiptId:string}>('policy_child',issued.milestone.milestoneId),
        status=await countTx.get<{status:string;receiptId?:string}>('policy_dispatch',issued.milestone.milestoneId);
      return !!input&&!!child&&status?.status==='owned'&&status.receiptId===child.receiptId&&input.hash===issued.milestone.payloadHash&&
        child.intakeHash===issued.milestone.payloadHash&&ownerHash(input.milestone)===ownerHash(issued.milestone)&&ownerHash(child.milestone)===ownerHash(issued.milestone);
    });
  }
  predicateProofsFor(evidence:PreparedNativePolicyEvidenceSet,incoming?:PredicateIssued){
    const lease=this.issued.get(evidence);if(!lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||
      lease.retainedPredicateHash!==policyHash(lease.retainedPredicates??[])||evidence.validUntil<=Date.now())throw unavailable();
    if(incoming){const token=this.predicateIssues.get(incoming);if(!token||token.evidence!==evidence||token.fingerprint!==policyHash(incoming)||incoming.input.validUntil<=Date.now())throw unavailable();}
    const proofs=new Map<string,PredicateTransitionProof>();
    for(const point of [...(lease.retainedPredicates??[]),...(incoming?[incoming]:[])]){
      if(point.input.validUntil<=Date.now()||proofs.has(point.input.fact.id))throw unavailable();proofs.set(point.input.fact.id,structuredClone(point.proof));
    }return proofs;
  }
  predicateProofHashFor(evidence:PreparedNativePolicyEvidenceSet,incoming?:PredicateIssued){
    const proofs=this.predicateProofsFor(evidence,incoming);
    const entries=[...proofs].map(([factId,proof])=>[factId,proof.factHash,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
    return entries.length?policyHash(entries):undefined;
  }
  predicateAggregateFor(sets:PreparedNativePolicyEvidenceSet[]):PredicateAggregate{
    const proofs=new Map<string,PredicateTransitionProof>();for(const set of sets)for(const [id,proof] of this.predicateProofsFor(set)){
      if(proofs.has(id))throw unavailable();proofs.set(id,proof);
    }
    const entries=[...proofs].map(([id,proof])=>[id,proof.factHash,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
    const aggregate={proofs,...(entries.length?{hash:policyHash(entries)}:{})};this.predicateAggregates.set(aggregate,policyHash(entries));return aggregate;
  }
  private checkPredicateAggregate(evidence:PreparedNativePolicyEvidenceSet,aggregate:PredicateAggregate,expected:string|undefined){
    const entries=[...aggregate.proofs].map(([id,proof])=>[id,proof.factHash,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
    if(this.predicateAggregates.get(aggregate)!==policyHash(entries)||(entries.length?policyHash(entries):undefined)!==expected||aggregate.hash!==expected)return false;
    for(const [id,proof] of this.predicateProofsFor(evidence))if(policyHash(aggregate.proofs.get(id))!==policyHash(proof))return false;return true;
  }
  async predicateProofsInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,incoming?:PredicateIssued){
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||!tx.session?.inTransaction())throw unavailable();
    for(const point of lease.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,lease,point))throw unavailable();
    if(incoming&&(!lease.predicateOperation||lease.incomingPredicate!==incoming||!await this.assertPredicateInSession(tx.session,lease.predicateOperation,'guard')))throw unavailable();
    return this.predicateProofsFor(evidence,incoming);
  }
  predicateInputsFor(evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);if(!lease||lease.retainedPredicateHash!==policyHash(lease.retainedPredicates??[])||evidence.validUntil<=Date.now())throw unavailable();
    return structuredClone((lease.retainedPredicates??[]).map(point=>point.input));
  }
  /** Read-only replay of an already accepted point; it grants no dispatch or ongoing-state authority. */
  async verifyPredicateDuplicate(evidence:PreparedNativePolicyEvidenceSet,factId:string){
    const lease=this.issued.get(evidence);if(!lease||lease.active||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now())throw unavailable();
    const matches=(lease.retainedPredicates??[]).filter(point=>point.input.fact.id===factId);if(matches.length!==1)throw unavailable();const point=matches[0];
    return this.store.transaction(lease.policy.tenantId,lease.policy.policyId,async tx=>{
      if(!tx.session?.inTransaction())throw unavailable();await touchActiveAlertsTenant(this.connection,tx.session,lease.policy.tenantId);
      const head=await tx.get<Head>('head','head'),state=await tx.get<CaseState>('case',lease.state.id),policy=await tx.get('revision',String(lease.policy.revision)),
        receipt=await tx.get<{status:string;hash:string}>('i3.predicate-receipt',factId),saved=await tx.get('verified-fact',factId);
      if(!head?.enabled||head.revision<lease.policy.revision||lease.policy.revision<=policyWithdrawalCutoff(head)||policyHash(policy)!==evidence.policyHash||
        policyHash(state)!==policyHash(lease.state)||receipt?.status!=='accepted'||receipt.hash!==policyHash(point.input.fact)||
        policyHash(saved)!==policyHash(point.input.fact)||!await this.assertRetainedPredicate(tx,lease,point))throw unavailable();return true;
    });
  }
  healthInputsFor(evidence:PreparedNativePolicyEvidenceSet){const lease=this.issued.get(evidence);
    if(!lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||lease.healthHash!==policyHash(lease.healthInputs)||evidence.validUntil<=Date.now()||lease.healthInputs.some(input=>input.validUntil<=Date.now()))throw unavailable();
    return structuredClone(lease.healthInputs);
  }
  ledgerLineageProofsFor(evidence:PreparedNativePolicyEvidenceSet,incoming?:VerifiedInput){
    const lease=this.issued.get(evidence);if(!lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||lease.healthHash!==policyHash(lease.healthInputs)||evidence.validUntil<=Date.now()||lease.healthInputs.some(input=>input.validUntil<=Date.now())||incoming&&incoming.validUntil<=Date.now())throw unavailable();
    const inputs=[...lease.healthInputs,...(incoming?[incoming]:[])].filter(input=>input.fact.kind==='ledger_overdue'&&input.fact.status==='observed_occurrence');
    const result=new Map<string,LedgerEffectiveRootsProof>();for(const input of inputs){
      const proof=this.ledger?.lineageProof(input,evidence.inputs);if(!proof||result.has(input.fact.id))throw unavailable();result.set(input.fact.id,proof);
    }return result;
  }
  async effectiveLedgerRootsInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,incoming?:VerifiedInput){
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||!tx.session?.inTransaction())throw unavailable();
    const inputs=[...lease.healthInputs,...(incoming?[incoming]:[])].filter(input=>input.fact.kind==='ledger_overdue'&&input.fact.status==='observed_occurrence');
    for(const input of inputs)if(!this.ledger||!await this.ledger.assertCurrent(tx,input))throw unavailable();
    return this.ledgerLineageProofsFor(evidence,incoming);
  }
  async healthProofsFor(evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence),inputs=this.healthInputsFor(evidence);if(!lease)throw unavailable();
    const result=new Map<string,PolicyCoverageProof>();for(const input of inputs){if(input.fact.kind==='ledger_overdue'&&input.fact.status==='observed_occurrence')continue;const proof=await this.health?.coverage(lease.policy,input.fact);if(!proof)throw unavailable();result.set(input.fact.id,proof);}return result;
  }
  async prepareTimerAuxiliary(evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);if(!lease||lease.active||lease.operationHash)throw unavailable();
    const inputs=[...this.healthInputsFor(evidence),...this.visitInputsFor(evidence)],coverage=await this.healthProofsFor(evidence),lineage=this.ledgerLineageProofsFor(evidence);
    const inputHashes=inputs.map(input=>[input.fact.id,policyHash(input.fact)]).sort(([a],[b])=>a.localeCompare(b));
    const coverageHashes=[...coverage].map(([id,proof])=>[id,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
    const lineageHashes=[...lineage].map(([id,proof])=>[id,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
    const body={inputs:inputHashes,coverage:coverageHashes,lineage:lineageHashes};
    const proofHash=inputs.length?policyHash(body):undefined;
    lease.timerAuxiliary={proofHash,inputsHash:policyHash(inputHashes),coverageHash:policyHash(coverageHashes),lineageHash:policyHash(lineageHashes)};
    return {inputs,coverage,lineage,...(proofHash?{proofHash}:{})};
  }
  currentCheckpoint(evidence:PreparedNativePolicyEvidenceSet,request:{tenantId:string;registryId:string;ruleId:string;episodeId:string}){
    const lease=this.issued.get(evidence);if(!lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now())return null;
    const cut=lease.checkpoints.find(cut=>cut.tenantId===request.tenantId&&cut.registryId===request.registryId&&cut.ruleId===request.ruleId&&cut.episodeId===request.episodeId);
    return cut?structuredClone(cut):null;
  }
  /** Actual privately reconstructed contributors; callers cannot supply or extend this list. */
  originalsForCut(evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);
    if(!lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||lease.originalsHash!==policyHash(lease.originals)||evidence.validUntil<=Date.now())throw unavailable();
    return lease.originals.map(original=>({identity:structuredClone(original.identity),source:structuredClone(original.source),evidence:original.evidence}));
  }
  bindOperation(evidence:PreparedNativePolicyEvidenceSet,raw:Parameters<NativePolicyTimerEvidenceOwner['withEvidence']>[1]){
    const operation=RuleActionableTimerOperationV1Schema.parse(raw),lease=this.issued.get(evidence),hash=policyHash(operation);
    if(!lease||lease.active||lease.operationHash||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||
      operation.tenantId!==lease.policy.tenantId||operation.policyId!==lease.policy.policyId||operation.policyHash!==evidence.policyHash||
      operation.factSnapshotHash!==evidence.factSnapshotHash||operation.caseId!==lease.state.id||operation.caseVersion!==lease.state.version||
      operation.timerGeneration!==lease.state.timerGeneration||operation.dueAt!==lease.state.dueAt||
      ((lease.healthInputs.length>0||lease.visitInputs.length>0)&&!lease.timerAuxiliary)||operation.auxiliaryProofHash!==lease.timerAuxiliary?.proofHash||
      (('predicateProofHash' in operation?operation.predicateProofHash:undefined)!==this.predicateProofHashFor(evidence))||
      policyHash([...operation.heads].map(policyHash).sort())!==policyHash([...evidence.currentHeads].map(policyHash).sort())||
      policyHash((operation.immutableCuts??[]).map(policyHash).sort())!==policyHash(evidence.closedCuts.map(policyHash).sort()))throw unavailable();
    for(const [key,value] of this.enrollment)if(value.evidence.validUntil<=Date.now())this.enrollment.delete(key);
    const key=policyHash([operation.tenantId,operation.operationId]);if(this.enrollment.has(key)||this.enrollment.size>=1024)throw unavailable();
    lease.operationHash=hash;this.enrollment.set(key,{evidence,lease});
  }
  bindHealthOperation(evidence:PreparedNativePolicyEvidenceSet,raw:RuleActionableHealthOperationV1,input:VerifiedInput){
    const operation=RuleActionableHealthOperationV1Schema.parse(raw),lease=this.issued.get(evidence);
    if(!this.health||!lease||lease.active||lease.operationHash||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||input.validUntil<=Date.now()||
      operation.tenantId!==lease.policy.tenantId||operation.policyId!==lease.policy.policyId||operation.policyRevision!==lease.policy.revision||operation.policyHash!==evidence.policyHash||
      operation.caseId!==lease.state.id||operation.caseVersion!==lease.state.version||operation.factSnapshotHash!==policyHash(lease.state.facts)||
      operation.healthFactId!==input.fact.id||operation.healthFactHash!==policyHash(input.fact)||
      (('predicateProofHash' in operation?operation.predicateProofHash:undefined)!==this.predicateProofHashFor(evidence))||
      (()=>{const proofs=this.ledgerLineageProofsFor(evidence);return proofs.size?operation.auxiliaryLineageHash!==policyHash([...proofs.entries()].sort(([a],[b])=>a.localeCompare(b))):operation.auxiliaryLineageHash!==undefined;})()||
      policyHash([...operation.heads].map(policyHash).sort())!==policyHash([...evidence.currentHeads].map(policyHash).sort())||
      policyHash((operation.immutableCuts??[]).map(policyHash).sort())!==policyHash(evidence.closedCuts.map(policyHash).sort()))throw unavailable();
    for(const [key,value] of this.healthEnrollment)if(value.evidence.validUntil<=Date.now()||!value.lease.incomingHealth||value.lease.incomingHealth.validUntil<=Date.now())this.healthEnrollment.delete(key);
    const key=policyHash([operation.tenantId,operation.operationId]);if(this.healthEnrollment.has(key)||this.healthEnrollment.size>=1024)throw unavailable();
    lease.incomingHealth=input;lease.healthOperation=operation;lease.operationHash=policyHash(operation);this.healthEnrollment.set(key,{evidence,lease});
  }
  async assertHealthInSession(session:ClientSession,operation:RuleActionableHealthOperationV1,phase:'enroll'|'consume'){
    const item=this.healthEnrollment.get(policyHash([operation.tenantId,operation.operationId]));if(!item)return false;const {evidence,lease}=item;
    if(!this.health||!lease.incomingHealth||!session.inTransaction()||this.issued.get(evidence)!==lease||lease.operationHash!==policyHash(operation)||
      lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||lease.incomingHealth.validUntil<=Date.now()||
      (('predicateProofHash' in operation?operation.predicateProofHash:undefined)!==this.predicateProofHashFor(evidence)))return false;
    if(phase==='enroll'){if(lease.active||(lease.enrollmentSession&&lease.enrollmentSession!==session))return false;lease.enrollmentSession??=session;}
    else if(!lease.active||(lease.session&&lease.session!==session))return false;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const state=await tx.get<CaseState>('case',operation.caseId),policy=await tx.get('revision',String(operation.policyRevision));
      if(policyHash(state)!==policyHash(lease.state)||policyHash(policy)!==evidence.policyHash||!await this.health!.assertOperation(tx,operation,lease.incomingHealth!))return false;
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);
      for(const input of lease.healthInputs)if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of lease.visitInputs)if(!this.visit||!await this.visit.assertCurrent(tx,input))return false;
      for(const point of lease.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,lease,point))return false;return true;
    });
  }
  bindLedgerOperation(evidence:PreparedNativePolicyEvidenceSet,raw:RuleActionableLedgerOperationV1,input:VerifiedInput){
    const operation=RuleActionableLedgerOperationV1Schema.parse(raw),lease=this.issued.get(evidence);
    if(!this.ledger||!lease||lease.active||lease.operationHash||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||input.validUntil<=Date.now()||
      operation.tenantId!==lease.policy.tenantId||operation.policyId!==lease.policy.policyId||operation.policyRevision!==lease.policy.revision||operation.policyHash!==evidence.policyHash||
      operation.caseId!==lease.state.id||operation.caseVersion!==lease.state.version||operation.factSnapshotHash!==policyHash(lease.state.facts)||
      operation.ledgerFactId!==input.fact.id||operation.ledgerFactHash!==policyHash(input.fact)||
      (('predicateProofHash' in operation?operation.predicateProofHash:undefined)!==this.predicateProofHashFor(evidence))||
      (()=>{const proofs=this.ledgerLineageProofsFor(evidence,input),proof=proofs.get(input.fact.id);return !proof||operation.nativeCurrentParentFactId!==proof.currentParentId||operation.nativeCurrentParentFactHash!==proof.currentParentHash||operation.lineageProofHash!==policyHash([...proofs.entries()].sort(([a],[b])=>a.localeCompare(b)));})()||
      policyHash([...operation.heads].map(policyHash).sort())!==policyHash([...evidence.currentHeads].map(policyHash).sort())||
      policyHash((operation.immutableCuts??[]).map(policyHash).sort())!==policyHash(evidence.closedCuts.map(policyHash).sort()))throw unavailable();
    for(const [key,value] of this.ledgerEnrollment)if(value.evidence.validUntil<=Date.now()||!value.lease.incomingLedger||value.lease.incomingLedger.validUntil<=Date.now())this.ledgerEnrollment.delete(key);
    const key=policyHash([operation.tenantId,operation.operationId]);if(this.ledgerEnrollment.has(key)||this.ledgerEnrollment.size>=1024)throw unavailable();
    lease.incomingLedger=input;lease.ledgerOperation=operation;lease.operationHash=policyHash(operation);this.ledgerEnrollment.set(key,{evidence,lease});
  }
  async assertLedgerInSession(session:ClientSession,operation:RuleActionableLedgerOperationV1,phase:'enroll'|'consume'){
    const item=this.ledgerEnrollment.get(policyHash([operation.tenantId,operation.operationId]));if(!item)return false;const {evidence,lease}=item;
    if(!this.ledger||!lease.incomingLedger||!session.inTransaction()||this.issued.get(evidence)!==lease||lease.operationHash!==policyHash(operation)||
      lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||lease.incomingLedger.validUntil<=Date.now()||
      (('predicateProofHash' in operation?operation.predicateProofHash:undefined)!==this.predicateProofHashFor(evidence)))return false;
    if(phase==='enroll'){if(lease.active||(lease.enrollmentSession&&lease.enrollmentSession!==session))return false;lease.enrollmentSession??=session;}
    else if(!lease.active||(lease.session&&lease.session!==session))return false;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const state=await tx.get<CaseState>('case',operation.caseId),policy=await tx.get('revision',String(operation.policyRevision));
      if(policyHash(state)!==policyHash(lease.state)||policyHash(policy)!==evidence.policyHash||!await this.ledger!.assertOperation(tx,operation,lease.incomingLedger!))return false;
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);
      for(const input of lease.healthInputs)if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of lease.visitInputs)if(!this.visit||!await this.visit.assertCurrent(tx,input))return false;
      for(const point of lease.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,lease,point))return false;return true;
    });
  }
  bindVisitOperation(evidence:PreparedNativePolicyEvidenceSet,raw:RuleActionableVisitOperationV1,input:VerifiedInput){
    const operation=RuleActionableVisitOperationV1Schema.parse(raw),lease=this.issued.get(evidence);
    if(!this.visit||!lease||lease.active||lease.operationHash||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||input.validUntil<=Date.now()||
      operation.tenantId!==lease.policy.tenantId||operation.policyId!==lease.policy.policyId||operation.policyRevision!==lease.policy.revision||operation.policyHash!==evidence.policyHash||
      operation.caseId!==lease.state.id||operation.caseVersion!==lease.state.version||operation.factSnapshotHash!==policyHash(lease.state.facts)||
      operation.visitFactId!==input.fact.id||operation.visitFactHash!==policyHash(input.fact)||operation.predicateProofHash!==this.predicateProofHashFor(evidence)||
      policyHash(operation.heads.map(policyHash).sort())!==policyHash(evidence.currentHeads.map(policyHash).sort())||
      policyHash((operation.immutableCuts??[]).map(policyHash).sort())!==policyHash(evidence.closedCuts.map(policyHash).sort()))throw unavailable();
    for(const [key,item] of this.visitEnrollment)if(item.evidence.validUntil<=Date.now()||!item.lease.incomingVisit||item.lease.incomingVisit.validUntil<=Date.now())this.visitEnrollment.delete(key);
    const key=policyHash([operation.tenantId,operation.operationId]);if(this.visitEnrollment.has(key)||this.visitEnrollment.size>=1024)throw unavailable();
    lease.incomingVisit=input;lease.visitOperation=operation;lease.operationHash=policyHash(operation);this.visitEnrollment.set(key,{evidence,lease});
  }
  async assertVisitInSession(session:ClientSession,operation:RuleActionableVisitOperationV1,phase:'enroll'|'consume'){
    const item=this.visitEnrollment.get(policyHash([operation.tenantId,operation.operationId]));if(!item)return false;const {evidence,lease}=item;
    if(!this.visit||!lease.incomingVisit||!session.inTransaction()||this.issued.get(evidence)!==lease||lease.operationHash!==policyHash(operation)||
      lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||lease.incomingVisit.validUntil<=Date.now()||operation.predicateProofHash!==this.predicateProofHashFor(evidence))return false;
    if(phase==='enroll'){if(lease.active||(lease.enrollmentSession&&lease.enrollmentSession!==session))return false;lease.enrollmentSession??=session;}
    else if(!lease.active||(lease.session&&lease.session!==session))return false;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const state=await tx.get<CaseState>('case',operation.caseId),policy=await tx.get('revision',String(operation.policyRevision));
      if(policyHash(state)!==policyHash(lease.state)||policyHash(policy)!==evidence.policyHash||!await this.visit!.assertOperation(tx,operation,lease.incomingVisit!))return false;
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);
      for(const input of lease.healthInputs)if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of lease.visitInputs)if(!await this.visit!.assertCurrent(tx,input))return false;
      for(const point of lease.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,lease,point))return false;return true;
    });
  }
  bindPredicateOperation(evidence:PreparedNativePolicyEvidenceSet,raw:RuleActionablePredicateTransitionOperationV1,issued:PredicateIssued){
    const operation=RuleActionablePredicateTransitionOperationV1Schema.parse(raw),lease=this.issued.get(evidence),token=this.predicateIssues.get(issued),fact=issued.input.fact;
    if(!lease||lease.active||lease.operationHash||!token||token.evidence!==evidence||token.fingerprint!==policyHash(issued)||
      lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||issued.input.validUntil<=Date.now()||
      operation.tenantId!==lease.policy.tenantId||operation.policyId!==lease.policy.policyId||operation.policyRevision!==lease.policy.revision||
      operation.policyHash!==evidence.policyHash||operation.caseId!==lease.state.id||operation.caseVersion!==lease.state.version||operation.factSnapshotHash!==policyHash(lease.state.facts)||
      operation.pointFactId!==fact.id||operation.pointFactHash!==policyHash(fact)||operation.transitionReceiptHash!==issued.receiptHash||
      operation.milestoneId!==issued.milestone.milestoneId||operation.milestoneHash!==issued.milestone.payloadHash||operation.checkpointId!==issued.milestone.checkpoint.checkpointId||
      operation.checkpointHash!==issued.milestone.checkpoint.payloadHash||operation.registryId!==fact.registryId||operation.ruleId!==fact.sourceId||operation.episodeId!==fact.episodeId||
      operation.predicateIndex!==fact.predicateIndex||operation.runGeneration!==fact.predicateTransition?.runGeneration||operation.captureEventId!==issued.captureEventId||
      operation.captureFrameHash!==issued.captureFrameHash||operation.captureReceiptHash!==issued.captureReceiptHash||
      (!('predicateProofHash' in operation)||operation.predicateProofHash!==this.predicateProofHashFor(evidence,issued))||
      policyHash(operation.heads.map(policyHash).sort())!==policyHash(evidence.currentHeads.map(policyHash).sort())||
      policyHash((operation.immutableCuts??[]).map(policyHash).sort())!==policyHash(evidence.closedCuts.map(policyHash).sort()))throw unavailable();
    for(const [key,item] of this.predicateEnrollment)if(item.evidence.validUntil<=Date.now())this.predicateEnrollment.delete(key);
    const key=policyHash([operation.tenantId,operation.operationId]);if(this.predicateEnrollment.has(key)||this.predicateEnrollment.size>=1024)throw unavailable();
    lease.incomingPredicate=issued;lease.predicateOperation=operation;lease.operationHash=policyHash(operation);this.predicateEnrollment.set(key,{evidence,lease,issued});
  }
  async assertPredicateInSession(session:ClientSession,operation:RuleActionablePredicateTransitionOperationV1,phase:'enroll'|'consume'|'guard'){
    const item=this.predicateEnrollment.get(policyHash([operation.tenantId,operation.operationId]));if(!item)return false;
    const {evidence,lease,issued}=item,token=this.predicateIssues.get(issued);
    if(!token||token.evidence!==evidence||token.fingerprint!==policyHash(issued)||!session.inTransaction()||this.issued.get(evidence)!==lease||
      lease.operationHash!==policyHash(operation)||lease.incomingPredicate!==issued||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||
      evidence.validUntil<=Date.now()||issued.input.validUntil<=Date.now())return false;
    if(phase==='enroll'){if(lease.active||(lease.enrollmentSession&&lease.enrollmentSession!==session))return false;lease.enrollmentSession??=session;}
    else if(!lease.active||(lease.session&&lease.session!==session))return false;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const state=await tx.get<CaseState>('case',operation.caseId),policy=await tx.get('revision',String(operation.policyRevision)),
        record=await tx.get<Record<string,unknown>>('i3.predicate-transition-evidence',operation.pointFactId);
      const receipt=phase==='guard'?await tx.get<{status:string;hash:string}>('i3.predicate-receipt',operation.pointFactId):null;
      const stateGuard=predicateGuardState(state,lease,operation,receipt);
      if(!(phase==='guard'?(stateGuard.original||stateGuard.advanced):policyHash(state)===policyHash(lease.state))||policyHash(policy)!==evidence.policyHash||!record||
        policyHash(record.fact)!==policyHash(issued.input.fact)||policyHash(record.proof)!==policyHash(issued.proof)||record.receiptHash!==issued.receiptHash)return false;
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);
      for(const input of lease.healthInputs)if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of lease.visitInputs)if(!this.visit||!await this.visit.assertCurrent(tx,input))return false;
      const originals=lease.originals.filter(original=>original.identity.causalActionId===operation.sourceCausalActionId&&
        original.identity.registryId===operation.registryId&&original.evidence.milestone.ruleId===operation.ruleId&&original.evidence.milestone.episodeId===operation.episodeId);
      if(originals.length!==1)return false;const original=originals[0],control={tenantId:operation.tenantId,policyId:sourceControlPolicyId(operation.tenantId)};
      const completion=SourceProducerCompletionSchema.safeParse((await this.rows.findOne({...control,kind:SOURCE_COMPLETION_KIND,key:operation.sourceCausalActionId}).session(session).lean().exec())?.data),
        snapshot=PolicyCandidateSnapshotSchema.safeParse((await this.rows.findOne({...control,kind:'i4.policy-candidates',key:operation.sourceCausalActionId}).session(session).lean().exec())?.data);
      if(!completion.success||!snapshot.success||ruleEpisodeHash(completion.data)!==operation.sourceCompletionHash||policyHash(snapshot.data)!==operation.candidateSnapshotHash)return false;
      const progress=await this.progress.resultInSession(tx,original.identity,snapshot.data),reference=completion.data.references.find(value=>value.kind==='source_actionable'&&value.registryId===operation.registryId);
      if(!progress||policyHash(progress)!==operation.progressHash||!reference||reference.kind!=='source_actionable'||reference.id!==operation.sourceReferenceId||reference.hash!==operation.sourceReferenceHash)return false;
      const source=await this.source.readCurrentInSession(session,reference);if(!source||source.eventId!==operation.sourceEventId||source.causalActionId!==operation.sourceCausalActionId)return false;
      const scope=countScope(issued.milestone);return this.store.inSession(scope.tenantId,scopeKey(scope),session,async countTx=>{
        const input=await countTx.get<IntakeRow>('milestone_input',issued.milestone.milestoneId),child=await countTx.get<{intakeHash:string;milestone:unknown;receiptId:string}>('policy_child',issued.milestone.milestoneId),
          status=await countTx.get<{status:string;receiptId?:string}>('policy_dispatch',issued.milestone.milestoneId);
        return !!input&&!!child&&status?.status==='owned'&&status.receiptId===child.receiptId&&input.hash===issued.milestone.payloadHash&&
          child.intakeHash===issued.milestone.payloadHash&&ownerHash(input.milestone)===ownerHash(issued.milestone)&&ownerHash(child.milestone)===ownerHash(issued.milestone);
      });
    });
  }
  async assertInSession(session:ClientSession,operation:Parameters<NativePolicyTimerEvidenceOwner['withEvidence']>[1],phase:'enroll'|'consume'){
    const item=this.enrollment.get(policyHash([operation.tenantId,operation.operationId]));if(!item)return false;const {evidence,lease}=item;
    if(!session.inTransaction()||this.issued.get(evidence)!==lease||lease.operationHash!==policyHash(operation)||
      lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||
      (('predicateProofHash' in operation?operation.predicateProofHash:undefined)!==this.predicateProofHashFor(evidence)))return false;
    if(phase==='enroll'){if(lease.active||(lease.enrollmentSession&&lease.enrollmentSession!==session))return false;lease.enrollmentSession??=session;}
    else if(!lease.active||(lease.session&&lease.session!==session))return false;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const state=await tx.get<CaseState>('case',operation.caseId),policy=await tx.get('revision',String(operation.policyRevision));
      if(policyHash(state)!==policyHash(lease.state)||policyHash(policy)!==evidence.policyHash)return false;
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);
      if(lease.healthHash!==policyHash(lease.healthInputs)||operation.auxiliaryProofHash!==lease.timerAuxiliary?.proofHash||(lease.healthInputs.length>0||lease.visitInputs.length>0)&&!lease.timerAuxiliary)return false;
      if(lease.timerAuxiliary){
        const currentInputs=[...lease.healthInputs,...lease.visitInputs].map(input=>[input.fact.id,policyHash(input.fact)]).sort(([a],[b])=>a.localeCompare(b));
        const currentCoverage=[...await this.healthProofsFor(evidence)].map(([id,proof])=>[id,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
        const currentLineage=[...this.ledgerLineageProofsFor(evidence)].map(([id,proof])=>[id,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
        if(lease.timerAuxiliary.inputsHash!==policyHash(currentInputs)||lease.timerAuxiliary.coverageHash!==policyHash(currentCoverage)||lease.timerAuxiliary.lineageHash!==policyHash(currentLineage))return false;
      }
      for(const input of lease.healthInputs)if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of lease.visitInputs)if(!this.visit||!await this.visit.assertCurrent(tx,input))return false;
      for(const point of lease.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,lease,point))return false;return true;
    });
  }
  async withEvidence<T>(evidence:PreparedNativePolicyEvidenceSet,raw:Parameters<NativePolicyTimerEvidenceOwner['withEvidence']>[1],work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const lease=this.issued.get(evidence),operation=RuleActionableTimerOperationV1Schema.parse(raw);
    if(!lease||lease.operationHash!==policyHash(operation)||
      operation.policyHash!==evidence.policyHash||operation.factSnapshotHash!==evidence.factSnapshotHash||operation.caseId!==lease.state.id||
      operation.caseVersion!==lease.state.version||policyHash([...operation.heads].sort((a,b)=>policyHash(a).localeCompare(policyHash(b))))!==
      policyHash([...evidence.currentHeads].sort((a,b)=>policyHash(a).localeCompare(policyHash(b))))||
      policyHash((operation.immutableCuts??[]).map(policyHash).sort())!==policyHash(evidence.closedCuts.map(policyHash).sort()))throw unavailable();
    return this.withOperation(evidence,operation,work);
  }
  /** A suppression is tied to the original SOURCE and the exact withdrawn policy head. */
  async assertPredicateSuppressionInSession(session:ClientSession,evidence:PreparedNativePolicyEvidenceSet,headHash:string){
    const lease=this.issued.get(evidence);if(!session.inTransaction()||!lease||lease.active||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now())return false;
    return this.store.inSession(lease.policy.tenantId,lease.policy.policyId,session,async tx=>{
      const head=await tx.get<Head>('head','head'),policy=await tx.get('revision',String(lease.policy.revision)),state=await tx.get<CaseState>('case',lease.state.id);
      if(!head||policyHash(head)!==headHash||lease.policy.revision>policyWithdrawalCutoff(head)||policyHash(policy)!==evidence.policyHash||policyHash(state)!==policyHash(lease.state))return false;
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);return true;
    });
  }
  /** Local fence for a private historical discovery before its owned Count cursor advances. */
  async assertPredicateDiscoveryInSession(session:ClientSession,evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);
    if(!session.inTransaction()||!lease||lease.active||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now())return false;
    return this.store.inSession(lease.policy.tenantId,lease.policy.policyId,session,async tx=>{
      const head=await tx.get<Head>('head','head'),policy=await tx.get('revision',String(lease.policy.revision));
      const state=await tx.get<CaseState>('case',lease.state.id);
      if(!head?.enabled||head.revision<lease.policy.revision||lease.policy.revision<=policyWithdrawalCutoff(head)||
        policyHash(policy)!==evidence.policyHash||policyHash(state)!==policyHash(lease.state))return false;
      if(lease.policy.location.kind==='named_location'){
        const location=await tx.get('i3.location-membership',String(lease.policy.revision));if(!lease.locationHash||policyHash(location)!==lease.locationHash)return false;
      }
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);
      for(const input of lease.healthInputs)if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of lease.visitInputs)if(!this.visit||!await this.visit.assertCurrent(tx,input))return false;
      for(const point of lease.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,lease,point))return false;
      return true;
    });
  }
  async withOperation<T>(evidence:PreparedNativePolicyEvidenceSet,raw:RuleActionableOwnedOperationV1,work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>,aggregate?:PredicateAggregate):Promise<T>{
    const lease=this.issued.get(evidence),operation=RuleActionableOwnedOperationV1Schema.parse(raw);
    if(!lease||lease.active||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||
      (aggregate?(!('purpose' in operation)||operation.purpose!=='configured_cut'||!this.checkPredicateAggregate(evidence,aggregate,'predicateProofHash' in operation?operation.predicateProofHash:undefined)):
        (('predicateProofHash' in operation?operation.predicateProofHash:undefined)!==this.predicateProofHashFor(evidence,lease.incomingPredicate)))||
      operation.tenantId!==lease.policy.tenantId||
      ('purpose' in operation&&operation.purpose==='health_source_evaluation'&&(!lease.incomingHealth||lease.operationHash!==policyHash(operation)))||
      ('purpose' in operation&&operation.purpose==='ledger_source_evaluation'&&(!lease.incomingLedger||lease.operationHash!==policyHash(operation)))||
      ('purpose' in operation&&operation.purpose==='predicate_transition_evaluation'&&(!lease.incomingPredicate||lease.operationHash!==policyHash(operation)))||
      evidence.currentHeads.some(head=>!operation.heads.some(actual=>policyHash(actual)===policyHash(head)))||
      evidence.closedCuts.some(cut=>!('immutableCuts' in operation?operation.immutableCuts??[]:[]).some(actual=>policyHash(actual)===policyHash(cut))))throw unavailable();
    lease.active=true;
    const nest=async(index:number,checks:Array<(session:ClientSession)=>Promise<boolean>>):Promise<T>=>index===lease.originals.length+lease.works.length?work(async session=>{
      if(!session.inTransaction()||(lease.session&&lease.session!==session)||!lease.active||this.issued.get(evidence)!==lease||
        lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now())throw unavailable();lease.session??=session;
      for(const check of checks)if(!await check(session))return false;
      return this.store.inSession(operation.tenantId,lease.policy.policyId,session,async tx=>{
        const head=await tx.get<any>('head','head'),policy=await tx.get('revision',String(lease.policy.revision));
        if(!head?.enabled||lease.policy.revision<=policyWithdrawalCutoff(head)||policyHash(policy)!==evidence.policyHash)return false;
        if(lease.resolution&&!await resolutionCurrentInSession(tx,lease.resolution,this.connection))return false;
        if(lease.policy.location.kind==='named_location'){
          const location=await tx.get('i3.location-membership',String(lease.policy.revision));if(!lease.locationHash||policyHash(location)!==lease.locationHash)return false;
        }
        for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);
        if(lease.healthHash!==policyHash(lease.healthInputs)||lease.visitHash!==policyHash(lease.visitInputs)||lease.retainedPredicateHash!==policyHash(lease.retainedPredicates??[]))return false;
        for(const input of lease.healthInputs)if(!await this.assertAuxiliary(tx,input))return false;
      for(const input of lease.visitInputs)if(!this.visit||!await this.visit.assertCurrent(tx,input))return false;
        for(const point of lease.retainedPredicates??[])if(!await this.assertRetainedPredicate(tx,lease,point))return false;
        if('purpose' in operation&&operation.purpose==='health_source_evaluation'&&(!this.health||!lease.incomingHealth||!await this.health.assertOperation(tx,operation,lease.incomingHealth)))return false;
        if('purpose' in operation&&operation.purpose==='ledger_source_evaluation'&&(!this.ledger||!lease.incomingLedger||!await this.ledger.assertOperation(tx,operation,lease.incomingLedger)))return false;
        if('purpose' in operation&&operation.purpose==='predicate_transition_evaluation'&&!await this.assertPredicateInSession(session,operation,'guard'))return false;
        if('purpose' in operation&&operation.purpose==='visit_source_evaluation'&&(!this.visit||!lease.incomingVisit||!await this.visit.assertOperation(tx,operation,lease.incomingVisit)))return false;return true;
      });
    }):index<lease.originals.length?this.prepared.withNativeEvidence(lease.originals[index].evidence,operation,check=>nest(index+1,[...checks,check])):
      this.work.withPreparedWork(lease.works[index-lease.originals.length],operation,check=>nest(index+1,[...checks,check]));
    try{return await nest(0,[]);}finally{lease.active=false;this.issued.delete(evidence);
      if('purpose' in operation&&operation.purpose==='policy_timer')this.enrollment.delete(policyHash([operation.tenantId,operation.operationId]));
      if('purpose' in operation&&operation.purpose==='health_source_evaluation')this.healthEnrollment.delete(policyHash([operation.tenantId,operation.operationId]));
      if('purpose' in operation&&operation.purpose==='ledger_source_evaluation')this.ledgerEnrollment.delete(policyHash([operation.tenantId,operation.operationId]));
      if('purpose' in operation&&operation.purpose==='predicate_transition_evaluation')this.predicateEnrollment.delete(policyHash([operation.tenantId,operation.operationId]));
      if('purpose' in operation&&operation.purpose==='visit_source_evaluation')this.visitEnrollment.delete(policyHash([operation.tenantId,operation.operationId]));}
  }
  async runInSession<T>(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,work:(wrapped:PolicyTransaction)=>Promise<T>):Promise<T>{
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence))throw unavailable();
    let output:T;
    const nest=async(index:number,wrapped:PolicyTransaction):Promise<void>=>{
      if(index===lease.originals.length){output=await work(wrapped);return;}
      const original=lease.originals[index],row=await this.rows.findOne({tenantId:lease.policy.tenantId,policyId:sourceControlPolicyId(lease.policy.tenantId),kind:'i4.policy-candidates',key:original.identity.causalActionId}).session(tx.session!).lean().exec();
      const authorize=lease.predicateOperation&&lease.incomingPredicate?async({tx:pending,identity,beforeCase,afterCase}:{tx:PolicyTransaction;identity:PolicyProgressIdentity;beforeCase:CaseState;afterCase:CaseState})=>{
        const operation=lease.predicateOperation,issued=lease.incomingPredicate;if(!operation||!issued||!pending.session?.inTransaction()||pending.session!==lease.session||
          !lease.active||this.issued.get(evidence)!==lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||issued.input.validUntil<=Date.now()||
          lease.operationHash!==policyHash(operation)||!lease.originals.some(item=>policyHash(item.identity)===policyHash(identity))||
          identity.tenantId!==operation.tenantId||identity.policyId!==operation.policyId||beforeCase.id!==operation.caseId||beforeCase.version!==operation.caseVersion||
          policyHash(beforeCase)!==policyHash(lease.state))return false;
        const enrolled=this.predicateEnrollment.get(policyHash([operation.tenantId,operation.operationId])),token=this.predicateIssues.get(issued);
        if(!enrolled||enrolled.evidence!==evidence||enrolled.lease!==lease||enrolled.issued!==issued||!token||token.evidence!==evidence||token.fingerprint!==policyHash(issued))return false;
        const receipt=await pending.get<{status:string;hash:string}>('i3.predicate-receipt',operation.pointFactId),guard=predicateGuardState(afterCase,lease,operation,receipt);
        return afterCase.version===beforeCase.version?!!lease.predicateRefreshedHash&&policyHash(afterCase)===lease.predicateRefreshedHash:
          afterCase.version===beforeCase.version+1&&guard.advanced;
      }:undefined;
      const authorizeHealth=lease.healthOperation&&lease.incomingHealth?async({tx:pending,identity,beforeCase,afterCase}:{tx:PolicyTransaction;identity:PolicyProgressIdentity;beforeCase:CaseState;afterCase:CaseState})=>{
        const operation=lease.healthOperation,input=lease.incomingHealth,health=this.health;
        if(!operation||!input||!health||!pending.session?.inTransaction()||pending.session!==lease.session||!lease.active||this.issued.get(evidence)!==lease||
          lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||input.validUntil<=Date.now()||lease.operationHash!==policyHash(operation)||
          !lease.originals.some(item=>policyHash(item.identity)===policyHash(identity))||identity.tenantId!==operation.tenantId||identity.policyId!==operation.policyId||
          beforeCase.id!==operation.caseId||beforeCase.version!==operation.caseVersion||policyHash(beforeCase)!==policyHash(lease.state)||
          operation.healthFactId!==input.fact.id||operation.healthFactHash!==policyHash(input.fact))return false;
        const enrolled=this.healthEnrollment.get(policyHash([operation.tenantId,operation.operationId]));
        if(!enrolled||enrolled.evidence!==evidence||enrolled.lease!==lease||!await health.assertOperation(pending,operation,input))return false;
        if(afterCase.version===beforeCase.version)return !!lease.healthRefreshedHash&&policyHash(afterCase)===lease.healthRefreshedHash;
        return afterCase.version===beforeCase.version+1&&afterCase.id===beforeCase.id&&afterCase.tenantId===beforeCase.tenantId&&
          afterCase.policyId===beforeCase.policyId&&afterCase.revision===beforeCase.revision&&
          afterCase.facts.filter(fact=>fact.id===operation.healthFactId&&policyHash(fact)===operation.healthFactHash).length===1;
      }:undefined;
      const authorizeVisit=lease.visitOperation&&lease.incomingVisit?async({tx:pending,identity,beforeCase,afterCase}:{tx:PolicyTransaction;identity:PolicyProgressIdentity;beforeCase:CaseState;afterCase:CaseState})=>{
        const operation=lease.visitOperation,input=lease.incomingVisit,visit=this.visit;
        if(!operation||!input||!visit||!pending.session?.inTransaction()||pending.session!==lease.session||!lease.active||this.issued.get(evidence)!==lease||
          lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||input.validUntil<=Date.now()||lease.operationHash!==policyHash(operation)||
          !lease.originals.some(item=>policyHash(item.identity)===policyHash(identity))||identity.tenantId!==operation.tenantId||identity.policyId!==operation.policyId||
          beforeCase.id!==operation.caseId||beforeCase.version!==operation.caseVersion||policyHash(beforeCase)!==policyHash(lease.state)||
          operation.visitFactId!==input.fact.id||operation.visitFactHash!==policyHash(input.fact))return false;
        const enrolled=this.visitEnrollment.get(policyHash([operation.tenantId,operation.operationId]));
        if(!enrolled||enrolled.evidence!==evidence||enrolled.lease!==lease||!await visit.assertOperation(pending,operation,input))return false;
        if(afterCase.version===beforeCase.version)return !!lease.visitRefreshedHash&&policyHash(afterCase)===lease.visitRefreshedHash;
        return afterCase.version===beforeCase.version+1&&afterCase.id===beforeCase.id&&afterCase.tenantId===beforeCase.tenantId&&
          afterCase.policyId===beforeCase.policyId&&afterCase.revision===beforeCase.revision&&
          afterCase.facts.filter(fact=>fact.id===operation.visitFactId&&policyHash(fact)===operation.visitFactHash).length===1;
      }:undefined;
      const authorizeLedger=lease.ledgerOperation&&lease.incomingLedger?async({tx:pending,identity,beforeCase,afterCase}:{tx:PolicyTransaction;identity:PolicyProgressIdentity;beforeCase:CaseState;afterCase:CaseState})=>{
        const operation=lease.ledgerOperation,input=lease.incomingLedger,ledger=this.ledger;
        if(!operation||!input||!ledger||!pending.session?.inTransaction()||pending.session!==lease.session||!lease.active||this.issued.get(evidence)!==lease||
          lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||input.validUntil<=Date.now()||lease.operationHash!==policyHash(operation)||
          !lease.originals.some(item=>policyHash(item.identity)===policyHash(identity))||identity.tenantId!==operation.tenantId||identity.policyId!==operation.policyId||
          beforeCase.id!==operation.caseId||beforeCase.version!==operation.caseVersion||policyHash(beforeCase)!==policyHash(lease.state)||
          operation.ledgerFactId!==input.fact.id||operation.ledgerFactHash!==policyHash(input.fact))return false;
        const enrolled=this.ledgerEnrollment.get(policyHash([operation.tenantId,operation.operationId]));
        if(!enrolled||enrolled.evidence!==evidence||enrolled.lease!==lease||!await ledger.assertOperation(pending,operation,input))return false;
        if(afterCase.version===beforeCase.version)return !!lease.ledgerRefreshedHash&&policyHash(afterCase)===lease.ledgerRefreshedHash;
        return afterCase.version===beforeCase.version+1&&afterCase.id===beforeCase.id&&afterCase.tenantId===beforeCase.tenantId&&
          afterCase.policyId===beforeCase.policyId&&afterCase.revision===beforeCase.revision&&
          afterCase.facts.filter(fact=>fact.id===operation.ledgerFactId&&policyHash(fact)===operation.ledgerFactHash).length===1;
      }:undefined;
      await this.progress.continueTimer(wrapped,original.identity,PolicyCandidateSnapshotSchema.parse(row?.data),inner=>nest(index+1,inner),authorize??authorizeHealth??authorizeVisit??authorizeLedger);
    };await nest(0,tx);return output!;
  }
  async refreshForHealthInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||!lease.incomingHealth||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence))throw unavailable();
    const state=await tx.get<CaseState>('case',lease.state.id);if(policyHash(state)!==policyHash(lease.state)||!state)throw unavailable();
    const refreshed=structuredClone(state);
    refreshed.facts=state.facts.map(previous=>{
      if(previous.kind==='external_alert'&&previous.status==='observed_interval'||previous.kind==='ledger_overdue'&&previous.status==='observed_occurrence'||
          previous.kind==='rule'&&previous.status==='observed_occurrence'&&!!previous.predicateTransition||previous.kind==='external_alert'&&previous.status==='observed_occurrence'&&!!previous.historicalVisitOccurrence)return structuredClone(previous);
      const matches=evidence.inputs.filter(input=>factKey(input.fact)===factKey(previous));if(matches.length!==1)throw unavailable();
      const next=matches[0].fact,prior=previous.checkpoint,cut=next.checkpoint;
      if(policyFactLineage(previous)!==policyFactLineage(next)||!prior||!cut||cut.streamGeneration!==prior.streamGeneration||cut.decisionThrough<prior.decisionThrough||
        next.occurredAt<previous.occurredAt||cut.decisionThrough===prior.decisionThrough&&policyHash(next)!==policyHash(previous)||previous.status==='closed'&&policyHash(next)!==policyHash(previous))throw unavailable();
      return structuredClone(next);
    });
    for(const input of evidence.inputs)await tx.append('verified-fact',input.fact.id,input.fact);
    lease.healthRefreshedHash=policyHash(refreshed);
    if(lease.healthRefreshedHash!==policyHash(state))await tx.put('case',state.id,refreshed);
  }
  async refreshForPredicateInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||!lease.incomingPredicate||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence))throw unavailable();
    const state=await tx.get<CaseState>('case',lease.state.id);if(policyHash(state)!==policyHash(lease.state)||!state)throw unavailable();
    const refreshed=structuredClone(state);
    refreshed.facts=state.facts.map(previous=>{
      if(previous.kind==='external_alert'&&previous.status==='observed_interval'||previous.kind==='ledger_overdue'&&previous.status==='observed_occurrence'||
          previous.kind==='rule'&&previous.status==='observed_occurrence'&&!!previous.predicateTransition||previous.kind==='external_alert'&&previous.status==='observed_occurrence'&&!!previous.historicalVisitOccurrence)return structuredClone(previous);
      const matches=evidence.inputs.filter(input=>factKey(input.fact)===factKey(previous));if(matches.length!==1)throw unavailable();
      const next=matches[0].fact,prior=previous.checkpoint,cut=next.checkpoint;
      if(policyFactLineage(previous)!==policyFactLineage(next)||!prior||!cut||cut.streamGeneration!==prior.streamGeneration||cut.decisionThrough<prior.decisionThrough||
        next.occurredAt<previous.occurredAt||cut.decisionThrough===prior.decisionThrough&&policyHash(next)!==policyHash(previous)||previous.status==='closed'&&policyHash(next)!==policyHash(previous))throw unavailable();
      return structuredClone(next);
    });
    for(const input of evidence.inputs)await tx.append('verified-fact',input.fact.id,input.fact);
    lease.predicateRefreshedHash=policyHash(refreshed);
    if(lease.predicateRefreshedHash!==policyHash(state))await tx.put('case',state.id,refreshed);
  }
  async refreshForLedgerInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||!lease.incomingLedger||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence))throw unavailable();
    const state=await tx.get<CaseState>('case',lease.state.id);if(policyHash(state)!==policyHash(lease.state)||!state)throw unavailable();
    const refreshed=structuredClone(state);
    refreshed.facts=state.facts.map(previous=>{
      if(previous.kind==='external_alert'&&previous.status==='observed_interval'||previous.kind==='ledger_overdue'&&previous.status==='observed_occurrence'||
          previous.kind==='rule'&&previous.status==='observed_occurrence'&&!!previous.predicateTransition||previous.kind==='external_alert'&&previous.status==='observed_occurrence'&&!!previous.historicalVisitOccurrence)return structuredClone(previous);
      const matches=evidence.inputs.filter(input=>factKey(input.fact)===factKey(previous));if(matches.length!==1)throw unavailable();
      const next=matches[0].fact,prior=previous.checkpoint,cut=next.checkpoint;
      if(policyFactLineage(previous)!==policyFactLineage(next)||!prior||!cut||cut.streamGeneration!==prior.streamGeneration||cut.decisionThrough<prior.decisionThrough||
        next.occurredAt<previous.occurredAt||cut.decisionThrough===prior.decisionThrough&&policyHash(next)!==policyHash(previous)||previous.status==='closed'&&policyHash(next)!==policyHash(previous))throw unavailable();
      return structuredClone(next);
    });
    for(const input of evidence.inputs)await tx.append('verified-fact',input.fact.id,input.fact);
    lease.ledgerRefreshedHash=policyHash(refreshed);
    if(lease.ledgerRefreshedHash!==policyHash(state))await tx.put('case',state.id,refreshed);
  }
  async refreshForVisitInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet){
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||!lease.incomingVisit||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence))throw unavailable();
    const state=await tx.get<CaseState>('case',lease.state.id);if(policyHash(state)!==policyHash(lease.state)||!state)throw unavailable();
    const refreshed=structuredClone(state);
    refreshed.facts=state.facts.map(previous=>{
      if(previous.kind==='external_alert'&&previous.status==='observed_interval'||previous.kind==='ledger_overdue'&&previous.status==='observed_occurrence'||
          previous.kind==='rule'&&previous.status==='observed_occurrence'&&!!previous.predicateTransition||previous.kind==='external_alert'&&previous.status==='observed_occurrence'&&!!previous.historicalVisitOccurrence)return structuredClone(previous);
      const matches=evidence.inputs.filter(input=>factKey(input.fact)===factKey(previous));if(matches.length!==1)throw unavailable();
      const next=matches[0].fact,prior=previous.checkpoint,cut=next.checkpoint;
      if(policyFactLineage(previous)!==policyFactLineage(next)||!prior||!cut||cut.streamGeneration!==prior.streamGeneration||cut.decisionThrough<prior.decisionThrough||
        next.occurredAt<previous.occurredAt||cut.decisionThrough===prior.decisionThrough&&policyHash(next)!==policyHash(previous)||previous.status==='closed'&&policyHash(next)!==policyHash(previous))throw unavailable();
      return structuredClone(next);
    });
    for(const input of evidence.inputs)await tx.append('verified-fact',input.fact.id,input.fact);
    lease.visitRefreshedHash=policyHash(refreshed);
    if(lease.visitRefreshedHash!==policyHash(state))await tx.put('case',state.id,refreshed);
  }
  async withImmutableTimer<T>({policy,state,evidence,attemptGeneration}:{policy:ResponsePolicyV1;state:CaseState;evidence:PreparedNativePolicyEvidenceSet;attemptGeneration:number},
    work:(tx:PolicyTransaction,operation:NativeImmutableTimerOperation,check:()=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const lease=this.issued.get(evidence);if(!lease||lease.active||!evidence.closedCuts.length||policyHash(policy)!==evidence.policyHash||
      policyHash(state)!==policyHash(lease.state)||!Number.isSafeInteger(state.dueAt))throw unavailable();
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId:policy.tenantId,
      operationId:`policy-timer:${policyHash([policy.tenantId,policy.policyId,state.id,state.version,state.timerGeneration,attemptGeneration])}`,
      inputHash:'0'.repeat(64),policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),caseId:state.id,caseVersion:state.version,
      timerGeneration:state.timerGeneration,dueAt:state.dueAt!,attemptGeneration,factSnapshotHash:policyHash(state.facts),...(lease.timerAuxiliary?.proofHash?{auxiliaryProofHash:lease.timerAuxiliary.proofHash}:{}),
      ...(this.predicateProofHashFor(evidence)?{predicateProofHash:this.predicateProofHashFor(evidence)}:{}),heads:evidence.currentHeads,immutableCuts:evidence.closedCuts};
    const parsed=RuleActionableTimerOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
    if(!parsed.immutableCuts)throw unavailable();const operation:NativeImmutableTimerOperation={...parsed,immutableCuts:parsed.immutableCuts};
    this.bindOperation(evidence,operation);const enrolled=await this.operations.enrollTimer(operation);
    if(enrolled!=='open'){if(enrolled==='aborted'){await this.operations.release(operation);await this.operations.advanceTimerSlot(operation);}throw unavailable();}
    const session=await this.connection.startSession();let committed=false,result:T|undefined;
    try{
      const pin=await this.operations.acquire(operation);
      const complete=await this.withEvidence(evidence,operation,check=>session.withTransaction(async()=>{
        await this.operations.consumeTimerInSession(session,operation,pin,async tx=>{if(!await check(session))throw unavailable();
          result=await work(tx,operation,()=>check(session));if(!await check(session))throw unavailable();});
        return {active:session.inTransaction()};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000}));
      if(!complete?.active)throw unavailable();committed=true;return result as T;
    }finally{await session.endSession();if(!committed)try{await this.operations.abort(operation);}catch{/* Authentic terminal wins a lost reply. */}
      try{await this.operations.release(operation);if(!committed)await this.operations.advanceTimerSlot(operation);}catch{/* Exact durable recovery obligation remains. */}}
  }
  async captureInSession(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,fact:ActionableFact){
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||
      fact.tenantId!==lease.policy.tenantId||fact.policyId!==lease.policy.policyId||fact.caseId!==lease.state.id)throw unavailable();
    fact=ActionableFactSchema.parse(fact);
    if(fact.policyRevision!==lease.policy.revision||!tx.session?.inTransaction()||!fact.factIds.length||new Set(fact.factIds).size!==fact.factIds.length||
      new Set(fact.registryIds).size!==fact.registryIds.length||new Set(fact.incidentIds).size!==fact.incidentIds.length)throw unavailable();
    const originals=this.originalsForCut(evidence),selected:PolicyFact[]=[],contributors=new Map<string,Original>();
    for(const id of fact.factIds){
      const saved=PolicyFactSchema.parse(await tx.get('verified-fact',id));
      if(saved.kind==='external_alert'&&saved.status==='observed_interval'||saved.kind==='ledger_overdue'&&saved.status==='observed_occurrence'){
        const matching=[...lease.healthInputs,...(lease.incomingHealth?[lease.incomingHealth]:[]),...(lease.incomingLedger?[lease.incomingLedger]:[])].filter(input=>input.fact.id===id&&policyHash(input.fact)===policyHash(saved));
        if(matching.length!==1||!await this.assertAuxiliary(tx,matching[0]))throw unavailable();
        if(saved.kind==='ledger_overdue'){
          const parents=evidence.inputs.filter(input=>input.fact.kind==='rule'&&input.fact.registryId===saved.registryId&&input.fact.incidentId===saved.incidentId&&input.fact.openingSourceId===saved.openingSourceId&&input.fact.sourceRevision===saved.sourceRevision&&input.fact.originalSeverity===saved.originalSeverity&&policyHash(input.fact)===this.ledgerLineageProofsFor(evidence,lease.incomingLedger).get(saved.id)?.currentParentHash);
          if(parents.length!==1)throw unavailable();const parent=parents[0].fact;
          const linked=originals.filter(original=>original.identity.tenantId===fact.tenantId&&original.identity.policyId===fact.policyId&&original.identity.registryId===parent.registryId&&original.evidence.milestone.ruleId===parent.sourceId&&original.evidence.milestone.episodeId===parent.episodeId&&original.evidence.receipt.frameEventId===parent.openingSourceId);
          if(linked.length!==1||!await this.prepared.sourceOpeningInSession(tx,linked[0].evidence,linked[0].source))throw unavailable();contributors.set(policyHash(linked[0].identity),linked[0]);
        }
        selected.push(saved);continue;
      }
      if(saved.kind==='external_alert'&&saved.status==='observed_occurrence'&&saved.historicalVisitOccurrence){
        const matching=[...lease.visitInputs,...(lease.incomingVisit?[lease.incomingVisit]:[])].filter(input=>input.fact.id===id&&policyHash(input.fact)===policyHash(saved));
        if(matching.length!==1||!this.visit||!await this.visit.assertCurrent(tx,matching[0]))throw unavailable();
        // Visit has its own authenticated SOURCE; it cannot supply a native primary.
        selected.push(saved);continue;
      }
      if(saved.kind==='rule'&&saved.status==='observed_occurrence'&&saved.predicateTransition){
        const points=[...(lease.retainedPredicates??[]),...(lease.incomingPredicate?[lease.incomingPredicate]:[])].filter(point=>
          point.input.fact.id===id&&policyHash(point.input.fact)===policyHash(saved));
        if(points.length!==1)throw unavailable();const point=points[0];
        if(lease.incomingPredicate===point){if(!lease.predicateOperation||!await this.assertPredicateInSession(tx.session,lease.predicateOperation,'guard'))throw unavailable();}
        else if(!await this.assertRetainedPredicate(tx,lease,point))throw unavailable();
        const linked=originals.filter(original=>original.identity.tenantId===fact.tenantId&&original.identity.policyId===fact.policyId&&
          original.identity.registryId===saved.registryId&&original.evidence.milestone.ruleId===saved.sourceId&&original.evidence.milestone.episodeId===saved.episodeId&&
          original.evidence.receipt.frameEventId===saved.openingSourceId);
        if(linked.length!==1||!await this.prepared.sourceOpeningInSession(tx,linked[0].evidence,linked[0].source))throw unavailable();
        contributors.set(policyHash(linked[0].identity),linked[0]);selected.push(saved);continue;
      }
      const inputs=evidence.inputs.filter(input=>input.fact.id===id&&policyHash(input.fact)===policyHash(saved));
      if(inputs.length!==1)throw unavailable();const input=inputs[0];
      const matches=originals.filter(original=>original.identity.tenantId===fact.tenantId&&original.identity.policyId===fact.policyId&&
        original.identity.registryId===input.fact.registryId&&original.evidence.milestone.ruleId===input.fact.sourceId&&
        original.evidence.milestone.episodeId===input.fact.episodeId&&original.evidence.milestone.checkpoint.ruleRevisionId===input.fact.ruleRevisionId&&
        original.evidence.receipt.frameEventId===input.fact.openingSourceId);
      if(matches.length!==1)throw unavailable();const original=matches[0];
      const opening=await this.prepared.sourceOpeningInSession(tx,original.evidence,original.source);
      if(!opening||opening.incidentId!==input.fact.incidentId||String(opening.sourceRevision)!==input.fact.sourceRevision||opening.severity!==input.fact.originalSeverity)throw unavailable();
      contributors.set(policyHash(original.identity),original);selected.push(input.fact);
    }
    const set=(values:string[])=>policyHash([...new Set(values)].sort());
    if(set(fact.registryIds)!==set(selected.map(value=>value.registryId))||set(fact.incidentIds)!==set(selected.map(value=>value.incidentId)))throw unavailable();
    const capture=new PolicyActionableCapture(this.connection,this.source);
    if(fact.kind==='reminder')return capture.captureReminder(tx,fact);
    const primary=[...contributors.values()].sort((a,b)=>policyHash(a.identity).localeCompare(policyHash(b.identity)))[0];
    if(!primary)throw unavailable();return capture.captureTransition(tx,primary.identity,fact);
  }
  onModuleDestroy(){this.analytics?.close();this.topology?.close();}
}
