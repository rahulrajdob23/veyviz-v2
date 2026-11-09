import {ServiceUnavailableException} from '@nestjs/common';
import {z} from 'zod';
import type {ClientSession,Connection,Model} from 'mongoose';
import {RuleMilestoneReceiptV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {ConfiguredActionReceiptSchema} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {policyHash,policyWithdrawalCutoff,type CaseState,type Head,type PolicyTransaction} from '../response-policy/response-policy.contract';
import {ResponsePolicySchema} from '@veyviz/contracts/dist/response-policy-v2';
import {isV2NativeNoEffectShape} from '../response-policy/response-policy-v2-native-shape';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ActionableFactSchema} from './notification-decisions.contract';
import {PolicyCandidateSnapshotSchema,snapshotPolicyCandidatesInSession,type PolicyCandidateSnapshot} from './source-owner/notification-policy-manifest';
import {SOURCE_COMPLETION_KIND,SourceProducerCompletionSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';

const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/);
export const V2UnrelatedSourceTraceSchema=z.object({schemaVersion:z.literal('responsePolicyV2'),kind:z.literal('unrelated_source'),
  tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),policyHash:hash,registryId:ref,
  sourceRuleId:ref,selectorRuleId:ref,milestoneId:ref,milestoneHash:hash}).strict();
export const PolicyProgressIdentitySchema=z.object({tenantId:ref,registryId:ref,causalActionId:ref,policyId:ref,
  actionId:ref,receiptHash:hash,decisionId:ref,decisionHash:hash,milestoneId:ref,milestoneHash:hash}).strict();
export type PolicyProgressIdentity=z.infer<typeof PolicyProgressIdentitySchema>;
const closureEdgeBody=z.object({version:z.literal(1),tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),caseId:ref,
  identity:PolicyProgressIdentitySchema,resolutionId:ref,resolutionHash:hash,closureHash:hash,parentId:ref,parentHash:hash,
  originHash:hash,sourceCompletionHash:hash,beforeVersion:z.number().int().positive().safe(),afterVersion:z.number().int().positive().safe(),
  beforeCaseHash:hash,afterCaseHash:hash,beforeCaseSetHash:hash,afterCaseSetHash:hash}).strict();
export const ResolutionProgressEdgeSchema=closureEdgeBody.extend({edgeHash:hash}).strict();

const writeSchema=z.object({kind:z.enum(['case','trace','actionable']),key:ref,beforeHash:hash,afterHash:hash}).strict();
const entryBody=z.object({version:z.literal(1),identity:PolicyProgressIdentitySchema,sequence:z.number().int().positive().max(1000),
  originalSnapshotHash:hash,beforeSnapshotHash:hash,afterSnapshotHash:hash,previousEntryHash:hash,
  policyRevision:z.number().int().positive(),caseId:ref.nullable(),receipt:RuleMilestoneReceiptV1Schema,
  writes:z.array(writeSchema).max(512),disposition:z.enum(['evaluated','held','not_applicable']),
  observedBeforeSnapshot:PolicyCandidateSnapshotSchema.optional(),continuityFromSnapshot:PolicyCandidateSnapshotSchema.optional(),
  caseContinuation:z.object({caseId:ref,policyRevision:z.number().int().positive().safe(),beforeVersion:z.number().int().positive().safe().nullable(),
    afterVersion:z.number().int().positive().safe(),beforeCaseSetHash:hash,afterCaseSetHash:hash}).strict().optional()}).strict();
const entrySchema=entryBody.extend({entryHash:hash}).strict();
const headSchema=z.object({version:z.literal(1),identityHash:hash,originalSnapshotHash:hash,
  sequence:z.number().int().positive().max(1000),lastEntryHash:hash,snapshot:PolicyCandidateSnapshotSchema}).strict();
const chainIdentity=(i:PolicyProgressIdentity)=>policyHash([i.tenantId,i.registryId,i.causalActionId,i.actionId,i.receiptHash]);
const resultKey=(i:PolicyProgressIdentity)=>policyHash(i);
type ManifestDiagnosticReason='head_schema'|'chain_identity'|'original_snapshot'|'current_snapshot';
const unavailable=(reason?:ManifestDiagnosticReason)=>{const error=new ServiceUnavailableException('prepared_policy_progress_unavailable');
  if(reason)Object.defineProperty(error,'progressDiagnosticReason',{value:reason,enumerable:false});return error;};

type TrackedChange={kind:'case'|'trace'|'actionable';key:string;beforeHash:string;afterHash:string;data:unknown;beforeData:unknown};
type PredicateContinuationAuthorization=(input:{tx:PolicyTransaction;identity:PolicyProgressIdentity;beforeCase:CaseState;afterCase:CaseState})=>Promise<boolean>;
type PendingContinuation={identityHash:string;policyId:string;originalHash:string;before:PolicyCandidateSnapshot;tx:PolicyTransaction;
  changes:Map<string,TrackedChange>;authorize:PredicateContinuationAuthorization};

