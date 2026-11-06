import type {Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {PolicyFactSchema,ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type Head,type PolicyTransaction,type ResponsePolicyV1,type VerifiedInput} from '../response-policy/response-policy.contract';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {ActionableReferenceSchema} from './notification-decisions.contract';
import {SOURCE_FACT_KIND,SOURCE_COMPLETION_KIND,SourceFactRecordSchema,SourceProducerCompletionSchema,sourceControlPolicyId} from './source-owner/notification-source-owner.contract';
import {VisitFollowUpReceiptReader} from './visit-follow-up-receipt.reader';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';
const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/);
const recordSchema=z.object({version:z.literal(1),reference:ActionableReferenceSchema,receiptFactId:ref,receiptHash:hash,sourceApprovalHash:hash,fact:PolicyFactSchema}).strict();
type RecordValue=z.infer<typeof recordSchema>;
type Lease={policy:ResponsePolicyV1;key:string;record:RecordValue;inputHash:string;validUntil:number};
/** Short-lived local authority bound to the retained visit occurrence and actual SOURCE. */
export class VisitHistoricalAuthority{
 private readonly store:MongoResponsePolicyStore;private readonly issued=new Map<string,Lease>();
 constructor(private readonly connection:Connection,private readonly reader:VisitFollowUpReceiptReader,private readonly bindings:VisitFollowUpBindingOwner,private readonly clock:()=>number=Date.now){this.store=new MongoResponsePolicyStore(connection);}
 private async check(tx:PolicyTransaction,policy:ResponsePolicyV1,key:string,expected?:RecordValue){
  if(!tx.session?.inTransaction())return null;
  const head=await tx.get<Head>('head','head');if(!head?.enabled||head.publishedRevision!==policy.revision||policy.revision<=policyWithdrawalCutoff(head)||policyHash(await tx.get('revision',String(policy.revision)))!==policyHash(policy))return null;
  const parsed=recordSchema.safeParse(await tx.get('visit-historical-evidence',key));if(!parsed.success)return null;
  const value=parsed.data,fact=value.fact,proof=fact.historicalVisitOccurrence;
  if(expected&&policyHash(expected)!==policyHash(value)||value.reference.kind!=='source_actionable'||fact.kind!=='external_alert'||fact.domainClass!=='operational'||fact.status!=='observed_occurrence'||!proof||
    fact.tenantId!==policy.tenantId||proof.receiptKey!==policyHash(value.receiptFactId)||proof.receiptHash!==value.receiptHash||policyHash(fact.location)!==policyHash(policy.location))return null;
  const read=await this.reader.read(tx,policy,value.receiptFactId);if(!read||read.receiptHash!==value.receiptHash||policyHash(read.reference)!==policyHash(value.reference)||!await this.bindings.currentInSession(tx,policy.tenantId,read.receipt.binding))return null;
  const receipt=read.receipt,binding=receipt.binding,original=read.original;
  if(!policy.selectors.some(selector=>selector.kind==='external_alert'&&selector.sourceId===binding.sourceId&&selector.domainClass==='operational'&&selector.registryIds.includes(binding.registryId))||
    value.sourceApprovalHash!==binding.sourceApprovalHash||proof.bindingHash!==policyHash(binding)||proof.deadlineAt!==receipt.deadlineAt||proof.visitVersion!==receipt.visitVersion||proof.visitCycleId!==receipt.cycleId||
    fact.sourceId!==binding.sourceId||fact.registryId!==binding.registryId||fact.incidentId!==original.incidentId||fact.openingSourceId!==original.eventId||fact.sourceRevision!==String(original.sourceRevision)||
    fact.occurredAt!==receipt.occurredAt||fact.firstSeenAt!==receipt.occurredAt||fact.clockErrorMs!==read.bound.errorMs||fact.originalSeverity!==original.severity||
    fact.episodeId!==`visit-cycle:${policyHash([policy.tenantId,receipt.visitId,receipt.cycleId])}`||policyHash(fact.roots)!==policyHash([fact.episodeId]))return null;
  return value;
 }
 async prepareKey(rawPolicy:unknown,key:string){
  if(process.env.I3_VISIT_PATH_QUALIFIED!=='true'||!/^[a-f0-9]{64}$/.test(key))return null;
  const policy=ResponsePolicyV1Schema.parse(rawPolicy),value=await this.store.transaction(policy.tenantId,policy.policyId,tx=>this.check(tx,policy,key));
  if(!value||!await this.reader.confirmLedger(policy.tenantId,value.receiptFactId,value.receiptHash))return null;
  const now=this.clock();for(const [id,lease] of this.issued)if(lease.validUntil<=now)this.issued.delete(id);if(this.issued.size>=4096)return null;
  const input:VerifiedInput={fact:value.fact,authorityRef:`visit-historical:${randomUUID()}`,validUntil:now+5000};
  this.issued.set(input.authorityRef,{policy:structuredClone(policy),key,record:structuredClone(value),inputHash:policyHash(input),validUntil:input.validUntil});return input;
 }
 async verifyExternal(reference:string,policy:ResponsePolicyV1){return reference.startsWith('visit-evidence:')?this.prepareKey(policy,reference.slice('visit-evidence:'.length)):null;}
 async verifyRetainedFact(fact:VerifiedInput['fact'],policy:ResponsePolicyV1){
  if(!fact.id.startsWith('visit-occurrence:'))return null;const input=await this.prepareKey(policy,fact.id.slice('visit-occurrence:'.length));
  return input&&policyHash(input.fact)===policyHash(fact)?input:null;
 }
 async assertCurrent(tx:PolicyTransaction,input:VerifiedInput){
  if(process.env.I3_VISIT_PATH_QUALIFIED!=='true')return false;
  const lease=this.issued.get(input.authorityRef);if(!lease||lease.inputHash!==policyHash(input)||input.validUntil<=this.clock())return false;
  const value=await this.check(tx,lease.policy,lease.key,lease.record);return !!value&&policyHash(value.fact)===policyHash(input.fact);
 }
 async operationBinding(input:VerifiedInput,session:NonNullable<PolicyTransaction['session']>){
  const lease=this.issued.get(input.authorityRef);if(!lease||lease.inputHash!==policyHash(input)||input.validUntil<=this.clock())return null;
  const reference=lease.record.reference;if(reference.kind!=='source_actionable')return null;
  const rows=this.connection.model<ResponsePolicyRecord<unknown>>(RESPONSE_POLICY_MODEL),scope={tenantId:reference.tenantId,policyId:sourceControlPolicyId(reference.tenantId)};
  const row=await rows.findOne({...scope,kind:SOURCE_FACT_KIND,key:reference.id}).session(session).lean().exec(),source=SourceFactRecordSchema.safeParse(row?.data);
  if(!source.success||source.data.factHash!==reference.hash)return null;
  const completed=await rows.findOne({...scope,kind:SOURCE_COMPLETION_KIND,key:source.data.fact.causalActionId}).session(session).lean().exec(),completion=SourceProducerCompletionSchema.safeParse(completed?.data);
  if(!completion.success||completion.data.tenantId!==reference.tenantId||completion.data.causalActionId!==source.data.fact.causalActionId||!completion.data.references.some(value=>policyHash(value)===policyHash(reference)))return null;
  return {sourceCausalActionId:source.data.fact.causalActionId,sourceReferenceId:reference.id,sourceReferenceHash:reference.hash,sourceCompletionHash:policyHash(completion.data),sourceEventId:source.data.fact.eventId,registryId:reference.registryId,
   sourceApprovalHash:lease.record.sourceApprovalHash,visitFactId:input.fact.id,visitFactHash:policyHash(input.fact),visitReceiptKey:input.fact.historicalVisitOccurrence!.receiptKey,visitReceiptHash:lease.record.receiptHash,visitBindingHash:input.fact.historicalVisitOccurrence!.bindingHash};
 }
 async assertOperation(tx:PolicyTransaction,operation:object,input:VerifiedInput){
  if(!tx.session||!await this.assertCurrent(tx,input))return false;const binding=await this.operationBinding(input,tx.session);return !!binding&&Object.entries(binding).every(([key,value])=>Reflect.get(operation,key)===value);
 }
}
