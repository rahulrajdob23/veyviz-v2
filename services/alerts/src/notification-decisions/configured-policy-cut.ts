import {resolutionCurrentInSession} from './policy-resolution-capture';
import {ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection,Model} from 'mongoose';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {RuleActionableCutOperationV1Schema,ruleActionableOperationHash,type RuleActionableCutOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import {PolicyFactSchema,policyHash,type PolicyAuthority,type PolicyStore,type PolicyTransaction,type CaseState,type ResponsePolicyV1,type VerifiedInput,type PolicyCoverageProof} from '../response-policy/response-policy.contract';
import {ResponsePolicySchema,type ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {isV2NativeNoEffectShape} from '../response-policy/response-policy-v2-native-shape';
import type {ResponsePolicyV2EvidenceCut,ResponsePolicyV2EvidenceRequest} from '../response-policy/response-policy-v2-evidence.owner';
import {evaluateResponsePolicy} from '../response-policy/response-policy-evaluator';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {ConfiguredPolicyProgress,PolicyProgressIdentitySchema,V2UnrelatedSourceTraceSchema} from './configured-policy-progress';
import {PolicyCandidateSnapshotSchema} from './source-owner/notification-policy-manifest';
import {SOURCE_COMPLETION_KIND,SOURCE_CAPTURE_KIND,SourceProducerCompletionSchema,SourceCaptureRecordSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {MongoNotificationDecisionStore} from './notification-decisions.store';
import {NotificationDecisionsService} from './notification-decisions.service';
import {ActionableFactSchema,TriggerSchema,ClosedOccurrenceSchema,RecipientCutSchema,actionableReference,ownerReferenceKey,occurrenceId,occurrencePolicyId,reasonDigest,
  type Trigger,type RoutingHead,type NotificationTransaction,type ActionableReference,type NotificationReason,type RecipientOwner} from './notification-decisions.contract';
import type {PreparedPolicyMilestone} from './prepared-policy-milestone';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import {openPolicyFacts} from './open-policy-clock';
import {NativePolicyRuntimeEvidence,nativePolicyEvidenceFingerprint} from './native-policy-runtime-evidence';
import type {PreparedNativePolicyEvidenceSet} from './native-policy-evidence';
import {PolicyActionableCapture,policyActionableLineageInSession,policyFactLineage} from './policy-actionable-capture';

const unavailable=()=>new ServiceUnavailableException('configured_policy_cut_unavailable');
type Evidence=Awaited<ReturnType<PreparedPolicyMilestone['prepareTimerEvidence']>>;
type Source={policyId:string;key:string;causalActionId:string};
type V2Descriptor={policy:ResponsePolicyV2;identity:ReturnType<typeof PolicyProgressIdentitySchema.parse>;kind:'matched'|'unrelated'};
type V2Lease={kind:'matched'|'unrelated';check:(tx:PolicyTransaction)=>Promise<boolean>;readCurrent?:(tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest)=>Promise<ResponsePolicyV2EvidenceCut|null>;
  current:{heads:PreparedNativePolicyEvidenceSet['currentHeads'];immutableCuts:PreparedNativePolicyEvidenceSet['closedCuts'];validUntil:number}};
const canonicalSet=(values:unknown[])=>values.map(value=>ruleEpisodeHash(value)).sort();
const sameSet=(a:unknown[],b:unknown[])=>ruleEpisodeHash(canonicalSet(a))===ruleEpisodeHash(canonicalSet(b));

/** Configured owner only. Runtime remains unmounted until recipient/rendering qualification. */
export class ConfiguredPolicyCut{
  private readonly rows:Model<ResponsePolicyRecord>;private readonly policies:MongoResponsePolicyStore;private readonly notifications:MongoNotificationDecisionStore;
  private readonly progress:ConfiguredPolicyProgress;
  private readonly issued=new WeakMap<object,{hash:string;used:boolean;session?:ClientSession}>();
  private readonly v2Active=new WeakMap<object,Record<string,V2Lease>>();
  constructor(private readonly connection:Connection,private readonly source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>,
    private readonly prepared:Pick<PreparedPolicyMilestone,'prepareTimerEvidence'|'prepareRetainedNativeEvidence'|'withCutEvidence'|'withDispatchEvidence'|'sourceOpeningInSession'>&Partial<Pick<PreparedPolicyMilestone,'withNativeEvidence'>>,
    private readonly operations:Pick<PreparedPolicyOperation,'enrollCut'|'acquire'|'withCutPin'|'consumeCutInSession'|'abort'|'release'|'advanceCutSlot'>,
    private readonly recipients?:RecipientOwner,private readonly native?:NativePolicyRuntimeEvidence){
    this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.policies=new MongoResponsePolicyStore(connection);
    this.notifications=new MongoNotificationDecisionStore(connection);this.progress=new ConfiguredPolicyProgress(connection);
  }
  private fingerprint(value:object){const sets=(value as {nativeSets?:Record<string,PreparedNativePolicyEvidenceSet>}).nativeSets;
    return ruleEpisodeHash([value,sets?Object.keys(sets).sort().map(id=>[id,nativePolicyEvidenceFingerprint(sets[id])]):null]);}
  private async nativeSets(tenantId:string,causalActionId:string,head:RoutingHead){
    let resolution:import('../response-policy/response-policy.contract').ActionableFact|undefined;
    if(head.trigger.kind==='scheduled_transition'&&head.references.length===1){const ref=head.references[0];
      if(ref.kind==='i3_actionable'){const row=await this.rows.findOne({tenantId,policyId:ref.policyId,kind:'actionable',key:ref.id}).readConcern('majority').lean().exec();
        const parsed=ActionableFactSchema.safeParse(row?.data);if(parsed.success&&parsed.data.kind==='resolution'&&policyHash(parsed.data)===ref.hash)resolution=parsed.data;}}
    if(!this.native)return undefined;
    const rows=await this.rows.find({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-progress-result','data.identity.causalActionId':causalActionId}).limit(65).readConcern('majority').lean().exec();
    if(!rows.length||rows.length>64)throw unavailable();
    const sets:Record<string,PreparedNativePolicyEvidenceSet>={};
    for(const row of rows){const identity=PolicyProgressIdentitySchema.parse(row.data?.identity),caseId=row.data?.caseId;
      if(identity.tenantId!==tenantId||identity.causalActionId!==causalActionId||sets[identity.policyId])throw unavailable();
      const revision=row.data?.policyRevision,policy=await this.policies.transaction(tenantId,identity.policyId,tx=>tx.get('revision',String(revision)));
      const parsed=ResponsePolicySchema.parse(policy);
      if(parsed.schemaVersion==='responsePolicyV2'){if(!isV2NativeNoEffectShape(parsed))throw unavailable();continue;}
      if(typeof caseId!=='string')throw unavailable();const state=await this.policies.transaction(tenantId,identity.policyId,tx=>tx.get<import('../response-policy/response-policy.contract').CaseState>('case',caseId));
      if(!state||state.revision!==revision)throw unavailable();
      sets[identity.policyId]=await this.native.prepare({policy:parsed,state,now:Date.now(),...(resolution?.policyId===identity.policyId&&resolution.caseId===state.id?{resolution}:{})});
    }return sets;
  }
  private async v2Descriptors(tenantId:string,causalActionId:string){
    const rows=await this.rows.find({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.policy-progress-result','data.identity.causalActionId':causalActionId}).limit(65).readConcern('majority').lean().exec();
    if(!rows.length||rows.length>64)throw unavailable();const found:V2Descriptor[]=[];
    for(const row of rows){const identity=PolicyProgressIdentitySchema.parse(row.data?.identity),revision=row.data?.policyRevision;
      if(identity.tenantId!==tenantId||identity.causalActionId!==causalActionId||!Number.isSafeInteger(revision))throw unavailable();
      const stored=await this.rows.findOne({tenantId,policyId:identity.policyId,kind:'revision',key:String(revision)}).readConcern('majority').lean().exec();
      const policy=ResponsePolicySchema.parse(stored?.data);if(policy.schemaVersion!=='responsePolicyV2')continue;
      if(!isV2NativeNoEffectShape(policy)||found.some(item=>item.identity.policyId===identity.policyId)||!['evaluated','not_applicable'].includes(row.data?.disposition))throw unavailable();
      found.push({identity,policy,kind:row.data.disposition==='not_applicable'?'unrelated':'matched'});
    }return found;
  }
  private async withV2Leases<T>(descriptors:V2Descriptor[],receipt:Evidence['receipt'],source:Source,work:(leases:Record<string,V2Lease>)=>Promise<T>):Promise<T>{
    if(descriptors.length&&!this.native)throw unavailable();const leases:Record<string,V2Lease>={};
    const nest=async(index:number):Promise<T>=>{if(index===descriptors.length)return work(leases);
      const item=descriptors[index];if(item.identity.actionId!==receipt.actionId||item.identity.receiptHash!==receipt.receiptHash||item.identity.causalActionId!==source.causalActionId)throw unavailable();
      const evidence=await this.prepared.prepareRetainedNativeEvidence(receipt,item.identity.decisionId);
      if(item.kind==='unrelated')return this.native!.withV2UnrelatedSource(item.policy,evidence,source,async(check,current)=>{leases[item.identity.policyId]={kind:'unrelated',check,current};try{return await nest(index+1);}finally{delete leases[item.identity.policyId];}},true);
      return this.native!.withV2OpeningInputs(item.policy,evidence,source,async(_inputs,check,readCurrent,current)=>{leases[item.identity.policyId]={kind:'matched',check,readCurrent,current};try{return await nest(index+1);}finally{delete leases[item.identity.policyId];}},true);
    };return nest(0);
  }
  private async withNativeSets<T>(sets:Record<string,PreparedNativePolicyEvidenceSet>|undefined,operation:any,
    fallback:(work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>)=>Promise<T>,work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>):Promise<T>{
    if(!sets||!Object.keys(sets).length||!this.native){if(operation.predicateProofHash!==undefined)throw unavailable();return fallback(work);}
    const keys=Object.keys(sets).sort(),values=keys.map(id=>sets[id]),aggregate=this.native.predicateAggregateFor(values);
    if(aggregate.hash!==operation.predicateProofHash)throw unavailable();
    const nest=(index:number,checks:Array<(session:ClientSession)=>Promise<boolean>>):Promise<T>=>index===values.length?work(async session=>{
      for(const check of checks)if(!await check(session))return false;
      const current=new Map<string,import('../response-policy/response-policy.contract').PredicateTransitionProof>();
      for(let n=0;n<values.length;n++)await this.policies.inSession(operation.tenantId,keys[n],session,async tx=>{
        for(const [id,proof] of await this.native!.predicateProofsInSession(tx,values[n])){if(current.has(id))throw unavailable();current.set(id,proof);}
      });
      const entries=[...current].map(([id,proof])=>[id,proof.factHash,policyHash(proof)]).sort(([a],[b])=>a.localeCompare(b));
      return (entries.length?policyHash(entries):undefined)===operation.predicateProofHash;
    }):this.native!.withOperation(values[index],operation,check=>nest(index+1,[...checks,check]),aggregate);return nest(0,[]);
  }
  private scope(trigger:Trigger){return {tenantId:trigger.tenantId,policyId:occurrencePolicyId(occurrenceId(trigger))};}
  private async nativeStageCurrent(tx:PolicyTransaction,policy:ResponsePolicyV1,fact:import('../response-policy/response-policy.contract').ActionableFact,native:PreparedNativePolicyEvidenceSet){
    const state=await tx.get<CaseState>('case',fact.caseId);if(!state||native.validUntil<=Date.now())return false;
    if(!this.native)return false;const inputs=[...native.inputs,...this.native.healthInputsFor(native),...this.native.visitInputsFor(native),...this.native.predicateInputsFor(native)],coverage=new Map<string,PolicyCoverageProof>([...native.coverage,...await this.native.healthProofsFor(native)]);
    const key=(value:CaseState['facts'][number])=>{const base=[value.kind,value.registryId,value.sourceId,value.episodeId,value.predicateIndex??null];
      return policyHash(value.predicateTransition?[...base,'predicate_transition',value.predicateTransition.runGeneration]:base);};
    const snapshot=structuredClone(state);snapshot.facts=state.facts.map(previous=>inputs.find(input=>key(input.fact)===key(previous))?.fact??{...previous,status:'unknown'});
    const roots=this.native.ledgerLineageProofsFor(native);
    const reason=evaluateResponsePolicy(policy,snapshot,Date.now(),coverage,roots,this.native.predicateProofsFor(native)).reasons.find(reason=>reason.stageId===fact.stageId);
    if(reason?.state!=='qualified'||!reason.factIds.length)return false;
    const selected=reason.factIds.map(id=>inputs.find(input=>input.fact.id===id)?.fact);if(selected.some(value=>!value))return false;
    const original=[];for(const id of fact.factIds){const parsed=PolicyFactSchema.safeParse(await tx.get('verified-fact',id));if(!parsed.success)return false;original.push(parsed.data);}
    return sameSet(original.map(policyFactLineage),selected.map(value=>policyFactLineage(value!)));
  }
  private async original(trigger:Trigger,head:RoutingHead){
    const references=head.references.filter(ref=>ref.kind==='i3_actionable');
    if(!sameSet(head.trigger.registryIds,trigger.registryIds)||ruleEpisodeHash(head.trigger)!==ruleEpisodeHash(trigger))throw unavailable();
    if(!references.length){
      if(trigger.kind!=='source_event'||trigger.registryIds.length!==1)throw unavailable();
      const results=await this.rows.find({tenantId:trigger.tenantId,policyId:sourceControlPolicyId(trigger.tenantId),kind:'i4.policy-progress-result',
        'data.identity.causalActionId':trigger.causalActionId,'data.disposition':'not_applicable'}).limit(65).readConcern('majority').lean().exec();
      if(!results.length||results.length>64)throw unavailable();const identity=PolicyProgressIdentitySchema.parse(results[0].data?.identity);
      if(identity.tenantId!==trigger.tenantId||identity.registryId!==trigger.registryIds[0]||identity.causalActionId!==trigger.causalActionId)throw unavailable();
      const joins=await this.rows.find({tenantId:trigger.tenantId,kind:'i4.configured-effect-pending','data.status':'joined',
        'data.join.sourceCausalActionId':identity.causalActionId,'data.join.actionId':identity.actionId,'data.join.receiptHash':identity.receiptHash,
        'data.candidate.decisionId':identity.decisionId}).limit(2).readConcern('majority').lean().exec();
      if(joins.length!==1||joins[0].data?.join?.detectionId!==trigger.triggerEventId)throw unavailable();
      const receiptRow=await this.rows.findOne({tenantId:trigger.tenantId,policyId:`i4-configured-intake:${policyHash([trigger.tenantId,identity.registryId,identity.actionId])}`,
        kind:'i4.configured-action-intake',key:'receipt'}).readConcern('majority').lean().exec();
      const receipt=ConfiguredActionReceiptSchema.parse(receiptRow?.data?.receipt);
      if(receipt.tenantId!==identity.tenantId||receipt.registryId!==identity.registryId||receipt.actionId!==identity.actionId||receipt.receiptHash!==identity.receiptHash)throw unavailable();
      return {identity,source:{policyId:joins[0].policyId,key:joins[0].key,causalActionId:identity.causalActionId},receipt};
    }
    const first=references[0];if(first.kind!=='i3_actionable'||first.tenantId!==trigger.tenantId)throw unavailable();
    const row=await this.rows.findOne({tenantId:first.tenantId,policyId:first.policyId,kind:'actionable',key:first.id}).readConcern('majority').lean().exec();
    const fact=ActionableFactSchema.parse(row?.data),parentId=fact.kind==='stage'?fact.id:`response-occurrence:${policyHash([fact.caseId,fact.stageId,null])}`;
    const origin=await this.rows.findOne({tenantId:first.tenantId,policyId:first.policyId,kind:'i4.policy-actionable-origin',key:parentId}).readConcern('majority').lean().exec();
    const identity=PolicyProgressIdentitySchema.parse(origin?.data?.identity),source=origin?.data?.source as Source|undefined;
    if(identity.tenantId!==trigger.tenantId||identity.policyId!==first.policyId||!source||source.causalActionId!==identity.causalActionId||
      typeof source.policyId!=='string'||typeof source.key!=='string')throw unavailable();
    const receiptRow=await this.rows.findOne({tenantId:trigger.tenantId,policyId:`i4-configured-intake:${policyHash([trigger.tenantId,identity.registryId,identity.actionId])}`,
      kind:'i4.configured-action-intake',key:'receipt'}).readConcern('majority').lean().exec();
    const receipt=ConfiguredActionReceiptSchema.parse(receiptRow?.data?.receipt);
    if(receipt.tenantId!==identity.tenantId||receipt.registryId!==identity.registryId||receipt.actionId!==identity.actionId||receipt.receiptHash!==identity.receiptHash)throw unavailable();
    return {identity,source,receipt};
  }
  async prepare(raw:unknown,now=Date.now()){
    const trigger=TriggerSchema.parse(raw),id=occurrenceId(trigger);
    const head=await this.notifications.transaction(trigger.tenantId,id,tx=>tx.get<RoutingHead>('i4.intent','head'));
    if(!head||head.cut)throw unavailable();
    const previous=await this.notifications.transaction(trigger.tenantId,id,tx=>tx.get<{operation?:RuleActionableCutOperationV1}>('i4.configured-cut-slot','current'));
    if(previous?.operation&&await this.operations.enrollCut(previous.operation)==='aborted'){
      await this.operations.release(previous.operation);await this.operations.advanceCutSlot(previous.operation);
    }
    const original=await this.original(trigger,head),evidence=await (this.native?this.prepared.prepareRetainedNativeEvidence(original.receipt,original.identity.decisionId):
      this.prepared.prepareTimerEvidence(original.receipt,original.identity.decisionId));
    const nativeSets=await this.nativeSets(trigger.tenantId,original.identity.causalActionId,head),v2Descriptors=await this.v2Descriptors(trigger.tenantId,original.identity.causalActionId);
    const draft=await this.withV2Leases(v2Descriptors,original.receipt,original.source,leases=>
      this.notifications.transaction(trigger.tenantId,id,tx=>this.reconstruct(tx,head,evidence,original.source,async()=>true,now,nativeSets,leases)));
    const predicateProofHash=nativeSets&&this.native?this.native.predicateAggregateFor(Object.values(nativeSets)).hash:undefined;
    const operation=await this.notifications.transaction(trigger.tenantId,id,async tx=>{
      const current=await tx.get<RoutingHead>('i4.intent','head');
      if(!current||current.version!==head.version||ruleEpisodeHash(current.references)!==ruleEpisodeHash(head.references))throw unavailable();
      const slot=await tx.get<{attemptGeneration:number;operation?:RuleActionableCutOperationV1}>('i4.configured-cut-slot','current');
      const attemptGeneration=slot?.attemptGeneration??0;
      if(!Number.isSafeInteger(attemptGeneration)||attemptGeneration<0)throw unavailable();
      const body={version:1 as const,purpose:'configured_cut' as const,tenantId:trigger.tenantId,
        operationId:`configured-cut:${ruleEpisodeHash([id,attemptGeneration])}`,inputHash:'0'.repeat(64),occurrenceId:id,
        sourceCausalActionId:original.identity.causalActionId,triggerHash:ruleEpisodeHash(trigger),sourceCompletionHash:draft.sourceCompletionHash,
        candidateSetHash:draft.candidateSetHash,progressSetHash:draft.progressSetHash,actionableSetHash:draft.actionableSetHash,attemptGeneration,...(predicateProofHash?{predicateProofHash}:{}),heads:draft.heads,
        ...(draft.immutableCuts.length?{immutableCuts:draft.immutableCuts}:{})};
      const operation=RuleActionableCutOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
      if(slot?.operation&&ruleEpisodeHash(slot.operation)!==ruleEpisodeHash(operation))throw unavailable();
      await tx.put('i4.configured-cut-slot','current',{attemptGeneration,inputHash:operation.inputHash,operation});return operation;
    });
    const enrolled=await this.operations.enrollCut(operation);
    if(enrolled==='aborted'){await this.operations.release(operation);await this.operations.advanceCutSlot(operation);throw unavailable();}
    if(enrolled!=='open')throw unavailable();
    const value={trigger,head,evidence,source:original.source,operation,cut:draft.cut,nativeSets,v2Descriptors,v2Receipt:original.receipt};
    this.issued.set(value,{hash:this.fingerprint(value),used:false});return value;
  }
  async consume<T>(value:Awaited<ReturnType<ConfiguredPolicyCut['prepare']>>,work:(tx:NotificationTransaction,cut:typeof value.cut)=>Promise<T>){
    const issued=this.issued.get(value);
    if(!issued||issued.used||issued.hash!==this.fingerprint(value))throw unavailable();
    issued.used=true;let committed=false;
    const session=await this.connection.startSession();
    try{
      const result=await this.withV2Leases(value.v2Descriptors,value.v2Receipt,value.source,async leases=>{
      const pin=await this.operations.acquire(value.operation);
      return this.operations.withCutPin<{value:T;active:boolean}|undefined>(value.operation,pin,()=>this.withNativeSets<{value:T;active:boolean}|undefined>(value.nativeSets,value.operation,work=>value.v2Descriptors.length?
        this.prepared.withNativeEvidence?.(value.evidence,value.operation,work)??Promise.reject(unavailable()):this.prepared.withCutEvidence(value.evidence,value.operation,work),check=>
        session.withTransaction(async()=>{
          if(issued.hash!==this.fingerprint(value)||(issued.session&&issued.session!==session))throw unavailable();issued.session??=session;
          let output:T|undefined;
          await this.operations.consumeCutInSession(session,value.operation,pin,()=>this.notifications.inSession(value.trigger.tenantId,occurrenceId(value.trigger),session,async tx=>{
            const current=await tx.get<RoutingHead>('i4.intent','head');
            if(!current||current.version!==value.head.version||ruleEpisodeHash(current.references)!==ruleEpisodeHash(value.head.references)||!await check(session))throw unavailable();
            const actual=await this.reconstruct(tx,value.head,value.evidence,value.source,check,Date.now(),value.nativeSets,leases);
            for(const field of ['sourceCompletionHash','candidateSetHash','progressSetHash','actionableSetHash'] as const)
              if(actual[field]!==value.operation[field])throw unavailable();
            if(!sameSet(actual.heads,value.operation.heads)||!sameSet(actual.immutableCuts,value.operation.immutableCuts??[])||actual.cut.validUntil<=Date.now()||
              ruleEpisodeHash({...actual.cut,validUntil:value.cut.validUntil})!==ruleEpisodeHash(value.cut)||value.cut.validUntil<=Date.now())throw unavailable();
            await tx.append('i4.configured-cut','original',value.cut);
            output=await work(tx,value.cut);
            if(!await check(session))throw unavailable();return value.cut;
          }));
          return {value:output as T,active:session.inTransaction()};
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000})));
      });
      if(!result?.active)throw unavailable();committed=true;return result.value;
    }finally{
      this.issued.delete(value);await session.endSession();
      if(!committed)try{await this.operations.abort(value.operation);}catch{/* Lost commit replies retain the authentic committed terminal. */}
      try{await this.operations.release(value.operation);if(!committed)await this.operations.advanceCutSlot(value.operation);}
      catch{/* Durable operation and unchanged slot retain recovery responsibility. */}
    }
  }
  async resolve(raw:unknown,now=Date.now()){
    if(!this.recipients)throw unavailable();
    const value=await this.prepare(raw,now);
    // Recipient owner preflight occurs outside the consume transaction.
    let recipients:ReturnType<typeof RecipientCutSchema.parse>;
    try{recipients=RecipientCutSchema.parse(await this.recipients.resolve(value.cut,now));}
    catch(error){await this.operations.abort(value.operation);await this.operations.release(value.operation);await this.operations.advanceCutSlot(value.operation);throw error;}
    return this.consume(value,async(tx,cut)=>{
      const authority={current:async()=>null,assertTriggerInSession:async()=>false,
        assertCutInSession:async(actual:NotificationTransaction,checked:unknown)=>actual===tx&&ruleEpisodeHash(checked)===ruleEpisodeHash(cut)};
      const result=await new NotificationDecisionsService(this.notifications,authority,this.recipients).resolvePreparedInSession(tx,value.head,cut,recipients,now);
      if(result.status!=='resolved')throw unavailable();return result;
    });
  }
  async prepareCurrent(raw:unknown,now=Date.now()){
    const cut=ClosedOccurrenceSchema.parse(raw),trigger=cut.trigger;
    const head=await this.notifications.transaction(trigger.tenantId,occurrenceId(trigger),tx=>tx.get<RoutingHead>('i4.intent','head'));
    const hash=(value:typeof cut)=>ruleEpisodeHash({trigger:value.trigger,reasonCut:value.reasonCut,reasons:value.reasons});
    if(!head?.cut||head.status!=='resolved'||hash(head.cut)!==hash(cut))throw unavailable();
    const original=await this.original(trigger,head),evidence=await (this.native?this.prepared.prepareRetainedNativeEvidence(original.receipt,original.identity.decisionId):
      this.prepared.prepareTimerEvidence(original.receipt,original.identity.decisionId));
    const nativeSets=await this.nativeSets(trigger.tenantId,original.identity.causalActionId,head),v2Descriptors=await this.v2Descriptors(trigger.tenantId,original.identity.causalActionId);
    const draft=await this.withV2Leases(v2Descriptors,original.receipt,original.source,leases=>
      this.notifications.transaction(trigger.tenantId,occurrenceId(trigger),tx=>this.reconstruct(tx,head,evidence,original.source,async()=>true,now,nativeSets,leases)));
    // A later attributed timer is a distinct occurrence; retain the sealed identity only after its exact original reasons are current again.
    const currentCut={...draft.cut,authorityRef:cut.authorityRef,reasonCut:{...draft.cut.reasonCut,ownerRef:cut.reasonCut.ownerRef}};
    if(hash(currentCut)!==hash(cut))throw unavailable();
    const predicateProofHash=nativeSets&&this.native?this.native.predicateAggregateFor(Object.values(nativeSets)).hash:undefined;
    const value={head,evidence,source:original.source,cut:currentCut,heads:draft.heads,immutableCuts:draft.immutableCuts,
      proof:{sourceCausalActionId:original.identity.causalActionId,sourceCompletionHash:draft.sourceCompletionHash,
        candidateSetHash:draft.candidateSetHash,progressSetHash:draft.progressSetHash,actionableSetHash:draft.actionableSetHash,
        ...(predicateProofHash?{predicateProofHash}:{})},nativeSets,v2Descriptors,v2Receipt:original.receipt};
    this.issued.set(value,{hash:this.fingerprint(value),used:false});return value;
  }
  async withCurrentEvidence<T>(value:Awaited<ReturnType<ConfiguredPolicyCut['prepareCurrent']>>,operation:unknown,work:(check:(session:ClientSession)=>Promise<boolean>)=>Promise<T>){
    const issued=this.issued.get(value);if(!issued||issued.used||issued.hash!==this.fingerprint(value))throw unavailable();issued.used=true;
    try{return await this.withV2Leases(value.v2Descriptors,value.v2Receipt,value.source,leases=>{
      this.v2Active.set(value,leases);return this.withNativeSets(value.nativeSets,operation,callback=>value.v2Descriptors.length?
        this.prepared.withNativeEvidence?.(value.evidence,operation,callback)??Promise.reject(unavailable()):this.prepared.withDispatchEvidence(value.evidence,operation,callback),work);
    });}finally{this.v2Active.delete(value);this.issued.delete(value);}
  }
  async assertCurrentInSession(tx:NotificationTransaction,value:Awaited<ReturnType<ConfiguredPolicyCut['prepareCurrent']>>,cut:typeof value.cut,check:(session:ClientSession)=>Promise<boolean>){
    const issued=this.issued.get(value);if(!issued?.used||issued.hash!==this.fingerprint(value)||(issued.session&&issued.session!==tx.session))return false;issued.session??=tx.session;
    const head=await tx.get<RoutingHead>('i4.intent','head'),retained=await tx.get<typeof cut>('i4.configured-cut','original');
    const hash=(value:typeof cut)=>ruleEpisodeHash({trigger:value.trigger,reasonCut:value.reasonCut,reasons:value.reasons});
    if(!head||head.status!=='resolved'||head.version!==value.head.version||!retained||hash(retained)!==hash(cut)||
      ruleEpisodeHash(head.references)!==ruleEpisodeHash(value.head.references)||cut.validUntil<=Date.now()||!await check(tx.session))return false;
    const leases=this.v2Active.get(value);if(value.v2Descriptors.length&&!leases)return false;
    const actual=await this.reconstruct(tx,head,value.evidence,value.source,check,Date.now(),value.nativeSets,leases);
    for(const field of ['sourceCompletionHash','candidateSetHash','progressSetHash','actionableSetHash'] as const)if(actual[field]!==value.proof[field])return false;
    return sameSet(actual.heads,value.heads)&&sameSet(actual.immutableCuts,value.immutableCuts)&&
      hash({...actual.cut,authorityRef:cut.authorityRef,reasonCut:{...actual.cut.reasonCut,ownerRef:cut.reasonCut.ownerRef}})===hash(cut);
  }
  private async reconstruct(tx:NotificationTransaction,head:RoutingHead,evidence:Evidence,source:Source,check:(session:ClientSession)=>Promise<boolean>,now:number,nativeSets?:Record<string,PreparedNativePolicyEvidenceSet>,v2Leases:Record<string,V2Lease>={}){
    let resolution:import('../response-policy/response-policy.contract').ActionableFact|undefined;
    if(head.trigger.kind==='scheduled_transition'&&head.references.length===1){const ref=head.references[0];if(ref.kind==='i3_actionable'){
      const row=await this.rows.findOne({tenantId:head.trigger.tenantId,policyId:ref.policyId,kind:'actionable',key:ref.id}).session(tx.session).lean().exec();
      const parsed=ActionableFactSchema.safeParse(row?.data);if(parsed.success&&parsed.data.kind==='resolution'&&policyHash(parsed.data)===ref.hash)resolution=parsed.data;}}
    const primary=await this.reconstructOriginal(tx,head,evidence,source,check,now,nativeSets,resolution,v2Leases);
    if(!nativeSets||!Object.keys(nativeSets).length||!this.native)return primary;
    // The private issued set was reconstructed from every retained case occurrence.
    // Each contribution must independently close its original SOURCE enrollment,
    // including candidates, progress and actionables. A selected hash is insufficient.
    const originals=new Map<string,ReturnType<NativePolicyRuntimeEvidence['originalsForCut']>[number]>();
    for(const value of Object.values(nativeSets))for(const original of this.native.originalsForCut(value)){
      const key=original.identity.causalActionId,old=originals.get(key);
      if(old&&ruleEpisodeHash(old.source)!==ruleEpisodeHash(original.source))throw unavailable();originals.set(key,original);
    }
    if(!originals.has(source.causalActionId)||originals.size>64)throw unavailable();
    const contributions=[{causalActionId:source.causalActionId,value:primary}];
    for(const [causalActionId,original] of [...originals].sort(([a],[b])=>a.localeCompare(b))){
      if(causalActionId===source.causalActionId)continue;
      const completionRow=await this.rows.findOne({tenantId:head.trigger.tenantId,policyId:sourceControlPolicyId(head.trigger.tenantId),
        kind:SOURCE_COMPLETION_KIND,key:causalActionId}).session(tx.session).lean().exec();
      const completion=SourceProducerCompletionSchema.parse(completionRow?.data),reference=completion.references[0];
      if(!reference||reference.kind!=='source_actionable')throw unavailable();
      const fact=await this.source.readCurrentInSession(tx.session,reference);
      if(!fact||fact.tenantId!==head.trigger.tenantId||fact.causalActionId!==causalActionId||fact.registryId!==original.identity.registryId)throw unavailable();
      const trigger=TriggerSchema.parse({version:1,tenantId:fact.tenantId,causalActionId,kind:'source_event',triggerEventId:fact.eventId,registryIds:[fact.registryId]});
      const retained=await this.notifications.inSession(trigger.tenantId,occurrenceId(trigger),tx.session,inner=>inner.get<RoutingHead>('i4.intent','head'));
      if(!retained||ruleEpisodeHash(retained.trigger)!==ruleEpisodeHash(trigger))throw unavailable();
      contributions.push({causalActionId,value:await this.reconstructOriginal(tx,retained,original.evidence,original.source,check,now,nativeSets,resolution,{})});
    }
    if(contributions.length===1)return primary;
    const complete=contributions.sort((a,b)=>a.causalActionId.localeCompare(b.causalActionId));
    const hashes={sourceCompletionHash:ruleEpisodeHash(complete.map(item=>[item.causalActionId,item.value.sourceCompletionHash])),
      candidateSetHash:ruleEpisodeHash(complete.map(item=>[item.causalActionId,item.value.candidateSetHash])),
      progressSetHash:ruleEpisodeHash(complete.map(item=>[item.causalActionId,item.value.progressSetHash])),
      actionableSetHash:ruleEpisodeHash(complete.map(item=>[item.causalActionId,item.value.actionableSetHash]))};
    const ownerRef=`i4-configured-cut:${ruleEpisodeHash([head.trigger,hashes])}`;
    return {...primary,...hashes,cut:{...primary.cut,authorityRef:ownerRef,reasonCut:{...primary.cut.reasonCut,ownerRef}}};
  }
  private async reconstructOriginal(tx:NotificationTransaction,head:RoutingHead,evidence:Evidence,source:Source,check:(session:ClientSession)=>Promise<boolean>,now:number,nativeSets?:Record<string,PreparedNativePolicyEvidenceSet>,resolution?:import('../response-policy/response-policy.contract').ActionableFact,v2Leases:Record<string,V2Lease>={}){
    const trigger=TriggerSchema.parse(head.trigger),tenantId=trigger.tenantId,session=tx.session,receipt=evidence.receipt,milestone=evidence.milestone;
    const issuedRegistryIds=nativeSets&&this.native?new Set(Object.values(nativeSets).flatMap(set=>[...set.inputs,...this.native!.healthInputsFor(set),...this.native!.visitInputsFor(set),...this.native!.predicateInputsFor(set)].filter(input=>input.fact.tenantId===tenantId).map(input=>input.fact.registryId))):undefined;
    if(!session.inTransaction()||(!nativeSets&&(!evidence.clockProof||evidence.clockProof.validUntil<=Math.max(now,Date.now())))||
      receipt.tenantId!==tenantId||(trigger.kind==='source_event'||!nativeSets?
        trigger.registryIds.length!==1||trigger.registryIds[0]!==receipt.registryId:
        !trigger.registryIds.includes(receipt.registryId)||trigger.registryIds.some(id=>!issuedRegistryIds?.has(id)))||
      (trigger.kind==='source_event'&&source.causalActionId!==trigger.causalActionId)||!await check(session))throw unavailable();
    const scope={tenantId,policyId:sourceControlPolicyId(tenantId)};
    const get=async(kind:string,key:string)=>this.rows.findOne({...scope,kind,key}).session(session).lean().exec();
    const snapshot=PolicyCandidateSnapshotSchema.parse((await get('i4.policy-candidates',source.causalActionId))?.data);
    const completion=SourceProducerCompletionSchema.parse((await get(SOURCE_COMPLETION_KIND,source.causalActionId))?.data);
    const capture=SourceCaptureRecordSchema.parse((await get(SOURCE_CAPTURE_KIND,source.causalActionId))?.data);
    if(snapshot.tenantId!==tenantId||snapshot.registryId!==receipt.registryId||snapshot.causalActionId!==source.causalActionId||
      completion.tenantId!==tenantId||completion.causalActionId!==source.causalActionId||ruleEpisodeHash(capture)!==completion.captureHash||
      capture.sourceRevision!==completion.sourceRevision||capture.cutover.controlHash!==completion.controlHash||
      !sameSet(capture.factIds,completion.references.map(ref=>ref.id)))throw unavailable();
    const policyIds=[...new Set([...snapshot.candidates,...snapshot.pinnedCases].map(item=>item.policyId))].sort();
    if(!policyIds.length)throw unavailable();
    const results=await this.rows.find({...scope,kind:'i4.policy-progress-result','data.identity.causalActionId':source.causalActionId}).sort({'data.identity.policyId':1}).limit(1001).session(session).lean().exec();
    if(results.length!==policyIds.length)throw unavailable();
    const entries=await this.rows.find({...scope,kind:'i4.policy-progress-entry','data.identity.causalActionId':source.causalActionId}).sort({'data.sequence':1}).limit(1001).session(session).lean().exec();
    if(!entries.length||entries.length>1000)throw unavailable();
    const allStages:NotificationReason[]=[],originalStages:NotificationReason[]=[],verifiedResults:unknown[]=[];
    let opening:Awaited<ReturnType<PreparedPolicyMilestone['sourceOpeningInSession']>>=null,v2Until=Number.MAX_SAFE_INTEGER;
    const v2Heads:PreparedNativePolicyEvidenceSet['currentHeads']=[],v2Cuts:PreparedNativePolicyEvidenceSet['closedCuts']=[];
    const checkedPolicyIds=new Set<string>();
    for(const row of results){
      const identity=PolicyProgressIdentitySchema.parse(row.data?.identity);
      if(identity.tenantId!==tenantId||identity.registryId!==receipt.registryId||identity.causalActionId!==source.causalActionId||
        identity.actionId!==receipt.actionId||identity.receiptHash!==receipt.receiptHash||identity.decisionId!==evidence.decisionId||
        identity.decisionHash!==milestone.checkpoint.payloadHash||identity.milestoneId!==milestone.milestoneId||identity.milestoneHash!==milestone.payloadHash||
        !policyIds.includes(identity.policyId)||checkedPolicyIds.has(identity.policyId))throw unavailable();
      checkedPolicyIds.add(identity.policyId);
      const result=await this.progress.resultInSession({session},identity,snapshot);
      if(result?.disposition==='not_applicable'){
        const lease=v2Leases[identity.policyId],writes=result.writes;
        if(!lease||lease.kind!=='unrelated'||result.caseId!==null||result.receipt.data.ruleId!==milestone.ruleId||
          writes.length!==1||writes[0].kind!=='trace'||head.references.some(ref=>ref.kind==='i3_actionable'&&ref.policyId===identity.policyId))throw unavailable();
        await this.policies.inSession(tenantId,identity.policyId,session,async policyTx=>{
          const policy=ResponsePolicySchema.parse(await policyTx.get('revision',String(result.policyRevision)));
          const trace=V2UnrelatedSourceTraceSchema.parse(await policyTx.get('trace',writes[0].key));
          if(policy.schemaVersion!=='responsePolicyV2'||!isV2NativeNoEffectShape(policy)||policyHash(trace)!==writes[0].afterHash||
            trace.tenantId!==tenantId||trace.policyId!==identity.policyId||trace.registryId!==receipt.registryId||trace.policyRevision!==policy.revision||
            trace.policyHash!==policyHash(policy)||trace.sourceRuleId!==milestone.ruleId||trace.selectorRuleId!==policy.selectors[0].sourceId||
            trace.sourceRuleId===trace.selectorRuleId||trace.milestoneId!==milestone.milestoneId||trace.milestoneHash!==milestone.payloadHash||
            ![...snapshot.candidates,...snapshot.pinnedCases].some(item=>item.policyId===identity.policyId&&item.revision===policy.revision&&item.policyHash===policyHash(policy))||
            !await lease.check(policyTx))throw unavailable();
          v2Until=Math.min(v2Until,lease.current.validUntil);v2Heads.push(...lease.current.heads);v2Cuts.push(...lease.current.immutableCuts);
        });
        verifiedResults.push(result);continue;
      }
      if(!result||!result.caseId||(result.disposition!=='evaluated'&&(!nativeSets?.[identity.policyId]||
        result.receipt.data.status!=='accepted'||!this.native?.originalsForCut(nativeSets[identity.policyId]).some(value=>ruleEpisodeHash(value.identity)===ruleEpisodeHash(identity)))))throw unavailable();
      const pinned=snapshot.pinnedCases.filter(item=>item.policyId===identity.policyId);
      if(pinned.length?pinned.some(item=>item.caseId!==result.caseId||item.revision!==result.policyRevision):
        !snapshot.candidates.some(item=>item.policyId===identity.policyId&&item.revision===result.policyRevision))throw unavailable();
      verifiedResults.push(result);
      await this.policies.inSession(tenantId,identity.policyId,session,async policyTx=>{
        opening??=await this.prepared.sourceOpeningInSession(policyTx,evidence,source);
        if(!opening)throw unavailable();
        const policy=ResponsePolicySchema.parse(await policyTx.get('revision',String(result.policyRevision)));
        if(![...snapshot.candidates,...pinned].some(item=>item.policyId===identity.policyId&&item.revision===result.policyRevision&&item.policyHash===policyHash(policy)))throw unavailable();
        if(policy.schemaVersion==='responsePolicyV2'){
          const lease=v2Leases[identity.policyId],state=await policyTx.get<CaseState>('case',result.caseId!);
          if(!lease||lease.kind!=='matched'||!lease.readCurrent||!state||!isV2NativeNoEffectShape(policy)||state.status!=='active'||state.revision!==policy.revision||
            now<policy.effectiveFrom||policy.effectiveUntil!==undefined&&now>=policy.effectiveUntil||
            result.disposition!=='evaluated'||trigger.kind!=='source_event'||!await lease.check(policyTx))throw unavailable();
          const writes=result.writes.filter(write=>write.kind==='actionable');if(writes.length!==1)throw unavailable();
          const fact=ActionableFactSchema.parse(await policyTx.get('actionable',writes[0].key));
          if(fact.kind!=='stage'||fact.policyId!==policy.policyId||fact.caseId!==state.id||fact.factIds.length!==1||fact.routeRefs.length||policyHash(fact)!==writes[0].afterHash)throw unavailable();
          const request:ResponsePolicyV2EvidenceRequest={policy,caseId:state.id,caseVersion:state.version,caseHash:policyHash(state),operation:'event',eventRef:fact.factIds[0]};
          const cut=await lease.readCurrent(policyTx,request);if(!cut||cut.validUntil<=Date.now())throw unavailable();
          const reason=evaluateResponsePolicy(policy,state,now,cut.context).reasons.find(value=>value.stageId===fact.stageId);
          if(reason?.state!=='qualified'||!sameSet(reason.factIds,fact.factIds))throw unavailable();
          const retained=await new PolicyActionableCapture(this.connection,this.source).verifyRetainedOpening(policyTx,identity,fact);
          const origin=await policyTx.get<any>('i4.policy-actionable-origin',fact.id);
          if(origin?.version!==1||origin.parentId!==fact.id||origin.parentHash!==ruleEpisodeHash(fact)||
            ruleEpisodeHash(origin.identity)!==ruleEpisodeHash(identity)||ruleEpisodeHash(origin.source)!==ruleEpisodeHash(source)||
            origin.sourceCompletionHash!==ruleEpisodeHash(completion)||origin.snapshotHash!==ruleEpisodeHash(snapshot)||origin.joinHash!==ruleEpisodeHash(retained.join.data)||
            !await lease.check(policyTx))throw unavailable();
          v2Until=Math.min(v2Until,cut.validUntil,lease.current.validUntil);v2Heads.push(...lease.current.heads);v2Cuts.push(...lease.current.immutableCuts);
          allStages.push({id:fact.id,actionable:fact});originalStages.push({id:fact.id,actionable:fact});return;
        }
        const native=nativeSets?.[identity.policyId];
        if(this.native&&(!native||native.policyHash!==policyHash(policy)||native.validUntil<=Date.now()))throw unavailable();
        const inputs:VerifiedInput[]|null=native&&this.native?[...native.inputs,...this.native.healthInputsFor(native),...this.native.visitInputsFor(native),...this.native.predicateInputsFor(native)]:openPolicyFacts(evidence.clockProof!,milestone,policy,opening.opening,opening.hash,opening.incidentId,opening.severity,opening.sourceRevision);
        if(!inputs)throw unavailable();
        const authority:PolicyAuthority={verifyMilestone:async()=>null,verifyExternal:async reference=>inputs.find(input=>input.fact.kind!=='rule'&&input.fact.id===reference)??null,authorizePolicy:async()=>false,
          verifyRetainedFact:async fact=>inputs.find(input=>policyHash(input.fact)===policyHash(fact))??null,
          verifyCheckpoint:async checkpoint=>ruleEpisodeHash(checkpoint)===ruleEpisodeHash(native&&this.native?(checkpoint.episodeId?this.native.currentCheckpoint(native,
            {tenantId,registryId:checkpoint.registryId,ruleId:checkpoint.ruleId,episodeId:checkpoint.episodeId}):null):milestone.checkpoint)?inputs:null,
          assertCurrent:async(actual,input)=>actual.session===session&&inputs.includes(input)&&input.validUntil>Date.now()&&await check(session)};
        const store:PolicyStore={transaction:(tenant,policyId,work)=>{
          if(tenant!==tenantId||policyId!==identity.policyId)throw unavailable();return this.policies.inSession(tenant,policyId,session,work);
        }};
        const healthProofs=native&&this.native?await this.native.healthProofsFor(native):new Map();
        const current=new ResponsePolicyService(store,authority,native?{current:async request=>native.coverage.get(request.fact.id)??healthProofs.get(request.fact.id)}:undefined,{current:async request=>native&&this.native?
          this.native.currentCheckpoint(native,request):request.tenantId===tenantId&&request.registryId===receipt.registryId&&
          request.ruleId===milestone.ruleId&&request.episodeId===milestone.episodeId?milestone.checkpoint:null});
        const writes=new Map<string,{kind:string;key:string;afterHash:string}>();
        for(const entry of entries){if(ruleEpisodeHash(entry.data?.identity)!==ruleEpisodeHash(identity))continue;
          for(const write of entry.data.writes??[])if(write.kind==='actionable')writes.set(write.key,write);}
        for(const write of writes.values()){
          const fact=ActionableFactSchema.parse(await policyTx.get('actionable',write.key));
          // Resolution has its own closure proof and is validated against its parent below.
          if(fact.kind==='reminder'||fact.kind==='resolution')continue;
          const origin=await policyTx.get<any>('i4.policy-actionable-origin',fact.id);
          if(!origin?.identity||!origin?.source)throw unavailable();
          if(native&&origin.identity.causalActionId!==identity.causalActionId){
            // One physical stage has one origin. The same evaluator transaction is
            // journalled by every real contributing SOURCE; its full origin is
            // checked in that original's reconstruction, never rewritten here.
            const contributors=this.native!.originalsForCut(native);
            if(!contributors.some(item=>ruleEpisodeHash(item.identity)===ruleEpisodeHash(origin?.identity)&&ruleEpisodeHash(item.source)===ruleEpisodeHash(origin?.source)))throw unavailable();
            continue;
          }
          const joined=await this.rows.findOne({tenantId,policyId:source.policyId,kind:'i4.configured-effect-pending',key:source.key}).session(session).lean().exec();
          if(fact.kind!=='stage'||fact.tenantId!==tenantId||fact.policyId!==identity.policyId||fact.caseId!==result.caseId||fact.policyRevision!==result.policyRevision||
            policyHash(fact)!==write.afterHash||origin?.version!==1||origin.parentId!==fact.id||origin.parentHash!==ruleEpisodeHash(fact)||
            ruleEpisodeHash(origin.identity)!==ruleEpisodeHash(identity)||ruleEpisodeHash(origin.source)!==ruleEpisodeHash(source)||
            origin.sourceCompletionHash!==ruleEpisodeHash(completion)||origin.snapshotHash!==ruleEpisodeHash(snapshot)||origin.joinHash!==ruleEpisodeHash(joined?.data)||
            (resolution?.policyId===identity.policyId&&resolution.caseId===fact.caseId&&resolution.resolution?.parentActionableId===fact.id?
              now<resolution.occurredAt||now-resolution.occurredAt>policy.allowedLatenessMs||now<policy.effectiveFrom||
                policy.effectiveUntil!==undefined&&now>=policy.effectiveUntil||!await resolutionCurrentInSession(policyTx,resolution,this.connection):
              ruleEpisodeHash(await current.currentActionable(tenantId,identity.policyId,fact.id,now))!==ruleEpisodeHash(fact)||
                !!native&&!await this.nativeStageCurrent(policyTx,policy,fact,native)))throw unavailable();
          allStages.push({id:fact.id,actionable:fact});
          if(result.writes.some(original=>original.kind==='actionable'&&original.key===write.key))originalStages.push({id:fact.id,actionable:fact});
        }
        if(trigger.kind==='scheduled_transition'){
          for(const ref of head.references.filter(ref=>ref.kind==='i3_actionable'&&ref.policyId===identity.policyId)){
            if(resolution&&resolution.id===ref.id){const parent=allStages.find(reason=>reason.id===resolution!.resolution?.parentActionableId);
              if(!parent||!('actionable' in parent)||resolution.caseId!==result.caseId||resolution.policyRevision!==result.policyRevision||
                `policy-resolution:${policyHash([tenantId,resolution.id])}`!==trigger.causalActionId||trigger.transitionId!==trigger.causalActionId||
                !await resolutionCurrentInSession(policyTx,resolution,this.connection))throw unavailable();continue;}
            const selected=allStages.find(reason=>reason.id===ref.id);
            if(!selected||!('actionable' in selected)||selected.actionable.kind!=='stage'||ref.hash!==ruleEpisodeHash(selected.actionable)||
              `policy-stage:${ruleEpisodeHash([tenantId,selected.id])}`!==trigger.causalActionId||trigger.transitionId!==trigger.causalActionId||
              result.writes.some(write=>write.kind==='actionable'&&write.key===selected.id))throw unavailable();
          }
        }
        if(trigger.kind==='reminder'){
          const selected=head.references.filter(ref=>ref.kind==='i3_actionable'&&ref.policyId===identity.policyId);
          for(const ref of selected){
            const reminder=ActionableFactSchema.parse(await policyTx.get('actionable',ref.id));
            const parentId=`response-occurrence:${policyHash([reminder.caseId,reminder.stageId,null])}`;
            const parent=allStages.find(reason=>reason.id===parentId);
            const transitionId=`policy-reminder:${ruleEpisodeHash([tenantId,reminder.id])}`;
            const state=await policyTx.get<any>('case',reminder.caseId);
            if(reminder.kind!=='reminder'||reminder.tenantId!==tenantId||reminder.policyId!==identity.policyId||reminder.policyRevision!==result.policyRevision||
              !parent||!('actionable' in parent)||reminder.caseId!==result.caseId||
              transitionId!==trigger.causalActionId||transitionId!==trigger.transitionId||ref.hash!==ruleEpisodeHash(reminder)||
              !await policyActionableLineageInSession(policyTx,parent.actionable,reminder)||!sameSet(reminder.incidentIds,parent.actionable.incidentIds)||
              !sameSet(reminder.registryIds,parent.actionable.registryIds)||!sameSet(reminder.routeRefs,parent.actionable.routeRefs)||
              state?.stages?.[reminder.stageId]?.lastReminderAt!==reminder.occurredAt||
              (state?.acknowledged&&policy.acknowledgement==='stop_reminders')||
              ruleEpisodeHash(await current.currentActionable(tenantId,identity.policyId,reminder.id,now))!==ruleEpisodeHash(reminder))throw unavailable();
          }
        }
      });
    }
    const origins=await this.rows.find({tenantId,kind:'i4.policy-actionable-origin','data.identity.causalActionId':source.causalActionId}).limit(65).session(session).lean().exec();
    if(!sameSet(origins.map(row=>[row.policyId,row.key]),allStages.map(reason=>[('actionable' in reason?reason.actionable.policyId:''),reason.id])))throw unavailable();
    const reasons:NotificationReason[]=[];
    for(const ref of completion.references){
      if(ref.kind!=='source_actionable')throw unavailable();
      const fact=await this.source.readCurrentInSession(session,ref);
      if(!fact||fact.tenantId!==tenantId||fact.registryId!==receipt.registryId||fact.causalActionId!==source.causalActionId||
        (trigger.kind==='source_event'&&fact.eventId!==trigger.triggerEventId))throw unavailable();
      if(trigger.kind==='source_event')reasons.push({id:fact.id,sourceActionable:fact});
    }
    if(trigger.kind==='source_event')reasons.push(...originalStages);
    else for(const ref of head.references){
      if(ref.kind!=='i3_actionable'||ref.tenantId!==tenantId||!checkedPolicyIds.has(ref.policyId))throw unavailable();
      const row=await this.rows.findOne({tenantId,policyId:ref.policyId,kind:'actionable',key:ref.id}).session(session).lean().exec();
      reasons.push({id:ref.id,actionable:ActionableFactSchema.parse(row?.data)});
    }
    if(!reasons.length||!sameSet(head.references,reasons.map(reason=>actionableReference('actionable' in reason?reason.actionable:reason.sourceActionable))))throw unavailable();
    const nativeHeads=[...Object.values(nativeSets??{}).flatMap(set=>set.currentHeads),...v2Heads];
    const identity=(head:PreparedNativePolicyEvidenceSet['currentHeads'][number])=>ruleEpisodeHash([head.tenantId,head.registryId,head.ruleId,head.episodeId,head.streamGeneration]);
    const headsByIdentity=new Map<string,PreparedNativePolicyEvidenceSet['currentHeads'][number]>();
    for(const head of nativeHeads){const key=identity(head),previous=headsByIdentity.get(key);if(previous&&ruleEpisodeHash(previous)!==ruleEpisodeHash(head))throw unavailable();headsByIdentity.set(key,head);}
    const heads=nativeHeads.length||v2Cuts.length||nativeSets&&Object.keys(nativeSets).length?[...headsByIdentity.values()]:
      [{tenantId,registryId:receipt.registryId,ruleId:milestone.ruleId,episodeId:milestone.episodeId,streamGeneration:milestone.streamGeneration,
      decisionThrough:milestone.checkpoint.decisionThrough,checkpointId:milestone.checkpoint.checkpointId,checkpointHash:milestone.checkpoint.payloadHash}];
    const immutableCuts=[...new Map([...Object.values(nativeSets??{}).flatMap(set=>set.closedCuts),...v2Cuts].map(cut=>[ruleEpisodeHash(cut),cut])).values()];
    const healthBindings=nativeSets&&this.native?(await Promise.all(Object.entries(nativeSets).map(async([policyId,set])=>{
      const lineage=this.native!.ledgerLineageProofsFor(set);
      return {policyId,inputs:[...this.native!.healthInputsFor(set),...this.native!.visitInputsFor(set)].map(input=>policyHash(input.fact)).sort(),
        proofs:[...await this.native!.healthProofsFor(set)].map(([id,proof])=>[id,policyHash(proof)]).sort(),
        ...(lineage.size?{ledgerLineage:[...lineage].map(([id,proof])=>[id,policyHash(proof)]).sort()}:{} )};
    }))).sort((a,b)=>a.policyId.localeCompare(b.policyId)):[];
    const hashes={sourceCompletionHash:ruleEpisodeHash(completion),candidateSetHash:ruleEpisodeHash(snapshot),
      progressSetHash:healthBindings.some(value=>value.inputs.length)?ruleEpisodeHash({results:verifiedResults,entries:entries.map(row=>row.data),healthBindings}):ruleEpisodeHash({results:verifiedResults,entries:entries.map(row=>row.data)}),
      actionableSetHash:ruleEpisodeHash([...new Set(canonicalSet([...allStages,...reasons]))])};
    const ownerRef=`i4-configured-cut:${ruleEpisodeHash([trigger,hashes])}`;
    const cut=ClosedOccurrenceSchema.parse({version:1,trigger,authorityRef:ownerRef,validUntil:Math.min(v2Until,nativeSets?Number.MAX_SAFE_INTEGER:evidence.clockProof!.validUntil,
      ...Object.values(nativeSets??{}).map(set=>set.validUntil),Math.max(now,Date.now())+5000),
      reasonCut:{ownerRef,version:1,through:completion.sourceRevision,expectedCount:reasons.length,reasonDigest:reasonDigest(reasons)},reasons});
    return {...hashes,heads,immutableCuts,cut};
  }
}