/** Attributes evaluator writes; this journal never seals a notification reason cut. */
export class ConfiguredPolicyProgress{
  private readonly rows:Model<ResponsePolicyRecord>;
  private readonly pending=new WeakMap<ClientSession,PendingContinuation[]>();
  constructor(private readonly connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private scope(i:PolicyProgressIdentity){return {tenantId:i.tenantId,policyId:sourceControlPolicyId(i.tenantId)};}
  async assertManifest(tx:Pick<PolicyTransaction,'session'>,raw:PolicyProgressIdentity,rawOriginal:PolicyCandidateSnapshot){
    const i=PolicyProgressIdentitySchema.parse(raw),original=PolicyCandidateSnapshotSchema.parse(rawOriginal);
    if(!tx.session?.inTransaction()||original.tenantId!==i.tenantId||original.registryId!==i.registryId||original.causalActionId!==i.causalActionId||
      ![...original.candidates,...original.pinnedCases].some(value=>value.policyId===i.policyId))throw unavailable();
    const scope=this.scope(i),originalHash=policyHash(original);
    const row=await this.rows.findOne({...scope,kind:'i4.policy-progress-head',key:i.causalActionId}).session(tx.session).lean().exec();
    const current=await snapshotPolicyCandidatesInSession(this.rows,tx.session,i.tenantId,i.registryId,i.causalActionId);
    if(!row){if(policyHash(current)!==originalHash)throw new ServiceUnavailableException('prepared_policy_manifest_changed');return current;}
    const parsed=headSchema.safeParse(row.data);
    if(!parsed.success)throw unavailable('head_schema');
    if(parsed.data.identityHash!==chainIdentity(i))throw unavailable('chain_identity');
    if(parsed.data.originalSnapshotHash!==originalHash)throw unavailable('original_snapshot');
    let verifiedCurrent=current;
    if(!await this.currentSnapshot(tx,i,parsed.data.snapshot,current)){
      const pending=await this.pendingSnapshot(tx,i,originalHash,parsed.data.snapshot,current);
      if(!pending)throw unavailable('current_snapshot');verifiedCurrent=pending;
    }
    const entries=await this.rows.find({...scope,kind:'i4.policy-progress-entry','data.identity.causalActionId':i.causalActionId})
      .sort({'data.sequence':1}).limit(1001).session(tx.session).lean().exec();
    if(entries.length!==parsed.data.sequence)throw unavailable();
    let previous=originalHash,before=originalHash;
    for(let index=0;index<entries.length;index++){
      const result=entrySchema.safeParse(entries[index].data);if(!result.success)throw unavailable();
      const {entryHash,...body}=result.data;
      if(body.observedBeforeSnapshot||body.continuityFromSnapshot){
        if(!body.observedBeforeSnapshot||!body.continuityFromSnapshot||!body.caseContinuation||policyHash(body.continuityFromSnapshot)!==body.beforeSnapshotHash||
          body.observedBeforeSnapshot.caseHash!==body.caseContinuation.beforeCaseSetHash||[body.observedBeforeSnapshot,body.continuityFromSnapshot].some(snapshot=>
            snapshot.tenantId!==i.tenantId||snapshot.causalActionId!==i.causalActionId||snapshot.registryId!==i.registryId))throw unavailable();
      }
      if(body.sequence!==index+1||body.originalSnapshotHash!==originalHash||body.previousEntryHash!==previous||
        body.beforeSnapshotHash!==before||chainIdentity(body.identity)!==chainIdentity(i)||policyHash(body)!==entryHash||
        ![...original.candidates,...original.pinnedCases].some(value=>value.policyId===body.identity.policyId))throw unavailable();
      previous=entryHash;before=body.afterSnapshotHash;
    }
    if(previous!==parsed.data.lastEntryHash||before!==policyHash(parsed.data.snapshot))throw unavailable();
    if(entries.some(row=>row.data?.observedBeforeSnapshot)&&!await this.currentSnapshot(tx,i,parsed.data.snapshot,verifiedCurrent,true))throw unavailable();
    return current;
  }
  private async pendingSnapshot(tx:Pick<PolicyTransaction,'session'>,i:PolicyProgressIdentity,originalHash:string,retained:PolicyCandidateSnapshot,current:PolicyCandidateSnapshot){
    const session=tx.session;if(!session?.inTransaction())return null;
    const candidates=(this.pending.get(session)??[]).filter(frame=>frame.identityHash===chainIdentity(i)&&frame.policyId===i.policyId&&frame.originalHash===originalHash);
    if(candidates.length!==1)return null;const frame=candidates[0],before=frame.before;
    if(!await this.currentSnapshot(tx,i,retained,before)||policyHash({...before,caseHash:current.caseHash})!==policyHash(current))return null;
    const writes=[...frame.changes.values()].filter(value=>value.kind==='case'&&value.beforeHash!==value.afterHash);
    if(writes.length!==1)return null;const write=writes[0],prior=write.beforeData as CaseState|null,after=write.data as CaseState|null;
    if(!prior||!after||prior.id!==write.key||after.id!==write.key||prior.tenantId!==i.tenantId||after.tenantId!==i.tenantId||
      prior.policyId!==i.policyId||after.policyId!==i.policyId||prior.revision!==after.revision||policyHash(prior)!==write.beforeHash||policyHash(after)!==write.afterHash||
      policyHash(await frame.tx.get('case',write.key))!==write.afterHash)return null;
    if(after.version===prior.version+1){const trace=[...frame.changes.values()].filter(value=>value.kind==='trace'&&value.beforeHash!==value.afterHash);
      if(trace.length!==1||trace[0].key!==`${after.id}:${after.version}`||policyHash(await frame.tx.get('trace',trace[0].key))!==trace[0].afterHash)return null;
    }else if(after.version!==prior.version)return null;
    const rows=await this.rows.find({tenantId:i.tenantId,kind:'case'}).sort({policyId:1,key:1}).limit(1001).session(session).lean().exec();
    if(rows.length>1000||rows.filter(row=>row.policyId===i.policyId&&row.key===write.key).length!==1||
      policyHash(rows.map(row=>[row.policyId,row.key,row.data]))!==current.caseHash)return null;
    const rewound=rows.map(row=>[row.policyId,row.key,row.policyId===i.policyId&&row.key===write.key?prior:row.data]);
    if(policyHash(rewound)!==before.caseHash||!await frame.authorize({tx:frame.tx,identity:i,beforeCase:prior,afterCase:after}))return null;
    return before;
  }
  /** Only owner-recorded evaluator writes can bridge the mutable case portion.
   * Catalog/candidate identity remains exact; old entries have no such capability. */
  private async currentSnapshot(tx:Pick<PolicyTransaction,'session'>,i:PolicyProgressIdentity,retained:PolicyCandidateSnapshot,current:PolicyCandidateSnapshot,validateRetainedGaps=false){
    if(!validateRetainedGaps&&policyHash(retained)===policyHash(current))return true;
    if(policyHash({...retained,caseHash:current.caseHash,pinnedCases:current.pinnedCases})!==policyHash(current))return false;
    const rows=await this.rows.find({...this.scope(i),kind:'i4.policy-progress-entry','data.caseContinuation':{$exists:true}})
      .limit(1001).session(tx.session!).lean().exec();
    if(rows.length>1000)return false;
    type BridgeEdge={beforeCaseSetHash:string;afterCaseSetHash:string;policyId:string;caseId:string;policyRevision:number};
    const edges=new Map<string,BridgeEdge[]>(),validatedSources=new Set<string>(),validatedChains=new Map<string,number>(),validatedIdentities=new Map<string,string>();
    const gaps:Array<{before:PolicyCandidateSnapshot;after:PolicyCandidateSnapshot}>=[],capturedSnapshots=new Map<string,PolicyCandidateSnapshot>();
    for(const row of rows){
      const parsed=entrySchema.safeParse(row.data);if(!parsed.success)return false;
      const {entryHash,...body}=parsed.data,edge=body.caseContinuation!;
      if(body.identity.tenantId!==i.tenantId||policyHash(body)!==entryHash||body.caseId!==edge.caseId||body.policyRevision!==edge.policyRevision||
        edge.afterVersion!==(edge.beforeVersion??0)+1||body.writes.filter(write=>write.kind==='case'&&write.key===edge.caseId).length!==1||
        body.writes.filter(write=>write.kind==='trace'&&write.key===`${edge.caseId}:${edge.afterVersion}`).length!==1)return false;
      const captured=capturedSnapshots.get(body.identity.causalActionId),original=captured?null:await this.rows.findOne({...this.scope(i),kind:'i4.policy-candidates',key:body.identity.causalActionId}).session(tx.session!).lean().exec();
      const snapshot=PolicyCandidateSnapshotSchema.safeParse(captured??original?.data);
      if(!snapshot.success||snapshot.data.tenantId!==i.tenantId||snapshot.data.registryId!==body.identity.registryId||
        snapshot.data.causalActionId!==body.identity.causalActionId||policyHash(snapshot.data)!==body.originalSnapshotHash||
        ![...snapshot.data.candidates,...snapshot.data.pinnedCases].some(item=>item.policyId===body.identity.policyId&&item.revision===edge.policyRevision))return false;
      capturedSnapshots.set(body.identity.causalActionId,snapshot.data);
      const identity=body.identity,intakePolicy=`i4-configured-intake:${policyHash([i.tenantId,identity.registryId,identity.actionId])}`;
      const provenance=policyHash({...identity,policyId:''});
      if(!validatedSources.has(provenance)){
      const intake=await this.rows.findOne({tenantId:i.tenantId,policyId:intakePolicy,kind:'i4.configured-action-intake',key:'receipt'}).session(tx.session!).lean().exec();
      const receipt=ConfiguredActionReceiptSchema.safeParse(intake?.data?.receipt);
      const completionRow=await this.rows.findOne({...this.scope(i),kind:SOURCE_COMPLETION_KIND,key:identity.causalActionId}).session(tx.session!).lean().exec();
      const completion=SourceProducerCompletionSchema.safeParse(completionRow?.data);
      const decision=await this.rows.findOne({tenantId:i.tenantId,policyId:intakePolicy,kind:'i4.configured-policy-decision',key:policyHash([identity.decisionId,identity.causalActionId])}).session(tx.session!).lean().exec();
      if(!receipt.success||!completion.success||receipt.data.tenantId!==i.tenantId||receipt.data.registryId!==identity.registryId||
        receipt.data.actionId!==identity.actionId||receipt.data.receiptHash!==identity.receiptHash||completion.data.tenantId!==i.tenantId||completion.data.causalActionId!==identity.causalActionId||
        !receipt.data.completions.some(value=>value.decisionId===identity.decisionId&&value.decisionHash===identity.decisionHash&&value.result==='true')||
        decision?.data?.actionId!==identity.actionId||decision.data.receiptHash!==identity.receiptHash||decision.data.causalActionId!==identity.causalActionId||decision.data.result!=='true')return false;
      const joins=await this.rows.find({tenantId:i.tenantId,kind:'i4.configured-effect-pending','data.status':'joined',
        'data.join.sourceCausalActionId':identity.causalActionId,'data.join.actionId':identity.actionId,'data.join.receiptHash':identity.receiptHash,
        'data.candidate.decisionId':identity.decisionId}).limit(2).session(tx.session!).lean().exec();
      if(joins.length!==1||joins[0].data.join.sourceCompletionHash!==ruleEpisodeHash(completion.data))return false;
      validatedSources.add(provenance);}
      const checked=validatedChains.get(identity.causalActionId);
      if(checked!==undefined){if(body.sequence>checked)return false;}
      else{
      const head=await this.rows.findOne({...this.scope(i),kind:'i4.policy-progress-head',key:body.identity.causalActionId}).session(tx.session!).lean().exec();
      const parsedHead=headSchema.safeParse(head?.data);
      if(!parsedHead.success||parsedHead.data.identityHash!==chainIdentity(body.identity)||parsedHead.data.originalSnapshotHash!==body.originalSnapshotHash||body.sequence>parsedHead.data.sequence)return false;
      // Validate the entire retained original chain, not just a syntactically valid edge.
      const chain=await this.rows.find({...this.scope(i),kind:'i4.policy-progress-entry','data.identity.causalActionId':body.identity.causalActionId})
        .sort({'data.sequence':1}).limit(1001).session(tx.session!).lean().exec();
      if(chain.length!==parsedHead.data.sequence)return false;
      let previous=body.originalSnapshotHash,before=previous;
      for(let n=0;n<chain.length;n++){const item=entrySchema.safeParse(chain[n].data);if(!item.success)return false;
        const {entryHash:next,...value}=item.data;
        if(value.sequence!==n+1||chainIdentity(value.identity)!==chainIdentity(body.identity)||value.originalSnapshotHash!==body.originalSnapshotHash||
          value.previousEntryHash!==previous||value.beforeSnapshotHash!==before||policyHash(value)!==next)return false;
        if(value.observedBeforeSnapshot||value.continuityFromSnapshot){
          const from=value.continuityFromSnapshot,to=value.observedBeforeSnapshot;
          if(!from||!to||!value.caseContinuation||policyHash(from)!==value.beforeSnapshotHash||to.caseHash!==value.caseContinuation.beforeCaseSetHash||
            [from,to].some(snapshot=>snapshot.tenantId!==value.identity.tenantId||snapshot.registryId!==value.identity.registryId||snapshot.causalActionId!==value.identity.causalActionId))return false;
          gaps.push({before:from,after:to});
        }
        previous=next;before=value.afterSnapshotHash;
      }
      if(previous!==parsedHead.data.lastEntryHash||before!==policyHash(parsedHead.data.snapshot))return false;
      validatedChains.set(identity.causalActionId,parsedHead.data.sequence);validatedIdentities.set(identity.causalActionId,chainIdentity(identity));}
      if(edge.beforeCaseSetHash!==edge.afterCaseSetHash)edges.set(edge.beforeCaseSetHash,[...(edges.get(edge.beforeCaseSetHash)??[]),
        {beforeCaseSetHash:edge.beforeCaseSetHash,afterCaseSetHash:edge.afterCaseSetHash,policyId:body.identity.policyId,caseId:edge.caseId,policyRevision:edge.policyRevision}]);
    }
    // Human and verified Ledger closures have authentic audit, not an evaluator trace.
    // Their owner writes this immutable edge atomically with the resolution proof.
    const closureRows=await this.rows.find({tenantId:i.tenantId,kind:'i4.resolution-progress-edge'}).limit(1001).session(tx.session!).lean().exec();
    if(closureRows.length>1000)return false;
    const {resolutionCurrentInSession}=await import('./policy-resolution-capture');
    const policyStore=new MongoResponsePolicyStore(this.connection);
    for(const row of closureRows){
      const parsed=ResolutionProgressEdgeSchema.safeParse(row.data);if(!parsed.success)continue;
      const {edgeHash,...edge}=parsed.data;
      if(policyHash(edge)!==edgeHash||row.tenantId!==edge.tenantId||row.policyId!==edge.policyId||row.key!==edge.resolutionId||
        edge.tenantId!==i.tenantId||edge.identity.tenantId!==edge.tenantId||edge.identity.policyId!==edge.policyId||
        edge.afterVersion!==edge.beforeVersion+1||!validatedChains.has(edge.identity.causalActionId)||
        validatedIdentities.get(edge.identity.causalActionId)!==chainIdentity(edge.identity))continue;
      const factRow=await this.rows.findOne({tenantId:edge.tenantId,policyId:edge.policyId,kind:'actionable',key:edge.resolutionId}).session(tx.session!).lean().exec();
      const fact=ActionableFactSchema.safeParse(factRow?.data);if(!fact.success||fact.data.kind!=='resolution'||!fact.data.resolution||fact.data.resolution.closureKind==='automatic'||
        policyHash(fact.data)!==edge.resolutionHash||fact.data.caseId!==edge.caseId||fact.data.policyRevision!==edge.policyRevision||
        fact.data.resolution.beforeCaseVersion!==edge.beforeVersion||fact.data.resolution.caseVersion!==edge.afterVersion||
        fact.data.resolution.resultCaseHash!==edge.afterCaseHash||fact.data.resolution.closureHash!==edge.closureHash||
        fact.data.resolution.parentActionableId!==edge.parentId||fact.data.resolution.parentActionableHash!==edge.parentHash)continue;
      const closure=await this.rows.findOne({tenantId:edge.tenantId,policyId:edge.policyId,kind:'i4.resolution-closure',key:edge.resolutionId}).session(tx.session!).lean().exec();
      const origin=await this.rows.findOne({tenantId:edge.tenantId,policyId:edge.policyId,kind:'i4.policy-actionable-origin',key:edge.parentId}).session(tx.session!).lean().exec();
      const completion=await this.rows.findOne({tenantId:edge.tenantId,policyId:sourceControlPolicyId(edge.tenantId),kind:SOURCE_COMPLETION_KIND,key:edge.identity.causalActionId}).session(tx.session!).lean().exec();
      const source=SourceProducerCompletionSchema.safeParse(completion?.data);
      if(!closure?.data||!origin?.data||!origin.data.identity||policyHash(closure.data)!==edge.closureHash||closure.data.beforeCaseHash!==edge.beforeCaseHash||closure.data.resultCaseHash!==edge.afterCaseHash||
        closure.data.beforeCaseSetHash!==edge.beforeCaseSetHash||closure.data.afterCaseSetHash!==edge.afterCaseSetHash||
        policyHash(origin.data)!==edge.originHash||policyHash(origin.data.identity)!==policyHash(edge.identity)||
        !source.success||policyHash(source.data)!==edge.sourceCompletionHash||source.data.causalActionId!==edge.identity.causalActionId)continue;
      const valid=await policyStore.inSession(edge.tenantId,edge.policyId,tx.session!,inner=>resolutionCurrentInSession(inner,fact.data,this.connection));
      if(!valid)continue;
      if(edge.beforeCaseSetHash!==edge.afterCaseSetHash)edges.set(edge.beforeCaseSetHash,[...(edges.get(edge.beforeCaseSetHash)??[]),
        {beforeCaseSetHash:edge.beforeCaseSetHash,afterCaseSetHash:edge.afterCaseSetHash,policyId:edge.policyId,caseId:edge.caseId,policyRevision:edge.policyRevision}]);
    }
    const bridge=(retained:PolicyCandidateSnapshot,current:PolicyCandidateSnapshot)=>{
    if(policyHash({...retained,caseHash:current.caseHash,pinnedCases:current.pinnedCases})!==policyHash(current))return false;
    const changed=new Set<string>();let cursor=retained.caseHash;const seen=new Set<string>();
    while(cursor!==current.caseHash){
      if(seen.has(cursor)||seen.size>=1000)return false;seen.add(cursor);
      const next=edges.get(cursor);if(!next?.length||new Set(next.map(item=>item.afterCaseSetHash)).size!==1)return false;
      for(const item of next)changed.add(policyHash([item.policyId,item.caseId,item.policyRevision]));
      cursor=next[0].afterCaseSetHash;
    }
    // A changed pinned membership is allowed only for the exact owner-written case.
    for(const item of [...retained.pinnedCases,...current.pinnedCases]){
      const oldCase=retained.pinnedCases.find(value=>value.policyId===item.policyId&&value.caseId===item.caseId),newCase=current.pinnedCases.find(value=>value.policyId===item.policyId&&value.caseId===item.caseId);
      if(oldCase&&newCase&&policyHash(oldCase)!==policyHash(newCase))return false;
      const inOld=retained.pinnedCases.some(value=>policyHash(value)===policyHash(item)),inNew=current.pinnedCases.some(value=>policyHash(value)===policyHash(item));
      if(inOld!==inNew&&!changed.has(policyHash([item.policyId,item.caseId,item.revision])))return false;
    }
    return true;};
    return gaps.every(gap=>bridge(gap.before,gap.after))&&bridge(retained,current);
  }
  async resultInSession(tx:Pick<PolicyTransaction,'session'>,raw:PolicyProgressIdentity,original:PolicyCandidateSnapshot){
    const i=PolicyProgressIdentitySchema.parse(raw);
    await this.assertManifest(tx,i,original);
    const scope=this.scope(i);
    const row=await this.rows.findOne({...scope,kind:'i4.policy-progress-result',key:resultKey(i)}).session(tx.session!).lean().exec();
    if(!row)return null;
    const parsed=entrySchema.safeParse(row.data);if(!parsed.success)throw unavailable();
    const {entryHash,...body}=parsed.data;
    const authoritative=await this.rows.findOne({...scope,kind:'i4.policy-progress-entry',key:`${i.causalActionId}:${body.sequence}`}).session(tx.session!).lean().exec();
    if(body.receipt.data.status!=='accepted'||policyHash(body.identity)!==policyHash(i)||policyHash(body)!==entryHash||
      policyHash(authoritative?.data)!==policyHash(parsed.data))throw unavailable();
    return parsed.data;
  }
  /** Recheck the exact just-committed native SOURCE entry, including a held result, in its transaction. */
  async nativeSourceEntryInSession(tx:PolicyTransaction,raw:PolicyProgressIdentity,original:PolicyCandidateSnapshot,receipt:unknown){
    const identity=PolicyProgressIdentitySchema.parse(raw),parsedReceipt=RuleMilestoneReceiptV1Schema.parse(receipt);
    if(!tx.session?.inTransaction()||parsedReceipt.data.milestoneId!==identity.milestoneId||parsedReceipt.data.payloadHash!==identity.milestoneHash)throw unavailable();
    await this.assertManifest(tx,identity,original);
    const rows=await this.rows.find({...this.scope(identity),kind:'i4.policy-progress-entry','data.identity.causalActionId':identity.causalActionId,
      'data.identity.policyId':identity.policyId,'data.identity.milestoneId':identity.milestoneId,'data.receipt.data.status':parsedReceipt.data.status})
      .limit(2).session(tx.session).lean().exec();
    if(rows.length!==1)throw unavailable();const entry=entrySchema.parse(rows[0].data),{entryHash,...body}=entry;
    if(rows[0].key!==`${identity.causalActionId}:${entry.sequence}`||policyHash(body)!==entryHash||policyHash(entry.identity)!==policyHash(identity)||
      entry.originalSnapshotHash!==policyHash(original)||policyHash(entry.receipt)!==policyHash(parsedReceipt))throw unavailable();
    for(const write of entry.writes)if(policyHash(await tx.get(write.kind,write.key))!==write.afterHash)throw unavailable();
    return entry;
  }
  async run<T>(tx:PolicyTransaction,raw:PolicyProgressIdentity,original:PolicyCandidateSnapshot,callback:(wrapped:PolicyTransaction)=>Promise<T>):Promise<T>{
    return this.record(tx,raw,original,callback,false);
  }
  /** A timer extends its original evaluator chain; it never replaces the original result. */
  async continueTimer(tx:PolicyTransaction,identity:PolicyProgressIdentity,original:PolicyCandidateSnapshot,callback:(wrapped:PolicyTransaction)=>Promise<void>,authorize?:PredicateContinuationAuthorization){
    const result=await this.resultInSession(tx,identity,original);
    if(!result||result.receipt.data.status!=='accepted'||!result.caseId||
      !result.writes.some(write=>write.kind==='case'&&write.key===result.caseId)||!result.writes.some(write=>write.kind==='trace'))throw unavailable();
    return this.record(tx,identity,original,async wrapped=>{await callback(wrapped);return result.receipt;},true,authorize);
  }
  private async record<T>(tx:PolicyTransaction,raw:PolicyProgressIdentity,original:PolicyCandidateSnapshot,callback:(wrapped:PolicyTransaction)=>Promise<T>,continuation:boolean,authorize?:PredicateContinuationAuthorization):Promise<T>{
    const i=PolicyProgressIdentitySchema.parse(raw),before=await this.assertManifest(tx,i,original),session=tx.session!;
    const scope=this.scope(i),key=resultKey(i);
    const previous=await this.rows.findOne({...scope,kind:'i4.policy-progress-result',key}).session(session).lean().exec();
    const changes=new Map<string,TrackedChange>();
    const record=async(kind:string,key:string,data:unknown)=>{
      if(kind!=='case'&&kind!=='trace'&&kind!=='actionable')return;
      const identity=policyHash([kind,key]),old=changes.get(identity);
      const beforeData=old?old.beforeData:structuredClone(await tx.get(kind,key)),afterData=structuredClone(data);
      changes.set(identity,{kind,key,beforeHash:old?.beforeHash??policyHash(beforeData),afterHash:policyHash(afterData),data:afterData,beforeData});
    };
    const wrapped:PolicyTransaction={...tx,
      put:async(kind,key,data)=>{await record(kind,key,data);await tx.put(kind,key,data);},
      append:async(kind,key,data)=>{await record(kind,key,data);await tx.append(kind,key,data);}};
    const frames=this.pending.get(session)??[],frame=authorize?{identityHash:chainIdentity(i),policyId:i.policyId,originalHash:policyHash(original),before,tx:wrapped,changes,authorize}:undefined;
    if(frame){frames.push(frame);this.pending.set(session,frames);}
    let result:T;try{result=await callback(wrapped);}finally{if(frame){const index=frames.indexOf(frame);if(index>=0)frames.splice(index,1);if(!frames.length)this.pending.delete(session);}}
    const parsed=RuleMilestoneReceiptV1Schema.safeParse(result);
    if(!parsed.success||parsed.data.data.tenantId!==i.tenantId||parsed.data.data.registryId!==i.registryId||
      parsed.data.data.milestoneId!==i.milestoneId||parsed.data.data.payloadHash!==i.milestoneHash)throw unavailable();
    const after=await snapshotPolicyCandidatesInSession(this.rows,session,i.tenantId,i.registryId,i.causalActionId);
    if(before.catalogHash!==after.catalogHash||policyHash(before.candidates)!==policyHash(after.candidates))throw unavailable();
    const writes=[...changes.values()].filter(value=>value.beforeHash!==value.afterHash);
    for(const write of writes)if(policyHash(await tx.get(write.kind,write.key))!==write.afterHash)throw unavailable();
    // A replay must find its original atomic result; an accepted return alone cannot invent one.
    if(parsed.data.data.status==='duplicate'){
      const prior=await this.resultInSession(tx,i,original);
      if(!prior||writes.length||policyHash(before)!==policyHash(after))throw unavailable();
      return result;
    }
    if(previous&&!continuation)throw unavailable();
    const selectedHead=await tx.get<Head>('head','head');
    const caseWrites=writes.filter(value=>value.kind==='case');
    if(caseWrites.length>1)throw unavailable();
    const selected=caseWrites[0]?.data as CaseState|undefined;
    const priorCase=caseWrites[0]?.beforeData as CaseState|null|undefined;
    if(selected&&(!Number.isSafeInteger(selected.version)||selected.version!==(priorCase?.version??0)+1||priorCase&&
      (priorCase.id!==selected.id||priorCase.tenantId!==i.tenantId||priorCase.policyId!==i.policyId||priorCase.revision!==selected.revision)))throw unavailable();
    const trace=writes.filter(value=>value.kind==='trace'),unrelated=trace.length===1?V2UnrelatedSourceTraceSchema.safeParse(trace[0].data):null;
    const policyRevision=selected?.revision??(unrelated?.success?unrelated.data.policyRevision:selectedHead?.publishedRevision);
    if(!Number.isSafeInteger(policyRevision)||Number(policyRevision)<1)throw unavailable();
    if(selected&&(selected.tenantId!==i.tenantId||selected.policyId!==i.policyId||selected.id!==caseWrites[0].key))throw unavailable();
    const enrollment=[...original.candidates,...original.pinnedCases].filter(value=>value.policyId===i.policyId&&value.revision===policyRevision);
    if(!enrollment.length||selected&&original.pinnedCases.some(value=>value.policyId===i.policyId)&&
      !original.pinnedCases.some(value=>value.policyId===i.policyId&&value.caseId===selected.id&&value.revision===policyRevision))throw unavailable();
    const rawPolicy=await tx.get('revision',String(policyRevision)),policy=ResponsePolicySchema.safeParse(rawPolicy);
    if(!policy.success||policy.data.tenantId!==i.tenantId||policy.data.policyId!==i.policyId||policyHash(policy.data)!==enrollment[0].policyHash)throw unavailable();
    const v2Trace=z.object({schemaVersion:z.literal('responsePolicyV2'),at:z.number().int().nonnegative().safe(),
      reasons:z.array(z.object({stageId:ref,state:z.enum(['qualified','not_matched','unknown']),code:ref,factIds:z.array(ref)}).strict())}).strict();
    if(policy.data.schemaVersion==='responsePolicyV2'&&trace.some(value=>!v2Trace.safeParse(value.data).success&&!V2UnrelatedSourceTraceSchema.safeParse(value.data).success))throw unavailable();
    const reasons=trace.length===1?(trace[0].data as {reasons?:unknown}).reasons:undefined;
    const determinate=z.array(z.object({stageId:ref,state:z.enum(['qualified','not_matched']),code:ref,factIds:z.array(ref)})).safeParse(reasons);
    const pinnedForPolicy=original.pinnedCases.filter(value=>value.policyId===i.policyId);
    const unrelatedEvaluated=policy.data.schemaVersion==='responsePolicyV2'&&isV2NativeNoEffectShape(policy.data)&&unrelated?.success===true&&
      parsed.data.data.status==='accepted'&&!selected&&writes.length===1&&trace[0].key===`v2-unrelated:${policyHash([i.milestoneId,policyRevision])}`&&
      !!selectedHead?.enabled&&Number(policyRevision)>policyWithdrawalCutoff(selectedHead)&&pinnedForPolicy.length<=1&&
      (pinnedForPolicy.length===1?pinnedForPolicy[0].revision===policyRevision:
        original.candidates.some(value=>value.policyId===i.policyId&&value.revision===policyRevision&&value.policyHash===policyHash(policy.data)))&&
      unrelated.data.tenantId===i.tenantId&&unrelated.data.policyId===i.policyId&&unrelated.data.registryId===i.registryId&&
      unrelated.data.policyRevision===policyRevision&&unrelated.data.policyHash===policyHash(policy.data)&&unrelated.data.milestoneId===i.milestoneId&&
      unrelated.data.milestoneHash===i.milestoneHash&&unrelated.data.sourceRuleId===parsed.data.data.ruleId&&
      unrelated.data.selectorRuleId===policy.data.selectors[0].sourceId&&unrelated.data.sourceRuleId!==unrelated.data.selectorRuleId&&
      policy.data.selectors[0].registryIds.includes(i.registryId);
    const evaluated=parsed.data.data.status==='accepted'&&!!selected&&trace.length===1&&trace[0].key===`${selected.id}:${selected.version}`&&
      determinate.success&&determinate.data.length===policy.data.stages.length&&
      policy.data.stages.every(stage=>determinate.data.filter(reason=>reason.stageId===stage.id).length===1);
    const currentReasons=z.array(z.object({stageId:ref,state:z.enum(['qualified','not_matched','unknown']),code:ref,factIds:z.array(ref)})).safeParse(reasons);
    const attributedContinuation=parsed.data.data.status==='accepted'&&!!selected&&trace.length===1&&trace[0].key===`${selected.id}:${selected.version}`&&
      currentReasons.success&&currentReasons.data.length===policy.data.stages.length&&policy.data.stages.every(stage=>
        currentReasons.data.filter(reason=>reason.stageId===stage.id).length===1);
    if(continuation&&(!attributedContinuation||!previous||previous.data.caseId!==selected?.id||previous.data.policyRevision!==policyRevision||
      policyHash(previous.data.identity)!==policyHash(i)||policyHash(previous.data.receipt)!==policyHash(parsed.data)))throw unavailable();
    const headRow=await this.rows.findOne({...scope,kind:'i4.policy-progress-head',key:i.causalActionId}).session(session).lean().exec();
    const head=headRow?headSchema.parse(headRow.data):null;
    const sequence=(head?.sequence??0)+1;
    if(sequence>1000)throw new ServiceUnavailableException('prepared_policy_progress_bound_exceeded');
    const body=entryBody.parse({version:1,identity:i,sequence,originalSnapshotHash:policyHash(original),
      beforeSnapshotHash:head?policyHash(head.snapshot):policyHash(before),afterSnapshotHash:policyHash(after),previousEntryHash:head?.lastEntryHash??policyHash(original),
      ...(head&&policyHash(head.snapshot)!==policyHash(before)?{observedBeforeSnapshot:before,continuityFromSnapshot:head.snapshot}:{}),
      policyRevision,caseId:selected?.id??null,receipt:parsed.data,writes:writes.map(({data,beforeData,...write})=>write),disposition:unrelatedEvaluated?'not_applicable':evaluated?'evaluated':'held',
      ...(selected?{caseContinuation:{caseId:selected.id,policyRevision:selected.revision,beforeVersion:priorCase?.version??null,afterVersion:selected.version,
        beforeCaseSetHash:before.caseHash,afterCaseSetHash:after.caseHash}}:{})});
    const entry=entrySchema.parse({...body,entryHash:policyHash(body)});
    if(Buffer.byteLength(JSON.stringify(entry))>512*1024)throw unavailable();
    await this.rows.create([{...scope,kind:'i4.policy-progress-entry',key:`${i.causalActionId}:${sequence}`,data:entry}],{session});
    if(parsed.data.data.status==='accepted'&&!continuation)await this.rows.create([{...scope,kind:'i4.policy-progress-result',key,data:entry}],{session});
    await this.rows.updateOne({...scope,kind:'i4.policy-progress-head',key:i.causalActionId},{$set:{data:headSchema.parse({version:1,
      identityHash:chainIdentity(i),originalSnapshotHash:policyHash(original),sequence,lastEntryHash:entry.entryHash,snapshot:after})}},{upsert:true,session}).exec();
    return result;
  }
}
