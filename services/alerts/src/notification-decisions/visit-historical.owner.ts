import type {Connection} from 'mongoose';
import {z} from 'zod';
import {PolicyFactSchema,ResponsePolicyV1Schema,policyHash,policyWithdrawalCutoff,type Head} from '../response-policy/response-policy.contract';
import {MongoResponsePolicyStore} from '../response-policy/response-policy.store';
import {ALERTS_OUTBOX_MODEL} from '../workflow/alerts-outbox.store';
import {VisitFollowUpReceiptReader} from './visit-follow-up-receipt.reader';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';
const ref=z.string().trim().min(1).max(200);
const inputSchema=z.object({tenantId:ref,policyId:ref,factId:ref}).strict();
/** Registers the actual owner-proven missed visit as a historical point occurrence. */
export class VisitHistoricalOwner{
 private readonly store:MongoResponsePolicyStore;
 constructor(private readonly connection:Connection,private readonly reader:VisitFollowUpReceiptReader,private readonly bindings:VisitFollowUpBindingOwner){this.store=new MongoResponsePolicyStore(connection);}
 async register(raw:unknown){
  if(process.env.I3_VISIT_PATH_QUALIFIED!=='true')return null;
  const input=inputSchema.parse(raw);
  const snapshot=await this.store.transaction(input.tenantId,input.policyId,async tx=>{
   const head=await tx.get<Head>('head','head');if(!head?.enabled||!head.publishedRevision||head.publishedRevision<=policyWithdrawalCutoff(head))return null;
   const policy=ResponsePolicyV1Schema.safeParse(await tx.get('revision',String(head.publishedRevision)));if(!policy.success||policy.data.tenantId!==input.tenantId||policy.data.policyId!==input.policyId)return null;
   const read=await this.reader.read(tx,policy.data,input.factId);return read?{policy:policy.data,receiptHash:read.receiptHash}:null;
  });
  if(!snapshot||!await this.reader.confirmLedger(input.tenantId,input.factId,snapshot.receiptHash))return null;
  return this.store.transaction(input.tenantId,input.policyId,async tx=>{
   const head=await tx.get<Head>('head','head');if(!head?.enabled||head.publishedRevision!==snapshot.policy.revision||snapshot.policy.revision<=policyWithdrawalCutoff(head)||policyHash(await tx.get('revision',String(snapshot.policy.revision)))!==policyHash(snapshot.policy))return null;
   const read=await this.reader.read(tx,snapshot.policy,input.factId);if(!read||read.receiptHash!==snapshot.receiptHash||!await this.bindings.currentInSession(tx,input.tenantId,read.receipt.binding))return null;
   const receipt=read.receipt,binding=receipt.binding,source=read.original;
   const selector=snapshot.policy.selectors.find(value=>value.kind==='external_alert'&&value.domainClass==='operational'&&value.sourceId===binding.sourceId&&value.registryIds.includes(binding.registryId));
   if(!selector||!tx.session)return null;
   const key=policyHash([input.factId,binding.sourceId]),fact=PolicyFactSchema.parse({id:`visit-occurrence:${key}`,sourceId:binding.sourceId,kind:'external_alert',tenantId:input.tenantId,
    registryId:binding.registryId,incidentId:source.incidentId,episodeId:`visit-cycle:${policyHash([input.tenantId,receipt.visitId,receipt.cycleId])}`,
    domainClass:'operational',location:snapshot.policy.location,qualifiedAtOpen:true,occurredAt:receipt.occurredAt,firstSeenAt:receipt.occurredAt,status:'observed_occurrence',
    originalSeverity:source.severity,roots:[`visit-cycle:${policyHash([input.tenantId,receipt.visitId,receipt.cycleId])}`],openingSourceId:source.eventId,sourceRevision:String(source.sourceRevision),
    clockErrorMs:read.bound.errorMs,clockVerified:true,simulation:false,display:{eventName:binding.label},
    historicalVisitOccurrence:{receiptKey:policyHash(input.factId),receiptHash:read.receiptHash,deadlineAt:receipt.deadlineAt,visitVersion:receipt.visitVersion,visitCycleId:receipt.cycleId,bindingHash:policyHash(binding)}});
   const value={version:1,reference:read.reference,receiptFactId:input.factId,receiptHash:read.receiptHash,sourceApprovalHash:binding.sourceApprovalHash,fact};
   const prior=await tx.get<unknown>('visit-historical-evidence',key);
   if(prior)return policyHash(prior)===policyHash(value)?{status:'duplicate' as const,key}:null;
   await tx.append('visit-historical-evidence',key,value);
   await this.connection.model(ALERTS_OUTBOX_MODEL).create([{tenantId:input.tenantId,eventType:'alerts.visit.follow-up.evaluate.v1',aggregateId:input.policyId,
    idempotencyKey:`visit-evaluation:${key}`,payload:{tenantId:input.tenantId,policyId:input.policyId,key},status:'pending',attemptCount:0,nextAttemptAt:new Date()}],{session:tx.session});
   return {status:'registered' as const,key};
  });
 }
}
