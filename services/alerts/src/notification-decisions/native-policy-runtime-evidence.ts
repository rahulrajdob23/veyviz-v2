import {readFileSync} from 'node:fs';
import type {ClientProxy} from '@nestjs/microservices';
import type {ClientSession,Connection,Model} from 'mongoose';
import {firstValueFrom,timeout} from 'rxjs';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {CAPTURE_CLOCK_COMMANDS} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import {PolicyLocationV1Schema,PolicyLocationMembershipResultV1Schema,POLICY_LOCATION_COMMANDS,policyLocationFactLocation} from '@veyviz/contracts/dist/policy-location-v1';
import {RuleActionableTimerOperationV1Schema,RuleActionableOwnedOperationV1Schema,ruleActionableOperationHash,type RuleActionableOwnedOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {RULE_IMMUTABLE_OCCURRENCE_READ} from '@veyviz/contracts/dist/measurement-rule-immutable-cut-v1';
import type {RuleCheckpointV1} from '@veyviz/contracts/dist/rule-milestone-v1';
import {MeasurementPlanWorkInstallV2Schema} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {RESPONSE_POLICY_MODEL,MongoResponsePolicyStore,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type ActionableFact,type CaseState,type PolicyTransaction,type ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {NativePolicyEvidenceAdapter,type PreparedNativePolicyEvidenceSet,type NativePolicyTimerEvidenceOwner,type NativeImmutableTimerOperation} from './native-policy-evidence';
import {ConfiguredPolicyProgress,PolicyProgressIdentitySchema,type PolicyProgressIdentity} from './configured-policy-progress';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {PolicyActionableCapture} from './policy-actionable-capture';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import type {PreparedPolicyMilestone} from './prepared-policy-milestone';
import {AlertsWorkCurrentProjection,workHeadKey} from './alerts-work-current-projection';
import {policyCatalogFenceScope} from '../response-policy/response-policy.store';
import type {PreparedPolicyOperation} from './prepared-policy-operation';

const unavailable=()=>new Error('native_policy_runtime_evidence_unavailable');
type OriginalEvidence=Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>;
type Source={policyId:string;key:string;causalActionId:string};
type Original={identity:PolicyProgressIdentity;source:Source;evidence:OriginalEvidence};
type WorkProof=Awaited<ReturnType<AlertsWorkCurrentProjection['prepare']>>;
const commands={checkpoint:'analytics.rule-readback.checkpoint.v1',evidence:'analytics.rule-readback.evidence.v1',
  sources:'analytics.rule-readback.sources.v1',count:'analytics.rule-readback.count-cut.v1',milestones:'analytics.rule-readback.milestones.v1'} as const;
/** Include Map entries explicitly. Object hashing alone silently omits coverage. */
export const nativePolicyEvidenceFingerprint=(e:PreparedNativePolicyEvidenceSet)=>policyHash({...e,
  coverage:[...e.coverage.entries()].sort(([a],[b])=>a.localeCompare(b))});
type Lease={fingerprint:string;policy:ResponsePolicyV1;state:CaseState;originals:Original[];works:WorkProof[];checkpoints:RuleCheckpointV1[];active:boolean;session?:ClientSession;
  operationHash?:string;enrollmentSession?:ClientSession;locationHash?:string};

/** Real owner composition: RPCs finish before Mongo; local SOURCE/work/policy fences repeat on every retry. */
export class NativePolicyRuntimeEvidence implements NativePolicyTimerEvidenceOwner{
  private analytics?:ClientProxy;private topology?:ClientProxy;private readonly rows:Model<ResponsePolicyRecord>;
  private readonly store:MongoResponsePolicyStore;private readonly progress:ConfiguredPolicyProgress;
  private readonly issued=new WeakMap<object,Lease>();
  private readonly openings=new WeakMap<object,{hash:string;policy:ResponsePolicyV1;locationHash:string;works:WorkProof[];active:boolean;session?:ClientSession}>();
  private readonly enrollment=new Map<string,{evidence:PreparedNativePolicyEvidenceSet;lease:Lease}>();
  constructor(private readonly connection:Connection,private readonly prepared:PreparedPolicyMilestone,
    private readonly source:MongoNotificationSourceOwner,private readonly work:AlertsWorkCurrentProjection,private readonly operations:PreparedPolicyOperation){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.store=new MongoResponsePolicyStore(connection);this.progress=new ConfiguredPolicyProgress(connection);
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
  private async namedLocation(expected:ResponsePolicyV1,checkpoint:RuleCheckpointV1){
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
    const works=await this.nativeWorks([prepared.checkpoint]);
    this.openings.set(inputs,{hash:policyHash(inputs),policy:structuredClone(policy),locationHash:row?policyHash(row.data):'',works,active:false});return inputs;
  }
  async withOpeningInputs<T>(inputs:NonNullable<Awaited<ReturnType<NativePolicyRuntimeEvidence['openingInputs']>>>,work:(check:(tx:PolicyTransaction,policy:ResponsePolicyV1)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const lease=this.openings.get(inputs);if(!lease||lease.active||lease.hash!==policyHash(inputs))throw unavailable();lease.active=true;
    const invoke=(checks:Array<(session:ClientSession)=>Promise<boolean>>)=>work(async(tx,policy)=>{
      if(!lease.active||this.openings.get(inputs)!==lease||lease.hash!==policyHash(inputs)||policyHash(policy)!==policyHash(lease.policy)||
        !tx.session?.inTransaction()||(lease.session&&lease.session!==tx.session)||inputs.some(input=>input.validUntil<=Date.now()))return false;
      lease.session??=tx.session;
      for(const check of checks)if(!await check(tx.session))return false;
      if(policy.location.kind==='named_location'){
        const row=await this.rows.findOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).session(tx.session).lean().exec();
        if(policyHash(row?.data)!==lease.locationHash)return false;
      }return true;
    });
    const nest=(index:number,checks:Array<(session:ClientSession)=>Promise<boolean>>):Promise<T>=>index===lease.works.length?invoke(checks):
      this.work.withPreparedWork(lease.works[index],{purpose:'native_policy_opening',policyHash:policyHash(lease.policy),inputsHash:lease.hash},check=>nest(index+1,[...checks,check]));
    try{return await nest(0,[]);}finally{lease.active=false;this.openings.delete(inputs);}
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
    await this.store.transaction(policy.tenantId,policy.policyId,tx=>this.checkOriginal(tx,original,policy,state));return original;
  }
  private async checkOriginal(tx:PolicyTransaction,original:Original,policy:ResponsePolicyV1,state:CaseState){
    const {identity,evidence,source}=original;
    if(!tx.session?.inTransaction())throw unavailable();
    const originalRow=await this.rows.findOne({tenantId:policy.tenantId,policyId:sourceControlPolicyId(policy.tenantId),kind:'i4.policy-candidates',key:identity.causalActionId}).session(tx.session).lean().exec();
    const snapshot=PolicyCandidateSnapshotSchema.parse(originalRow?.data),result=await this.progress.resultInSession(tx,identity,snapshot);
    if(!result||result.caseId!==state.id||result.policyRevision!==policy.revision||result.disposition!=='evaluated')throw unavailable();
    const opening=await this.prepared.sourceOpeningInSession(tx,evidence,source);
    if(!opening)throw unavailable();return opening;
  }
  async prepare({policy,state,now}:{policy:ResponsePolicyV1;state:CaseState;now:number}):Promise<PreparedNativePolicyEvidenceSet>{
    policy=ResponsePolicyV1Schema.parse(policy);
    if(state.tenantId!==policy.tenantId||state.policyId!==policy.policyId||state.revision!==policy.revision||state.status!=='active'||
      !state.facts.length||state.facts.length>policy.maxSources||!Number.isSafeInteger(now))throw unavailable();
    const originals:Original[]=[],parts:Awaited<ReturnType<NativePolicyEvidenceAdapter['prepare']>>[]=[];
    const occurrences=[...new Map(state.facts.map(fact=>[policyHash([fact.registryId,fact.sourceId,fact.episodeId,fact.openingSourceId]),fact])).values()];
    for(const fact of occurrences){
      if(fact.kind!=='rule'||fact.tenantId!==policy.tenantId)throw unavailable();
      const original=await this.original(policy,state,fact);originals.push(original);
      const opening=await this.store.transaction(policy.tenantId,policy.policyId,tx=>this.checkOriginal(tx,original,policy,state));
      const projection=await this.read('topology','measurement-config-projection.read',{tenantId:policy.tenantId,registryId:fact.registryId}) as {data?:unknown};
      const adapter=new NativePolicyEvidenceAdapter({
        readCheckpoint:scope=>this.read('analytics',commands.checkpoint,scope),readEvidencePage:scope=>this.read('analytics',commands.evidence,scope),
        readCountCut:scope=>this.read('analytics',commands.count,scope),readMilestones:scope=>this.read('analytics',commands.milestones,scope),
        readSources:scope=>this.read('analytics',commands.sources,scope),readCaptureClockReceipt:scope=>this.read('analytics',CAPTURE_CLOCK_COMMANDS.read,scope),
        readImmutableOccurrence:scope=>this.read('analytics',RULE_IMMUTABLE_OCCURRENCE_READ,scope),
        resolveNamedLocation:async({policy:expected,checkpoint})=>this.namedLocation(expected,checkpoint),
      });
      parts.push(await adapter.prepare(policy,projection.data,{milestone:original.evidence.milestone,payload:opening.opening,payloadHash:opening.hash,
        incidentId:opening.incidentId,severity:opening.severity,sourceRevision:opening.sourceRevision}));
    }
    const inputs=parts.flatMap(part=>part.inputs).filter(input=>state.facts.some(fact=>fact.registryId===input.fact.registryId&&fact.sourceId===input.fact.sourceId&&
      fact.episodeId===input.fact.episodeId&&fact.predicateIndex===input.fact.predicateIndex));
    if(inputs.length!==state.facts.length||new Set(inputs.map(input=>input.fact.id)).size!==inputs.length)throw unavailable();
    const currentHeads=[...new Map(parts.flatMap(part=>part.currentHeads).map(head=>[policyHash(head),head])).values()];
    const value={policyHash:policyHash(policy),factSnapshotHash:policyHash(state.facts),inputs,
      coverage:new Map(parts.flatMap(part=>[...part.coverage.entries()]).filter(([id])=>inputs.some(input=>input.fact.id===id))),
      currentHeads,closedCuts:parts.flatMap(part=>part.closedCuts),validUntil:Math.min(...parts.map(part=>part.validUntil))};
    if(value.validUntil<=Date.now()||currentHeads.length+value.closedCuts.length<1||currentHeads.length+value.closedCuts.length>16)throw unavailable();
    const locationRow=policy.location.kind==='named_location'?await this.rows.findOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'i3.location-membership',key:String(policy.revision)}).readConcern('majority').lean().exec():null;
    // CLOSED evidence retains its actual owner proof; historical assignments are not current work authority.
    const works=await this.nativeWorks(parts.filter(part=>part.closedCuts.length===0).map(part=>part.checkpoint));
    this.issued.set(value,{fingerprint:nativePolicyEvidenceFingerprint(value),policy:structuredClone(policy),state:structuredClone(state),originals,works,
      checkpoints:parts.map(part=>structuredClone(part.checkpoint)),active:false,...(locationRow?{locationHash:policyHash(locationRow.data)}:{})});return value;
  }
  currentCheckpoint(evidence:PreparedNativePolicyEvidenceSet,request:{tenantId:string;registryId:string;ruleId:string;episodeId:string}){
    const lease=this.issued.get(evidence);if(!lease||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now())return null;
    const cut=lease.checkpoints.find(cut=>cut.tenantId===request.tenantId&&cut.registryId===request.registryId&&cut.ruleId===request.ruleId&&cut.episodeId===request.episodeId);
    return cut?structuredClone(cut):null;
  }
  bindOperation(evidence:PreparedNativePolicyEvidenceSet,raw:Parameters<NativePolicyTimerEvidenceOwner['withEvidence']>[1]){
    const operation=RuleActionableTimerOperationV1Schema.parse(raw),lease=this.issued.get(evidence),hash=policyHash(operation);
    if(!lease||lease.active||lease.operationHash||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||
      operation.tenantId!==lease.policy.tenantId||operation.policyId!==lease.policy.policyId||operation.policyHash!==evidence.policyHash||
      operation.factSnapshotHash!==evidence.factSnapshotHash||operation.caseId!==lease.state.id||operation.caseVersion!==lease.state.version||
      operation.timerGeneration!==lease.state.timerGeneration||operation.dueAt!==lease.state.dueAt||
      policyHash([...operation.heads].map(policyHash).sort())!==policyHash([...evidence.currentHeads].map(policyHash).sort())||
      policyHash((operation.immutableCuts??[]).map(policyHash).sort())!==policyHash(evidence.closedCuts.map(policyHash).sort()))throw unavailable();
    for(const [key,value] of this.enrollment)if(value.evidence.validUntil<=Date.now())this.enrollment.delete(key);
    const key=policyHash([operation.tenantId,operation.operationId]);if(this.enrollment.has(key)||this.enrollment.size>=1024)throw unavailable();
    lease.operationHash=hash;this.enrollment.set(key,{evidence,lease});
  }
  async assertInSession(session:ClientSession,operation:Parameters<NativePolicyTimerEvidenceOwner['withEvidence']>[1],phase:'enroll'|'consume'){
    const item=this.enrollment.get(policyHash([operation.tenantId,operation.operationId]));if(!item)return false;const {evidence,lease}=item;
    if(!session.inTransaction()||this.issued.get(evidence)!==lease||lease.operationHash!==policyHash(operation)||
      lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now())return false;
    if(phase==='enroll'){if(lease.active||(lease.enrollmentSession&&lease.enrollmentSession!==session))return false;lease.enrollmentSession??=session;}
    else if(!lease.active||(lease.session&&lease.session!==session))return false;
    return this.store.inSession(operation.tenantId,operation.policyId,session,async tx=>{
      const state=await tx.get<CaseState>('case',operation.caseId),policy=await tx.get('revision',String(operation.policyRevision));
      if(policyHash(state)!==policyHash(lease.state)||policyHash(policy)!==evidence.policyHash)return false;
      for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);return true;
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
  async withOperation<T>(evidence:PreparedNativePolicyEvidenceSet,raw:RuleActionableOwnedOperationV1,work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const lease=this.issued.get(evidence),operation=RuleActionableOwnedOperationV1Schema.parse(raw);
    if(!lease||lease.active||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence)||evidence.validUntil<=Date.now()||
      operation.tenantId!==lease.policy.tenantId||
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
        if(lease.policy.location.kind==='named_location'){
          const location=await tx.get('i3.location-membership',String(lease.policy.revision));if(!lease.locationHash||policyHash(location)!==lease.locationHash)return false;
        }
        for(const original of lease.originals)await this.checkOriginal(tx,original,lease.policy,lease.state);return true;
      });
    }):index<lease.originals.length?this.prepared.withNativeEvidence(lease.originals[index].evidence,operation,check=>nest(index+1,[...checks,check])):
      this.work.withPreparedWork(lease.works[index-lease.originals.length],operation,check=>nest(index+1,[...checks,check]));
    try{return await nest(0,[]);}finally{lease.active=false;this.issued.delete(evidence);
      if('purpose' in operation&&operation.purpose==='policy_timer')this.enrollment.delete(policyHash([operation.tenantId,operation.operationId]));}
  }
  async runInSession<T>(tx:PolicyTransaction,evidence:PreparedNativePolicyEvidenceSet,work:(wrapped:PolicyTransaction)=>Promise<T>):Promise<T>{
    const lease=this.issued.get(evidence);if(!lease?.active||lease.session!==tx.session||lease.fingerprint!==nativePolicyEvidenceFingerprint(evidence))throw unavailable();
    let output:T;
    const nest=async(index:number,wrapped:PolicyTransaction):Promise<void>=>{
      if(index===lease.originals.length){output=await work(wrapped);return;}
      const original=lease.originals[index],row=await this.rows.findOne({tenantId:lease.policy.tenantId,policyId:sourceControlPolicyId(lease.policy.tenantId),kind:'i4.policy-candidates',key:original.identity.causalActionId}).session(tx.session!).lean().exec();
      await this.progress.continueTimer(wrapped,original.identity,PolicyCandidateSnapshotSchema.parse(row?.data),inner=>nest(index+1,inner));
    };await nest(0,tx);return output!;
  }
  async withImmutableTimer<T>({policy,state,evidence,attemptGeneration}:{policy:ResponsePolicyV1;state:CaseState;evidence:PreparedNativePolicyEvidenceSet;attemptGeneration:number},
    work:(tx:PolicyTransaction,operation:NativeImmutableTimerOperation,check:()=>Promise<boolean>)=>Promise<T>):Promise<T>{
    const lease=this.issued.get(evidence);if(!lease||lease.active||!evidence.closedCuts.length||policyHash(policy)!==evidence.policyHash||
      policyHash(state)!==policyHash(lease.state)||!Number.isSafeInteger(state.dueAt))throw unavailable();
    const body={version:1 as const,purpose:'policy_timer' as const,tenantId:policy.tenantId,
      operationId:`policy-timer:${policyHash([policy.tenantId,policy.policyId,state.id,state.version,state.timerGeneration,attemptGeneration])}`,
      inputHash:'0'.repeat(64),policyId:policy.policyId,policyRevision:policy.revision,policyHash:policyHash(policy),caseId:state.id,caseVersion:state.version,
      timerGeneration:state.timerGeneration,dueAt:state.dueAt!,attemptGeneration,factSnapshotHash:policyHash(state.facts),heads:evidence.currentHeads,immutableCuts:evidence.closedCuts};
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
    const capture=new PolicyActionableCapture(this.connection,this.source);
    if(fact.kind==='reminder')return capture.captureReminder(tx,fact);
    const originals=lease.originals.filter(original=>fact.registryIds.includes(original.identity.registryId));
    if(originals.length!==1)throw unavailable();
    if(!await this.prepared.sourceOpeningInSession(tx,originals[0].evidence,originals[0].source))throw unavailable();
    return capture.captureTransition(tx,originals[0].identity,fact);
  }
  onModuleDestroy(){this.analytics?.close();this.topology?.close();}
}
