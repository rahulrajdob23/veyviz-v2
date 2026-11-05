import type {Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {ExternalHistoricalCoverageProofSchema,PolicyFactSchema,ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type PolicyTransaction,type ResponsePolicyV1,type VerifiedInput,type Head} from '../response-policy/response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ResponsePolicySourceOwner} from '../response-policy/response-policy-source.owner';
import {ActionableReferenceSchema} from './notification-decisions.contract';
import {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import {SOURCE_FACT_KIND,SOURCE_COMPLETION_KIND,SourceFactRecordSchema,SourceProducerCompletionSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import type {RuleActionableHealthOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {healthPolicyLocationInSession} from './health-policy-location';
const recordSchema=z.object({version:z.literal(1),reference:ActionableReferenceSchema,fact:PolicyFactSchema,proof:ExternalHistoricalCoverageProofSchema}).strict();
type RecordValue=z.infer<typeof recordSchema>;
type Lease={policy:ResponsePolicyV1;record:RecordValue;recordHash:string;key:string;inputHash:string;validUntil:number};
/** Short-lived local permission to evaluate a retained past interval, never a current-health lease. */
export class HealthHistoricalAuthority{
 private readonly issued=new Map<string,Lease>();
 constructor(private readonly connection:Connection,private readonly approvals:ResponsePolicySourceOwner,private readonly sources:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>,private readonly clock:()=>number=Date.now){}
 private async check(tx:PolicyTransaction,policy:ResponsePolicyV1,key:string,expected?:RecordValue){
  if(!tx.session?.inTransaction())return null;
  const head=await tx.get<Head>('head','head');if(!head?.enabled||head.publishedRevision!==policy.revision||policy.revision<=policyWithdrawalCutoff(head)||policyHash(await tx.get('revision',String(policy.revision)))!==policyHash(policy))return null;
  const parsed=recordSchema.safeParse(await tx.get('health-evidence',key));if(!parsed.success)return null;const value=parsed.data,{fact,proof,reference}=value;
  if(expected&&policyHash(value)!==policyHash(expected)||reference.kind!=='source_actionable'||fact.kind!=='external_alert'||fact.status!=='observed_interval'||
    fact.tenantId!==policy.tenantId||!await healthPolicyLocationInSession(tx,policy,fact.registryId,fact.location.siteId)||policyHash(fact.location)!==policyHash(policy.location)||
    proof.tenantId!==fact.tenantId||proof.registryId!==fact.registryId||proof.factId!==fact.id||proof.factHash!==policyHash(fact)||policyHash(fact.historicalCoverage)!==policyHash({openingObservationId:proof.openingObservationId,openingCutHash:proof.openingCutHash,terminalObservationId:proof.terminalObservationId,terminalCutHash:proof.terminalCutHash,monitorRevision:proof.monitorRevision})||
    key!==policyHash([reference.id,proof.terminalCutHash]))return null;
  const original=await this.sources.readCurrentInSession(tx.session,reference);if(!original||original.tenantId!==fact.tenantId||original.registryId!==fact.registryId||original.incidentId!==fact.incidentId||original.eventId!==fact.openingSourceId||String(original.sourceRevision)!==fact.sourceRevision||original.severity!==fact.originalSeverity)return null;
  const allowed=new Set(policy.selectors.flatMap(v=>v.registryIds)),approval=await this.approvals.current(fact.tenantId,fact.sourceId,allowed,tx.session);
  if(!approval||policyHash(approval)!==proof.monitorRevision||approval.definition.kind!=='coverage_observation'||approval.definition.domainClass!=='health'||approval.definition.typeKey!==original.typeKey||
    policyHash(approval.definition.location)!==policyHash(policy.location)||!policy.selectors.some(v=>v.kind==='external_alert'&&v.domainClass==='health'&&v.sourceId===fact.sourceId&&v.registryIds.includes(fact.registryId)))return null;
  return value;
 }
 async prepare(rawPolicy:unknown,sourceReference:string,terminalCutHash:string){
  return this.prepareKey(rawPolicy,policyHash([sourceReference,terminalCutHash]));
 }
 private async readRecord(rawPolicy:unknown,key:string){
  if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')return null;
  if(!/^[a-f0-9]{64}$/.test(key))return null;const policy=ResponsePolicyV1Schema.parse(rawPolicy);
  const row=await this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL).findOne({tenantId:policy.tenantId,policyId:policy.policyId,kind:'health-evidence',key}).readConcern('majority').lean().exec();
  const parsed=recordSchema.safeParse(row?.data);if(!parsed.success)return null;const value=parsed.data;
  if(value.reference.kind!=='source_actionable'||key!==policyHash([value.reference.id,value.proof.terminalCutHash])||value.proof.factHash!==policyHash(value.fact))return null;
  return {policy,value};
 }
 async prepareKey(rawPolicy:unknown,key:string){
  const found=await this.readRecord(rawPolicy,key);if(!found)return null;const {policy,value}=found;
  const now=this.clock();for(const [id,lease] of this.issued)if(lease.validUntil<=now)this.issued.delete(id);
  if(this.issued.size>=4096)return null;
  const validUntil=now+5000,input:VerifiedInput={fact:value.fact,authorityRef:`health-historical:${randomUUID()}`,validUntil};
  this.issued.set(input.authorityRef,{policy:structuredClone(policy),record:structuredClone(value),recordHash:policyHash(value),key,inputHash:policyHash(input),validUntil});
  return {input,proof:value.proof};
 }
 async verifyExternal(ownerReference:string,policy:ResponsePolicyV1){
  const prefix=ownerReference.startsWith('health-evidence:')?'health-evidence:':ownerReference.startsWith('coverage-policy-fact:')?'coverage-policy-fact:':null;
  if(!prefix)return null;return (await this.prepareKey(policy,ownerReference.slice(prefix.length)))?.input??null;
 }
 async verifyRetainedFact(fact:VerifiedInput['fact'],policy:ResponsePolicyV1){
  if(!fact.id.startsWith('coverage-policy-fact:'))return null;const value=await this.prepareKey(policy,fact.id.slice('coverage-policy-fact:'.length));
  return value&&policyHash(value.input.fact)===policyHash(fact)?value.input:null;
 }
 async coverage(policy:ResponsePolicyV1,fact:VerifiedInput['fact']){
  if(!fact.id.startsWith('coverage-policy-fact:'))return null;const value=await this.readRecord(policy,fact.id.slice('coverage-policy-fact:'.length));
  return value&&policyHash(value.value.fact)===policyHash(fact)?value.value.proof:null;
 }
 async assertCurrent(tx:PolicyTransaction,input:VerifiedInput){
  if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')return false;
  const lease=this.issued.get(input.authorityRef);if(!lease||lease.inputHash!==policyHash(input)||lease.recordHash!==policyHash(lease.record)||input.validUntil<=this.clock())return false;
  const current=await this.check(tx,lease.policy,lease.key,lease.record);return !!current&&policyHash(current.fact)===policyHash(input.fact);
 }
 async operationBinding(input:VerifiedInput,session?:PolicyTransaction['session']){
  if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')return null;
  const lease=this.issued.get(input.authorityRef);if(!lease||lease.inputHash!==policyHash(input)||input.validUntil<=this.clock())return null;
  const reference=lease.record.reference;if(reference.kind!=='source_actionable')return null;
  const rows=this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL),scope={tenantId:reference.tenantId,policyId:sourceControlPolicyId(reference.tenantId)};
  const source=await rows.findOne({...scope,kind:SOURCE_FACT_KIND,key:reference.id}).session(session??null).lean().exec();
  const parsed=SourceFactRecordSchema.safeParse(source?.data);if(!parsed.success||parsed.data.factHash!==reference.hash)return null;
  const completion=await rows.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:parsed.data.fact.causalActionId}).session(session??null).lean().exec();
  const complete=SourceProducerCompletionSchema.safeParse(completion?.data);
  if(!complete.success||complete.data.tenantId!==reference.tenantId||complete.data.causalActionId!==parsed.data.fact.causalActionId||!complete.data.references.some(value=>policyHash(value)===policyHash(reference)))return null;
  return {sourceCausalActionId:parsed.data.fact.causalActionId,sourceReferenceId:reference.id,sourceReferenceHash:reference.hash,
    sourceCompletionHash:policyHash(complete.data),sourceApprovalHash:lease.record.proof.monitorRevision,sourceEventId:parsed.data.fact.eventId,registryId:reference.registryId,
    healthFactId:input.fact.id,healthFactHash:policyHash(input.fact),healthProofHash:policyHash(lease.record.proof)};
 }
 async assertOperation(tx:PolicyTransaction,operation:RuleActionableHealthOperationV1,input:VerifiedInput){
  if(!await this.assertCurrent(tx,input))return false;const binding=await this.operationBinding(input,tx.session);if(!binding)return false;
  return Object.entries(binding).every(([key,value])=>Reflect.get(operation,key)===value);
 }
}
